//! Public A-share directory and level-one snapshots. History stays on the
//! existing Yahoo provider. Source quote dates are preserved, never replaced
//! with the time the client happened to fetch the response.
use crate::provider::{self, Error, Result};
use opentern_core::{AssetKind, Symbol};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

const API: &str = "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.";
type CatalogCache = Mutex<Option<(Instant, Arc<Vec<Symbol>>)>>;
static CATALOG: OnceLock<CatalogCache> = OnceLock::new();
static REFRESHING: AtomicBool = AtomicBool::new(false);

fn text(url: &str) -> Result<String> {
    let agent = provider::agent();
    for attempt in 0..3 {
        if !crate::rate_limit::acquire(url) {
            return Err(Error::Bad("Request cancelled".into()));
        }
        let mut response = agent
            .get(url)
            .header("Referer", "https://finance.sina.com.cn")
            .config()
            .http_status_as_error(false)
            .build()
            .call()
            .map_err(|_| Error::Offline)?;
        let status = response.status().as_u16();
        if matches!(status, 429 | 418) {
            let seconds = crate::rate_limit::limited(
                url,
                response.headers().get("retry-after").and_then(|v| v.to_str().ok()),
                status,
            );
            if attempt == 2 {
                return Err(Error::Down(format!(
                    "{service} is limiting requests. Retry in {seconds} seconds.",
                    service = "Sina"
                )));
            }
            continue;
        }
        if status >= 400 {
            return Err(Error::Down(format!("Sina returned HTTP {status}")));
        }
        let bytes = response
            .body_mut()
            .with_config()
            .limit(8 * 1024 * 1024)
            .read_to_vec()
            .map_err(|_| Error::Offline)?;
        provider::mark_ok();
        crate::rate_limit::succeeded(url);
        return Ok(String::from_utf8_lossy(&bytes).into_owned());
    }
    Err(Error::Offline)
}
fn json(url: &str) -> Result<Value> {
    let content = text(url)?;
    if content.contains('\u{fffd}') {
        return Err(Error::Bad("Sina returned an unsupported text encoding".into()));
    }
    serde_json::from_str(&content).map_err(|_| Error::Bad("Sina returned an invalid JSON response".into()))
}

fn instrument(row: &Value) -> Option<Symbol> {
    let code = row["code"].as_str()?;
    let ticker = row["symbol"].as_str()?;
    if code.len() != 6 || !code.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let suffix = match ticker.get(..2)? {
        "sh" => "SS",
        "sz" => "SZ",
        "bj" => "BJ",
        _ => return None,
    };
    let mut symbol = Symbol::bare(&format!("YAHOO:{code}.{suffix}"));
    symbol.description = row["name"].as_str()?.into();
    symbol.kind = AssetKind::Stock;
    symbol.currency = "CNY".into();
    symbol.timezone = "Asia/Shanghai".into();
    Some(symbol)
}

pub fn symbols() -> Result<Vec<Symbol>> {
    let cache = CATALOG.get_or_init(Default::default);
    if let Some((_, rows)) = cache.lock().ok().and_then(|c| {
        c.as_ref()
            .filter(|(at, _)| at.elapsed() < Duration::from_secs(24 * 3600))
            .cloned()
    }) {
        return Ok((*rows).clone());
    }
    let waiting = Instant::now();
    while REFRESHING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Relaxed)
        .is_err()
    {
        if crate::rate_limit::cancelled() || waiting.elapsed() > Duration::from_secs(55) {
            return Err(Error::Bad("A-share directory refresh is busy".into()));
        }
        std::thread::sleep(Duration::from_millis(80));
        if let Some((_, rows)) = cache.lock().ok().and_then(|c| {
            c.as_ref()
                .filter(|(at, _)| at.elapsed() < Duration::from_secs(24 * 3600))
                .cloned()
        }) {
            return Ok((*rows).clone());
        }
    }
    struct Refresh;
    impl Drop for Refresh {
        fn drop(&mut self) {
            REFRESHING.store(false, Ordering::Release);
        }
    }
    let _refresh = Refresh;
    let count = json(&format!("{API}getHQNodeStockCount?node=hs_a"))?;
    let total = count
        .as_str()
        .and_then(|s| s.parse::<usize>().ok())
        .or_else(|| count.as_u64().map(|n| n as usize))
        .filter(|n| (1000..=15000).contains(n))
        .ok_or_else(|| Error::Bad("A-share directory count is unavailable".into()))?;
    let pages = total.div_ceil(100);
    let mut result = Vec::with_capacity(total);
    for first in (1..=pages).step_by(4) {
        let end = (first + 3).min(pages);
        let batches = std::thread::scope(|scope| {
            let jobs: Vec<_> = (first..=end)
                .map(|page| {
                    scope.spawn(move || {
                        json(&format!(
                            "{API}getHQNodeData?page={page}&num=100&sort=symbol&asc=1&node=hs_a&symbol=&_s_r_a=init"
                        ))
                    })
                })
                .collect();
            jobs.into_iter()
                .map(|job| {
                    job.join()
                        .unwrap_or_else(|_| Err(Error::Bad("A-share directory request failed".into())))
                })
                .collect::<Vec<_>>()
        });
        for batch in batches {
            let batch = batch?;
            let rows = batch
                .as_array()
                .ok_or_else(|| Error::Bad("A-share directory page is unavailable".into()))?;
            for row in rows {
                result.push(
                    instrument(row)
                        .ok_or_else(|| Error::Bad("A-share directory contains an invalid security".into()))?,
                );
            }
        }
    }
    let mut ids = HashSet::new();
    if result.len() != total || !result.iter().all(|s| ids.insert(s.id.clone())) {
        return Err(Error::Bad("A-share directory is incomplete; retry later".into()));
    }
    if let Ok(mut c) = cache.lock() {
        *c = Some((Instant::now(), Arc::new(result.clone())));
    }
    Ok(result)
}

fn wire_id(id: &str) -> Option<String> {
    let raw = id.strip_prefix("YAHOO:").unwrap_or(id);
    let (code, suffix) = raw.rsplit_once('.')?;
    if code.len() != 6 || !code.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let prefix = match suffix {
        "SH" | "SS" => "sh",
        "SZ" => "sz",
        "BJ" => "bj",
        _ => return None,
    };
    Some(format!("{prefix}{code}"))
}
fn quote(line: &str) -> Option<Value> {
    let (head, body) = line.split_once("=\"")?;
    let wire = head.trim().strip_prefix("var hq_str_")?;
    let (prefix, code) = wire.split_at_checked(2)?;
    if code.len() != 6 || !code.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let suffix = match prefix {
        "sh" => "SH",
        "sz" => "SZ",
        "bj" => "BJ",
        _ => return None,
    };
    let fields: Vec<_> = body.trim_end_matches(['"', ';', '\r', '\n']).split(',').collect();
    if fields.len() < 32 {
        return None;
    }
    let number = |i: usize| fields.get(i)?.parse::<f64>().ok().filter(|n| n.is_finite());
    let last = number(3)?;
    let previous = number(2)?;
    if last <= 0.0 || previous <= 0.0 {
        return None;
    }
    let civil: jiff::civil::DateTime = format!("{}T{}", fields[30], fields[31]).parse().ok()?;
    let at = civil
        .to_zoned(jiff::tz::TimeZone::get("Asia/Shanghai").ok()?)
        .ok()?
        .timestamp()
        .as_millisecond();
    let levels = |offset: usize| {
        (0..5)
            .filter_map(|i| Some(json!([number(offset + i * 2 + 1)?, number(offset + i * 2)?])))
            .collect::<Vec<_>>()
    };
    Some(
        json!({"symbol":format!("{code}.{suffix}"),"last_price":last,"prev_close":previous,"open":number(1),"high":number(4),"low":number(5),"volume":number(8),"amount":number(9),"change_pct":last/previous-1.0,"quote_ts":at,"bids":levels(10),"asks":levels(20),"currency":"CNY","volume_unit":"shares","source":"Sina public level-one quote"}),
    )
}

pub fn quotes(ids: &[String]) -> Result<Vec<Value>> {
    if ids.len() > 15000 {
        return Err(Error::Bad("Too many stock quote requests".into()));
    }
    let mut rows = Vec::new();
    for chunk in ids.chunks(200) {
        let keys: Vec<_> = chunk
            .iter()
            .map(|id| wire_id(id).ok_or_else(|| Error::Bad("Invalid A-share quote symbol".into())))
            .collect::<Result<_>>()?;
        let body = text(&format!("https://hq.sinajs.cn/list={}", keys.join(",")))?;
        let parsed: Vec<_> = body.lines().filter_map(quote).collect();
        if parsed.is_empty() && !chunk.is_empty() {
            return Err(Error::Bad("No dated A-share quotes were returned".into()));
        }
        rows.extend(parsed);
    }
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn directory_preserves_chinese_names_and_exchange_metadata() {
        let s = instrument(&json!({"code":"600519","symbol":"sh600519","name":"贵州茅台"})).unwrap();
        assert_eq!(s.description, "贵州茅台");
        assert_eq!(s.id, "YAHOO:600519.SS");
        assert_eq!(s.currency, "CNY");
        assert!(instrument(&json!({"code":"../bad","symbol":"shbad","name":"bad"})).is_none());
    }
    #[test]
    fn quote_preserves_raw_share_units_decimal_changes_and_source_date() {
        let mut f = vec!["0"; 34];
        f[0] = "fixture";
        f[1] = "9.9";
        f[2] = "10";
        f[3] = "10.5";
        f[4] = "11";
        f[5] = "9";
        f[8] = "12345";
        f[9] = "120000";
        f[30] = "2026-01-02";
        f[31] = "15:00:00";
        let q = quote(&format!("var hq_str_sh600000=\"{}\";", f.join(","))).unwrap();
        assert_eq!(q["symbol"], "600000.SH");
        assert_eq!(q["volume"], 12345.0);
        assert!((q["change_pct"].as_f64().unwrap() - 0.05).abs() < 1e-10);
        assert_eq!(q["quote_ts"], 1767337200000i64);
        f[30] = "";
        assert!(quote(&format!("var hq_str_sh600000=\"{}\";", f.join(","))).is_none());
    }
    #[test]
    fn quote_symbol_validation_does_not_accept_extra_requests() {
        assert_eq!(wire_id("600519.SH"), Some("sh600519".into()));
        assert_eq!(wire_id("YAHOO:000001.SZ"), Some("sz000001".into()));
        for id in ["600519.SH,sh000001", "https://example.test", "NASDAQ:AAPL"] {
            assert!(wire_id(id).is_none());
        }
    }
}

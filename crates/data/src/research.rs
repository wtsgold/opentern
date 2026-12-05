//! Read-only market data for the local research workspace. The worker reuses
//! this crate's providers, resampling and rate limits; it never opens a user
//! workspace, reads credentials, evaluates scripts or submits orders.
use opentern_core::{AssetKind, Symbol, Timeframe};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

type Memo = Mutex<HashMap<String, (Instant, Value)>>;

pub fn symbol(input: &str) -> Result<Symbol, String> {
    if input.is_empty()
        || input.len() > 64
        || !input
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b":._-^=!.".contains(&c))
    {
        return Err("Invalid market symbol".into());
    }
    let mut id = input.to_ascii_uppercase();
    if let Some(code) = id.strip_suffix(".SH") {
        id = format!("YAHOO:{code}.SS");
    }
    let mut sym = Symbol::bare(&id);
    if sym.kind == AssetKind::Crypto {
        sym.timezone = "UTC".into();
        let ticker = sym.ticker().trim_end_matches(".P").replace(['-', '_'], "");
        sym.currency = crate::provider::split_pair(&ticker)
            .map(|(_, quote)| quote)
            .unwrap_or("")
            .into();
    } else if [".SS", ".SZ", ".BJ"].iter().any(|suffix| id.ends_with(suffix)) {
        sym.timezone = "Asia/Shanghai".into();
        sym.currency = "CNY".into();
    } else if matches!(sym.exchange(), "NSE" | "BSE") {
        sym.timezone = "Asia/Kolkata".into();
        sym.currency = "INR".into();
    } else {
        sym.timezone = "America/New_York".into();
        sym.currency = "USD".into();
    }
    Ok(sym)
}

fn validate(q: &Value) -> Result<(), String> {
    let object = q.as_object().ok_or("Request must be an object")?;
    if object.keys().any(|k| {
        ![
            "id", "method", "symbol", "symbols", "query", "market", "exchange", "tf", "count",
        ]
        .contains(&k.as_str())
    }) {
        return Err("Unknown request field".into());
    }
    q["id"].as_u64().ok_or("Request id is required")?;
    if let Some(market) = q.get("market")
        && !matches!(market.as_str(), Some("us" | "cn" | "crypto" | "india"))
    {
        return Err("Unsupported research market".into());
    }
    if !matches!(
        q["method"].as_str(),
        Some("bars" | "quotes" | "search" | "catalog" | "news" | "fundamentals" | "corporate" | "depth" | "status")
    ) {
        return Err("Unsupported market method".into());
    }
    if let Some(values) = q.get("symbols")
        && !values
            .as_array()
            .is_some_and(|rows| rows.len() <= 256 && rows.iter().all(|r| r.as_str().is_some_and(|s| symbol(s).is_ok())))
    {
        return Err("Invalid symbol batch".into());
    }
    if let Some(query) = q.get("query")
        && (query.as_str().is_none() || query.as_str().is_some_and(|s| s.len() > 120))
    {
        return Err("Search query is too long".into());
    }
    if let Some(count) = q.get("count")
        && !count.as_u64().is_some_and(|n| (1..=40_000).contains(&n))
    {
        return Err("History count must be between 1 and 40000".into());
    }
    Ok(())
}

fn symbols(q: &Value) -> Result<Vec<Symbol>, String> {
    let market = q["market"].as_str().unwrap_or("us");
    if market == "crypto" {
        let result = match q["exchange"].as_str().unwrap_or("BINANCE") {
            "BINANCE" => crate::binance::Binance::default().symbols(),
            "GATE" => crate::gate::Gate::default().symbols(),
            "OKX" => crate::okx::Okx::default().symbols(),
            _ => return Err("Unsupported public exchange".into()),
        };
        return result.map_err(|e| e.to_string());
    }
    if market == "cn" {
        return crate::china::symbols().map_err(|e| e.to_string());
    }
    Ok(crate::overview::listed_stocks()
        .into_iter()
        .filter(|s| {
            if market == "india" {
                matches!(s.exchange(), "NSE" | "BSE")
            } else {
                !matches!(s.exchange(), "NSE" | "BSE")
            }
        })
        .collect())
}

fn fetch(q: &Value, dir: &Path) -> Result<Value, String> {
    let method = q["method"].as_str().ok_or("Missing method")?;
    if method == "status" {
        return Ok(
            json!({"provider":"wantotrading", "requires_key":false, "markets":["crypto","us","cn"], "read_only":true}),
        );
    }
    if method == "quotes" {
        if q["market"] != "cn" {
            return Err("Batch stock snapshots currently cover A-shares".into());
        }
        let ids: Vec<String> = if let Some(rows) = q["symbols"].as_array() {
            rows.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect()
        } else {
            crate::china::symbols()
                .map_err(|e| e.to_string())?
                .into_iter()
                .map(|s| s.id)
                .collect()
        };
        let rows = crate::china::quotes(&ids).map_err(|e| e.to_string())?;
        let partial = rows.len() != ids.len();
        return Ok(
            json!({"quotes":rows,"source":"Sina public level-one quotes","volume_unit":"shares","partial":partial,"requested_count":ids.len()}),
        );
    }
    if method == "catalog" || method == "search" {
        let query = q["query"].as_str().unwrap_or("");
        let mut rows =
            if method == "search" && !matches!(q["market"].as_str(), Some("crypto" | "cn")) && !query.is_empty() {
                crate::yahoo::Yahoo::default()
                    .search(query)
                    .map_err(|e| e.to_string())?
            } else {
                symbols(q)?
            };
        let term = query.to_ascii_uppercase();
        if matches!(q["market"].as_str(), Some("crypto" | "cn")) && !term.is_empty() {
            rows.retain(|s| s.id.contains(&term) || s.description.to_ascii_uppercase().contains(&term));
        }
        return Ok(
            json!({"symbols":rows,"coverage":if q["market"]=="cn" {"Complete Sina A-share directory; ETFs can be entered by symbol"} else if q["market"]=="crypto" {"Active spot exchange catalogue"} else {"Bundled market constituents plus symbol search; not all listed stocks"}}),
        );
    }
    let sym = symbol(q["symbol"].as_str().ok_or("Missing symbol")?)?;
    match method {
        "bars" => {
            let tf = Timeframe::parse(q["tf"].as_str().unwrap_or("1D"))
                .filter(|tf| tf.count <= 10080)
                .ok_or("Invalid interval")?;
            let count = q["count"].as_u64().unwrap_or(1000) as usize;
            let bars = crate::hub::fetch_once(dir, false, &sym, tf, count)?;
            if bars.iter().any(|b| {
                ![b.open, b.high, b.low, b.close, b.volume].iter().all(|v| v.is_finite())
                    || b.close <= 0.0
                    || b.high < b.low
                    || b.volume < 0.0
            }) {
                return Err("The provider returned an invalid OHLCV bar".into());
            }
            Ok(
                json!({"symbol":sym,"bars":bars,"source":if sym.kind==AssetKind::Crypto {sym.exchange()} else {"Yahoo"},"price_basis":if sym.kind==AssetKind::Crypto {"unadjusted"} else {"split_adjusted"},"volume_unit":if sym.kind==AssetKind::Crypto {"base_asset"} else {"shares"},"requested_count":count}),
            )
        }
        "news" => {
            let rows = crate::feeds::news(&sym, false).map_err(|e| e.to_string())?;
            Ok(
                json!({"items":rows.iter().map(|r|json!({"title":r.title,"publisher":r.publisher,"link":r.link,"time":r.time})).collect::<Vec<_>>()}),
            )
        }
        "fundamentals" => {
            if sym.kind == AssetKind::Crypto {
                return Err("Company financial statements do not apply to crypto".into());
            }
            let f = crate::fundamentals::fetch(&sym, false).map_err(|e| e.to_string())?;
            Ok(
                json!({"market_cap":f.market_cap,"shares":f.shares,"pe":f.pe,"revenue":f.revenue,"net_income":f.net_income,"currency":f.currency,"period":"TTM","source":"Yahoo","historical_statements":false}),
            )
        }
        "corporate" => {
            if sym.kind == AssetKind::Crypto {
                return Ok(json!({"dividends":[],"splits":[]}));
            }
            let c = crate::yahoo::Yahoo::default()
                .corporate(&sym)
                .map_err(|e| e.to_string())?;
            Ok(json!({"dividends":c.dividends,"splits":c.splits}))
        }
        "depth" => {
            if sym.currency == "CNY" {
                let rows = crate::china::quotes(std::slice::from_ref(&sym.id)).map_err(|e| e.to_string())?;
                let q = rows.first().ok_or("No stock order book was returned")?;
                return Ok(
                    json!({"bids":q["bids"],"asks":q["asks"],"quote_ts":q["quote_ts"],"volume_unit":"shares","source":"Sina level-one five-price snapshot"}),
                );
            }
            let book = crate::depth::book(&sym, 0.0, false).map_err(|e| e.to_string())?;
            Ok(json!({"bids":book.bids,"asks":book.asks,"volume_unit":"base_asset"}))
        }
        _ => Err("Unsupported market method".into()),
    }
}

fn response(q: Value, dir: &Path, memo: &Memo) -> Value {
    let id = q["id"].clone();
    if let Err(e) = validate(&q) {
        return json!({"id":id,"ok":false,"error":e});
    }
    let mut key = q.clone();
    if let Some(object) = key.as_object_mut() {
        object.remove("id");
    }
    let key = key.to_string();
    let ttl = match q["method"].as_str() {
        Some("depth") => 3,
        Some("catalog" | "search" | "corporate" | "fundamentals") => 3600,
        _ => 30,
    };
    let cached = memo.lock().ok().and_then(|m| {
        m.get(&key)
            .filter(|(at, _)| at.elapsed() < Duration::from_secs(ttl))
            .map(|(_, v)| v.clone())
    });
    if let Some(value) = cached {
        return json!({"id":id,"ok":true,"data":value});
    }
    match fetch(&q, dir) {
        Ok(mut value) => {
            if let Some(object) = value.as_object_mut() {
                object.insert("fetched_at".into(), json!(crate::provider::now_ms()));
            }
            if let Ok(mut m) = memo.lock() {
                if m.len() >= 12
                    && let Some(oldest) = m.iter().min_by_key(|(_, (at, _))| *at).map(|(key, _)| key.clone())
                {
                    m.remove(&oldest);
                }
                m.insert(key, (Instant::now(), value.clone()));
            }
            json!({"id":id,"ok":true,"data":value})
        }
        Err(e) => json!({"id":id,"ok":false,"error":e}),
    }
}

/// One owned worker, reached only through its parent's pipes. No listening port.
pub fn run_stdio(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let cancel = Arc::new(AtomicBool::new(false));
    let memo = Arc::new(Memo::default());
    let (tx, rx) = crossbeam_channel::bounded::<Value>(8);
    let output = Arc::new(Mutex::new(std::io::stdout()));
    let mut workers = Vec::new();
    for _ in 0..4 {
        let (rx, cancel, memo, output, dir) = (
            rx.clone(),
            cancel.clone(),
            memo.clone(),
            output.clone(),
            dir.to_path_buf(),
        );
        workers.push(std::thread::spawn(move || {
            for q in rx {
                if cancel.load(Ordering::Relaxed) {
                    break;
                }
                let result = crate::rate_limit::with_cancel(cancel.clone(), || response(q, &dir, &memo));
                if let Ok(mut out) = output.lock() {
                    let _ = writeln!(out, "{result}");
                    let _ = out.flush();
                }
            }
        }));
    }
    let input = std::io::stdin();
    let mut input = input.lock();
    loop {
        let mut line = String::new();
        if input.by_ref().take(65537).read_line(&mut line)? == 0 {
            break;
        }
        if line.len() > 65536 {
            break;
        }
        match serde_json::from_str(&line) {
            Ok(q) => {
                if tx.send(q).is_err() {
                    break;
                }
            }
            Err(_) => {
                if let Ok(mut out) = output.lock() {
                    let _ = writeln!(out, "{{\"ok\":false,\"error\":\"Invalid JSON request\"}}");
                    let _ = out.flush();
                }
            }
        }
    }
    cancel.store(true, Ordering::Relaxed);
    drop(tx);
    for worker in workers {
        let _ = worker.join();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn research_rejects_commands_paths_and_unbounded_history() {
        for q in [
            json!({"id":1,"method":"exec"}),
            json!({"id":1,"method":"bars","path":"workspace.db"}),
            json!({"id":1,"method":"bars","count":40001}),
            json!({"id":1,"method":"bars","count":0}),
        ] {
            assert!(validate(&q).is_err());
        }
        for id in ["../private", "https://example.com", "=AAPL+MSFT", ""] {
            assert!(symbol(id).is_err());
        }
    }
    #[test]
    fn market_metadata_preserves_currency_and_timezones() {
        let cn = symbol("600519.SH").unwrap();
        assert_eq!(cn.id, "YAHOO:600519.SS");
        assert_eq!(cn.timezone, "Asia/Shanghai");
        assert_eq!(cn.currency, "CNY");
        let crypto = symbol("BINANCE:NEARUSDT").unwrap();
        assert_eq!(crypto.kind, AssetKind::Crypto);
        assert_eq!(crypto.currency, "USDT");
        assert_eq!(symbol("NASDAQ:AAPL").unwrap().timezone, "America/New_York");
    }
    #[test]
    fn cached_results_keep_correlation_ids_and_failures_are_not_cached() {
        let memo = Memo::default();
        let dir = Path::new("unused");
        assert_eq!(response(json!({"id":7,"method":"status"}), dir, &memo)["id"], 7);
        assert_eq!(response(json!({"id":8,"method":"status"}), dir, &memo)["id"], 8);
        assert_eq!(memo.lock().unwrap().len(), 1);
        assert_eq!(response(json!({"id":9,"method":"exec"}), dir, &memo)["ok"], false);
        assert_eq!(memo.lock().unwrap().len(), 1);
    }
    #[test]
    fn frequent_reads_do_not_extend_a_market_snapshots_refresh_deadline() {
        let at = Instant::now() - Duration::from_secs(1);
        let key = json!({"method":"status"}).to_string();
        let memo = Memo::default();
        memo.lock()
            .unwrap()
            .insert(key.clone(), (at, json!({"snapshot":"previous"})));
        assert_eq!(
            response(json!({"id":1,"method":"status"}), Path::new("unused"), &memo)["data"]["snapshot"],
            "previous"
        );
        assert_eq!(memo.lock().unwrap()[&key].0, at);
    }
}

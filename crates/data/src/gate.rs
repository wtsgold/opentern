//! Gate spot: public v4 instrument catalogue, candle history and WebSocket
//! candles. Quote-volume and base-volume are distinct in Gate's replies.

use crate::provider::{self, Error, Live, Provider, Result, num};
use opentern_core::{AssetKind, Bar, Symbol, Timeframe, Unit};

const REST: &str = "https://api.gateio.ws/api/v4";
const PAGE: usize = 1000;

pub struct Gate {
    agent: ureq::Agent,
}

impl Default for Gate {
    fn default() -> Self {
        Self {
            agent: provider::agent(),
        }
    }
}

pub fn interval(tf: Timeframe) -> Option<&'static str> {
    Some(match (tf.unit, tf.count) {
        (Unit::Second, 10) => "10s",
        (Unit::Minute, 1) => "1m",
        (Unit::Minute, 5) => "5m",
        (Unit::Minute, 15) => "15m",
        (Unit::Minute, 30) => "30m",
        (Unit::Hour, 1) => "1h",
        (Unit::Hour, 4) => "4h",
        (Unit::Hour, 8) => "8h",
        (Unit::Day, 1) => "1d",
        // Gate's spot 7d bars are epoch-aligned, not calendar weeks.
        // The hub resamples weeks from daily bars instead.
        _ => return None,
    })
}

pub fn pair(sym: &Symbol) -> Result<String> {
    if sym.ticker().ends_with(".P") {
        return Err(Error::Bad("Gate perpetuals are not supported.".into()));
    }
    let ticker = sym.ticker();
    let quote = &sym.currency;
    let split = ticker
        .strip_suffix(quote)
        .filter(|s| !s.is_empty() && !quote.is_empty())
        .map(|b| (b, quote.as_str()))
        .or_else(|| provider::split_pair(ticker));
    let (base, quote) = split.ok_or_else(|| Error::Bad("Gate: unknown currency pair.".into()))?;
    if !base.chars().chain(quote.chars()).all(|c| c.is_ascii_alphanumeric()) {
        return Err(Error::Bad("Gate: invalid currency pair.".into()));
    }
    Ok(format!("{base}_{quote}"))
}

pub(crate) fn parse_symbols(v: &serde_json::Value) -> Result<Vec<Symbol>> {
    let rows = v
        .as_array()
        .ok_or_else(|| Error::Bad("Gate: unexpected instrument reply.".into()))?;
    Ok(rows
        .iter()
        .filter(|s| s["trade_status"] == "tradable")
        .filter_map(|s| {
            let (base, quote) = (s["base"].as_str()?, s["quote"].as_str()?);
            let precision = s["precision"].as_u64()?.min(18) as i32;
            Some(Symbol {
                id: format!("GATE:{base}{quote}"),
                description: format!("{base} / {quote}"),
                kind: AssetKind::Crypto,
                currency: quote.into(),
                tick_size: 10f64.powi(-precision),
                min_qty: s["amount_precision"]
                    .as_u64()
                    .filter(|p| *p <= 18)
                    .map_or(0.0, |p| 10f64.powi(-(p as i32))),
                timezone: "UTC".into(),
            })
        })
        .collect())
}

pub(crate) fn parse_candles(v: &serde_json::Value) -> Result<Vec<Bar>> {
    let rows = v
        .as_array()
        .ok_or_else(|| Error::Bad("Gate: unexpected candle reply.".into()))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let parsed = (|| {
            Some(Bar {
                time: provider::secs_ms(num(row.get(0)?)? as i64)?,
                open: num(row.get(5)?)?,
                high: num(row.get(3)?)?,
                low: num(row.get(4)?)?,
                close: num(row.get(2)?)?,
                volume: num(row.get(6)?)?,
            })
        })();
        let Some(bar) = parsed else {
            return Err(Error::Bad("Gate: candle has no valid base volume or OHLC data.".into()));
        };
        out.push(bar);
    }
    out.sort_by_key(|b| b.time);
    out.dedup_by_key(|b| b.time);
    Ok(out)
}

pub(crate) fn parse_ws(v: &serde_json::Value) -> Vec<Bar> {
    if v["channel"] != "spot.candlesticks" || v["event"] != "update" {
        return Vec::new();
    }
    let r = &v["result"];
    (|| {
        Some(Bar {
            time: provider::secs_ms(num(&r["t"])? as i64)?,
            open: num(&r["o"])?,
            high: num(&r["h"])?,
            low: num(&r["l"])?,
            close: num(&r["c"])?,
            volume: num(&r["a"])?,
        })
    })()
    .into_iter()
    .collect()
}

impl Gate {
    pub fn symbols(&self) -> Result<Vec<Symbol>> {
        parse_symbols(&provider::get_json(
            &self.agent,
            &format!("{REST}/spot/currency_pairs"),
        )?)
    }

    fn page(&self, sym: &Symbol, tf: Timeframe, end: Option<i64>) -> Result<Vec<Bar>> {
        let iv = interval(tf).ok_or_else(|| Error::Bad(format!("Gate has no {} bars", tf.label())))?;
        let query = match end {
            None => format!("limit={PAGE}"),
            Some(end) => {
                let seconds = tf.millis().unwrap_or(60_000) / 1000;
                let to = end.div_euclid(1000);
                // Gate rejects even a partially out-of-range page: at most
                // 10,000 native candles into the past. End paging normally
                // rather than discard all usable recent history with HTTP 400.
                // Its boundary buckets can also be refused; leave ten bars
                // of margin (verified against the public endpoint).
                let floor = provider::now_ms().div_euclid(1000) - 9_990 * seconds;
                if to < floor {
                    return Ok(Vec::new());
                }
                format!("from={}&to={to}", (to - (PAGE as i64 - 1) * seconds).max(floor).max(0))
            }
        };
        parse_candles(&provider::get_json(
            &self.agent,
            &format!(
                "{REST}/spot/candlesticks?currency_pair={}&interval={iv}&{query}",
                pair(sym)?
            ),
        )?)
    }
}

impl Provider for Gate {
    fn natives(&self) -> Vec<Timeframe> {
        ["10s", "1m", "5m", "15m", "30m", "1h", "4h", "8h", "1D"]
            .iter()
            .filter_map(|s| Timeframe::parse(s))
            .collect()
    }
    fn latest(&self, sym: &Symbol, tf: Timeframe, n: usize) -> Result<Vec<Bar>> {
        let mut out = self.page(sym, tf, None)?;
        if out.len() < n
            && let Some(first) = out.first().map(|b| b.time)
        {
            let older = self.before(sym, tf, first, n - out.len())?;
            out.splice(0..0, older);
        }
        let skip = out.len().saturating_sub(n);
        out.drain(..skip);
        Ok(out)
    }
    fn since(&self, sym: &Symbol, tf: Timeframe, start: i64) -> Result<Vec<Bar>> {
        let mut out = self.page(sym, tf, None)?;
        while out.first().is_some_and(|b| b.time > start) {
            let older = self.page(sym, tf, Some(out[0].time - 1))?;
            if older.is_empty() || older[0].time >= out[0].time {
                break;
            }
            out.splice(0..0, older);
        }
        out.retain(|b| b.time >= start);
        Ok(out)
    }
    fn before(&self, sym: &Symbol, tf: Timeframe, end: i64, n: usize) -> Result<Vec<Bar>> {
        provider::page_back(|end| self.page(sym, tf, Some(end)), end, n)
    }
    fn stream(&self, sym: &Symbol, tf: Timeframe, sink: &mut dyn FnMut(Live) -> bool) -> Result<()> {
        let iv = interval(tf).ok_or_else(|| Error::Bad(format!("Gate has no {} bars", tf.label())))?;
        let sub = serde_json::json!({"time": provider::now_ms()/1000, "channel": "spot.candlesticks", "event": "subscribe", "payload": [iv, pair(sym)?]}).to_string();
        provider::ws_candles("api.gateio.ws", 443, "/ws/v4/", &sub, None, parse_ws, sink)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "manual public Gate API and WebSocket smoke test"]
    fn live_gate_spot_catalogue_history_and_stream() {
        let gate = Gate::default();
        let list = gate.symbols().unwrap();
        let btc = list
            .iter()
            .find(|s| s.id == "GATE:BTCUSDT")
            .expect("public BTC spot pair");
        let tf = Timeframe::parse("1m").unwrap();
        let bars = gate.latest(btc, tf, 20).unwrap();
        assert_eq!(bars.len(), 20);
        assert!(bars.windows(2).all(|w| w[0].time < w[1].time));
        let older = gate.before(btc, tf, bars[0].time, 5).unwrap();
        assert_eq!(older.len(), 5);
        assert!(older.last().unwrap().time < bars[0].time);
        let deep = gate.latest(btc, tf, 11_000).unwrap();
        assert!(
            (9_000..=10_000).contains(&deep.len()),
            "Gate's native history cap must end paging without an error"
        );
        let three = crate::resample::resample_crypto(&bars, Timeframe::parse("3m").unwrap());
        assert!(three.iter().all(|b| b.time % 180_000 == 0));
        let began = std::time::Instant::now();
        let mut seen = 0;
        gate.stream(btc, tf, &mut |event| {
            if let Live::Bar(b) = event {
                assert!(b.high >= b.low);
                assert!(b.volume >= 0.0);
                seen += 1;
            }
            seen < 2 && began.elapsed() < std::time::Duration::from_secs(12)
        })
        .unwrap();
        assert!(seen > 0, "Gate stream must deliver public candles");
        println!(
            "Gate public smoke: {} listed pairs, {} history bars, {} streamed updates",
            list.len(),
            bars.len(),
            seen
        );
    }
    #[test]
    fn gate_volume_is_base_currency_and_candles_are_ordered() {
        let bars = parse_candles(&serde_json::json!([
            ["1700000100", "900", "11", "12", "9", "10", "81", "false"],
            ["1700000040", "700", "10", "11", "8", "9", "70", "true"]
        ]))
        .unwrap();
        assert_eq!(bars[0].time, 1700000040000);
        assert_eq!((bars[1].open, bars[1].close, bars[1].volume), (10.0, 11.0, 81.0));
        let streamed = parse_ws(
            &serde_json::json!({"channel":"spot.candlesticks","event":"update","result":{"t":"1700000100","o":"10","h":"12","l":"9","c":"11","v":"900","a":"81"}}),
        );
        assert_eq!(streamed, bars[1..]);
        assert!(parse_candles(&serde_json::json!({"label":"INVALID_PARAM_VALUE"})).is_err());
        assert!(
            parse_candles(&serde_json::json!([[
                "1700000100",
                "900",
                "11",
                "12",
                "9",
                "10",
                "true"
            ]]))
            .is_err()
        );
    }
    #[test]
    fn gate_catalogue_excludes_untradable_pairs_and_keeps_pair_metadata() {
        let v = serde_json::json!([{"base":"TOKEN","quote":"USDT","precision":4,"amount_precision":2,"trade_status":"tradable"},{"base":"OLD","quote":"USDT","precision":4,"trade_status":"untradable"}]);
        let s = parse_symbols(&v).unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!(pair(&s[0]).unwrap(), "TOKEN_USDT");
        assert_eq!(s[0].tick_size, 0.0001);
        assert_eq!(s[0].min_qty, 0.01);
        assert!(interval(Timeframe::parse("3m").unwrap()).is_none());
        assert_eq!(
            crate::resample::choose_base(Timeframe::parse("3m").unwrap(), &Gate::default().natives()),
            Timeframe::parse("1m")
        );
    }
}

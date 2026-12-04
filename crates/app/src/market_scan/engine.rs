//! Snapshot screening: each pair's selected intervals share one evaluation
//! time. Only closed bars and an exact alertcondition title can match.

use crate::i18n::{msg, nt};
use opentern_core::{Bar, Symbol, Timeframe, bartime, calendar::Market};
use opentern_pine::{Env, Script};
use opentern_series::study::Inputs;
use std::path::{Path, PathBuf};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use std::time::Duration;

pub const EXCHANGES: &[(&str, &str)] = &[
    ("BINANCE", "Binance"),
    ("GATE", "Gate"),
    ("OKX", "OKX"),
    ("BYBIT", "Bybit"),
    ("COINBASE", "Coinbase"),
    ("KRAKEN", "Kraken"),
];

#[derive(Clone)]
pub struct Profile {
    pub file: String,
    pub script: Script,
    stamp: Option<(std::time::SystemTime, u64)>,
}

impl Profile {
    pub fn current(&self, folder: &Path) -> bool {
        file_stamp(&folder.join(&self.file)) == self.stamp
    }
}

fn file_stamp(path: &Path) -> Option<(std::time::SystemTime, u64)> {
    let m = std::fs::metadata(path).ok()?;
    Some((m.modified().ok()?, m.len()))
}

pub fn prepare(folder: &Path, file: &str, symbol: &Symbol) -> Result<Profile, String> {
    if !opentern_core::transfer::stays_inside(file) || !file.ends_with(".pine") {
        return Err(nt!("Select a Pine indicator from your indicators folder.").into());
    }
    let source = std::fs::read_to_string(folder.join(file)).map_err(|e| msg!("Couldn't read {file}: {e}"))?;
    let env = Env {
        libraries: crate::pine_host::libraries_in(folder),
        dynamic_symbol: true,
        ..crate::pine_host::env_of(symbol)
    };
    let script = opentern_pine::compile(&source, file, env).map_err(|e| e.to_string())?;
    if script.kind() != opentern_pine::Kind::Indicator {
        return Err(nt!("Select an indicator, not a strategy or library.").into());
    }
    if script.alert_conditions().is_empty() {
        return Err(nt!("This indicator needs an alertcondition() for the signal to scan.").into());
    }
    Ok(Profile {
        file: file.into(),
        script,
        stamp: file_stamp(&folder.join(file)),
    })
}

#[derive(Clone, Debug)]
pub struct Hit {
    pub tf: Timeframe,
    pub bar_time: i64,
    pub close_time: i64,
    pub price: f64,
    pub bars: usize,
}

pub struct Match {
    pub symbol: Symbol,
    pub checked_at: i64,
    pub hits: Vec<Hit>,
}

pub enum Event {
    Catalogue {
        total: usize,
        warnings: Vec<String>,
    },
    Pair {
        symbol: String,
        checked_at: i64,
        result: Result<Option<Match>, String>,
    },
    Failed(String),
    Done,
}

pub struct Session {
    pub rx: crossbeam_channel::Receiver<Event>,
    pub cancel: Arc<AtomicBool>,
}

impl Drop for Session {
    fn drop(&mut self) {
        self.cancel.store(true, Ordering::Relaxed);
    }
}

#[derive(Clone)]
pub struct Job {
    pub profile: Arc<Profile>,
    pub inputs: Inputs,
    pub exchange: String,
    pub quote: String,
    pub signal: String,
    pub timeframes: Vec<Timeframe>,
    pub history: usize,
    pub cache: PathBuf,
    pub demo: bool,
}

fn stopped(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::Relaxed) {
        Err(nt!("Scan stopped.").into())
    } else {
        Ok(())
    }
}

fn send(tx: &crossbeam_channel::Sender<Event>, event: Event, cancel: &AtomicBool, wake: &dyn Fn()) -> bool {
    let mut event = event;
    loop {
        match tx.send_timeout(event, Duration::from_millis(100)) {
            Ok(()) => {
                wake();
                return true;
            }
            Err(crossbeam_channel::SendTimeoutError::Timeout(e)) if !cancel.load(Ordering::Relaxed) => event = e,
            _ => return false,
        }
    }
}

pub fn spawn(job: Job, wake: Arc<dyn Fn() + Send + Sync>) -> Result<Session, String> {
    let (tx, rx) = crossbeam_channel::bounded(32);
    let cancel = Arc::new(AtomicBool::new(false));
    let stop = cancel.clone();
    std::thread::Builder::new()
        .name("market-scan".into())
        .stack_size(32 << 20)
        .spawn(move || {
            let run = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let (symbols, warnings) =
                    opentern_data::rate_limit::with_cancel(stop.clone(), || catalogue(&job, &stop))?;
                if !send(
                    &tx,
                    Event::Catalogue {
                        total: symbols.len(),
                        warnings,
                    },
                    &stop,
                    &*wake,
                ) {
                    return Ok(());
                }
                // Two workers bound CPU, network connections and interpreter memory.
                // No complete universe of live chart instances is kept in RAM.
                let next = std::sync::atomic::AtomicUsize::new(0);
                std::thread::scope(|scope| {
                    for _ in 0..2 {
                        let (job, stop, tx, wake, symbols, next) = (&job, &stop, &tx, &wake, &symbols, &next);
                        std::thread::Builder::new()
                            .name("market-scan-pair".into())
                            .stack_size(32 << 20)
                            .spawn_scoped(scope, move || {
                                while !stop.load(Ordering::Relaxed) {
                                    let i = next.fetch_add(1, Ordering::Relaxed);
                                    let Some(symbol) = symbols.get(i) else { break };
                                    let checked_at = jiff::Timestamp::now().as_millisecond();
                                    let result = opentern_data::rate_limit::with_cancel(stop.clone(), || {
                                        evaluate_pair(job, symbol, checked_at, stop)
                                    });
                                    if stop.load(Ordering::Relaxed) {
                                        break;
                                    }
                                    if !send(
                                        tx,
                                        Event::Pair {
                                            symbol: symbol.id.clone(),
                                            checked_at,
                                            result,
                                        },
                                        stop,
                                        &**wake,
                                    ) {
                                        break;
                                    }
                                }
                            })
                            .map_err(|e| e.to_string())?;
                    }
                    Ok::<(), String>(())
                })?;
                Ok::<(), String>(())
            }));
            let error = match run {
                Ok(Err(e)) if !stop.load(Ordering::Relaxed) => Some(e),
                Err(_) => Some(nt!("The scan stopped after an indicator error.").into()),
                _ => None,
            };
            if let Some(e) = error {
                let _ = send(&tx, Event::Failed(e), &stop, &*wake);
            }
            let _ = send(&tx, Event::Done, &stop, &*wake);
        })
        .map_err(|e| e.to_string())?;
    Ok(Session { rx, cancel })
}

fn live_catalogue(exchange: &str) -> Result<Vec<Symbol>, String> {
    use opentern_data::{binance::Binance, bybit::Bybit, coinbase::Coinbase, gate::Gate, kraken::Kraken, okx::Okx};
    match exchange {
        "BINANCE" => Binance::default().symbols(),
        "BYBIT" => Bybit::default().symbols(),
        "GATE" => Gate::default().symbols(),
        "OKX" => Okx::default().symbols(),
        "COINBASE" => Coinbase::default().symbols(),
        "KRAKEN" => Kraken::default().symbols(),
        _ => return Err(nt!("Select a supported exchange.").into()),
    }
    .map_err(|e| e.to_string())
}

fn source(exchange: &str) -> &'static str {
    match exchange {
        "BINANCE" => "binance",
        "BYBIT" => "bybit",
        "GATE" => "gate",
        "OKX" => "okx",
        "COINBASE" => "coinbase",
        "KRAKEN" => "kraken",
        _ => "",
    }
}

fn catalogue(job: &Job, cancel: &AtomicBool) -> Result<(Vec<Symbol>, Vec<String>), String> {
    if job.demo {
        let mut symbols = opentern_core::starter_watchlist()
            .into_iter()
            .filter(|s| s.kind == opentern_core::AssetKind::Crypto)
            .collect::<Vec<_>>();
        for s in &mut symbols {
            if !job.exchange.is_empty() {
                s.id = format!("{}:{}", job.exchange, s.ticker());
            }
        }
        return Ok((filter_universe(symbols, &job.exchange, &job.quote), Vec::new()));
    }
    let mut symbols = Vec::new();
    let mut warnings = Vec::new();
    for &(exchange, _) in EXCHANGES {
        if !job.exchange.is_empty() && exchange != job.exchange {
            continue;
        }
        stopped(cancel)?;
        match live_catalogue(exchange) {
            Ok(list) => {
                if let Ok(c) = opentern_data::cache::Cache::open(&job.cache) {
                    let _ = c.save_symbols(source(exchange), &list);
                }
                symbols.extend(list);
            }
            Err(e) => {
                let tf = exchange;
                warnings.push(msg!("Scan {tf} failed: {e}"));
            }
        }
    }
    // Failed catalogues are disclosed rather than silently presented as a
    // complete scan, or substituted with another exchange's prices.
    Ok((filter_universe(symbols, &job.exchange, &job.quote), warnings))
}

fn filter_universe(mut symbols: Vec<Symbol>, exchange: &str, quote: &str) -> Vec<Symbol> {
    symbols.retain(|s| {
        s.kind == opentern_core::AssetKind::Crypto
            && !s.ticker().ends_with(".P")
            && (exchange.is_empty() || s.exchange() == exchange)
            && (quote.is_empty() || s.currency.eq_ignore_ascii_case(quote))
    });
    symbols.sort_by(|a, b| a.id.cmp(&b.id));
    symbols.dedup_by(|a, b| a.id == b.id);
    symbols
}

fn closed_bars(mut bars: Vec<Bar>, tf: Timeframe, as_of: i64) -> Result<Vec<Bar>, String> {
    let tz = jiff::tz::TimeZone::UTC;
    bars.retain(|b| bartime::close_in(tf, b.time, &tz, Market::Crypto) <= as_of);
    let last = bars
        .last()
        .ok_or_else(|| nt!("No closed candles are available.").to_string())?;
    let end = bartime::close_in(tf, last.time, &tz, Market::Crypto);
    if bartime::close_in(tf, end, &tz, Market::Crypto) <= as_of {
        return Err(nt!("The latest closed candle is missing or stale.").into());
    }
    Ok(bars)
}

fn evaluate_pair(job: &Job, symbol: &Symbol, checked_at: i64, cancel: &AtomicBool) -> Result<Option<Match>, String> {
    evaluate_with(job, symbol, checked_at, cancel, &mut |symbol, tf, count| {
        opentern_data::hub::fetch_once(&job.cache, job.demo, symbol, tf, count)
    })
}

fn evaluate_with(
    job: &Job,
    symbol: &Symbol,
    checked_at: i64,
    cancel: &AtomicBool,
    fetch: &mut impl FnMut(&Symbol, Timeframe, usize) -> Result<Vec<Bar>, String>,
) -> Result<Option<Match>, String> {
    let mut hits = Vec::new();
    for &tf in &job.timeframes {
        stopped(cancel)?;
        let failed = |e: String| {
            let tf = tf.label();
            msg!("Scan {tf} failed: {e}")
        };
        let bars = fetch(symbol, tf, job.history + 2).map_err(failed)?;
        let mut bars = closed_bars(bars, tf, checked_at).map_err(failed)?;
        let skip = bars.len().saturating_sub(job.history);
        bars.drain(..skip);
        let feeds: opentern_pine::Feeds = Default::default();
        let env = Env {
            feeds: feeds.clone(),
            ..crate::pine_host::env_of(symbol)
        };
        let script = job.profile.script.with_symbol_env(env).map_err(|e| e.to_string())?;
        let mut settled = false;
        for _ in 0..8 {
            stopped(cancel)?;
            let mut study = script.study(&job.inputs);
            // Every supplied bar is closed history. run() evaluates the last
            // one as confirmed too; Instance would mark it as still forming.
            study.run(&bars, tf);
            if let Some(e) = study.error() {
                return Err(failed(e.to_string()));
            }
            if study.wanted().is_empty() {
                let last = bars.last().expect("closed bars checked");
                if !study
                    .alerts()
                    .iter()
                    .any(|a| a.time == last.time && a.title == job.signal)
                {
                    return Ok(None);
                }
                hits.push(Hit {
                    tf,
                    bar_time: last.time,
                    close_time: bartime::close_in(tf, last.time, &jiff::tz::TimeZone::UTC, Market::Crypto),
                    price: last.close,
                    bars: bars.len(),
                });
                settled = true;
                break;
            }
            let wanted = study.wanted().to_vec();
            drop(study);
            let mut added = 0;
            for (text, requested_tf) in wanted {
                stopped(cancel)?;
                let key = opentern_pine::feed_key(&text, requested_tf);
                if feeds.read().unwrap_or_else(|e| e.into_inner()).contains_key(&key) {
                    continue;
                }
                let other = resolve_symbol(&text, symbol);
                let count = feed_count(&bars, requested_tf);
                let failed = |e: String| {
                    let tf = format!("{text} {}", requested_tf.label());
                    msg!("Scan {tf} failed: {e}")
                };
                let mut data = fetch(&other, requested_tf, count).map_err(failed)?;
                // Do not introduce future bars into this pair's snapshot.
                data.retain(|b| b.time <= checked_at);
                if data.is_empty() {
                    return Err(msg!("No data for {text}."));
                }
                if EXCHANGES.iter().any(|(e, _)| *e == other.exchange()) {
                    closed_bars(data.clone(), requested_tf, checked_at).map_err(failed)?;
                }
                feeds
                    .write()
                    .unwrap_or_else(|e| e.into_inner())
                    .insert(key, Arc::new(data));
                added += 1;
            }
            if added == 0 {
                return Err(nt!("The indicator's external data requests could not be resolved.").into());
            }
        }
        if !settled {
            return Err(nt!("The indicator's external data requests could not be resolved.").into());
        }
        // AND short-circuiting above avoids computing all remaining intervals
        // for the many pairs that do not have the first selected signal.
    }
    Ok(Some(Match {
        symbol: symbol.clone(),
        checked_at,
        hits,
    }))
}

fn feed_count(bars: &[Bar], tf: Timeframe) -> usize {
    let span = bars
        .last()
        .zip(bars.first())
        .map_or(0, |(last, first)| last.time - first.time);
    ((span.max(0) / tf.millis().unwrap_or(30 * 86_400_000).max(1)) as usize + 300).clamp(300, 20_000)
}

fn resolve_symbol(text: &str, current: &Symbol) -> Symbol {
    if text.is_empty() || text == current.id || text == current.ticker() {
        return current.clone();
    }
    let known = opentern_core::starter_watchlist();
    let id = opentern_data::expr::resolve(text, &known);
    known.into_iter().find(|s| s.id == id).unwrap_or_else(|| {
        let mut s = Symbol::bare(&id);
        s.currency = opentern_data::expr::guess_currency(&id);
        s.timezone = opentern_data::expr::guess_tz(&id);
        s
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "manual local indicator and public market-data scan smoke test"]
    fn local_indicator_public_scan() {
        let path = PathBuf::from(std::env::var_os("OPENTERN_PROFILE_SCRIPT").expect("set OPENTERN_PROFILE_SCRIPT"));
        let source = std::fs::read_to_string(path).unwrap();
        let symbol = Symbol {
            currency: "USDT".into(),
            ..Symbol::bare("GATE:BTCUSDT")
        };
        let mut job = fixture(&source, &["5m"]);
        let titles = job.profile.script.alert_conditions();
        job.signal = std::env::var("OPENTERN_SCAN_SIGNAL").unwrap_or_else(|_| titles[0].clone());
        assert!(titles.contains(&job.signal));
        job.history = 5000;
        job.demo = false;
        job.cache = std::env::temp_dir().join(format!("opentern-private-scan-{}", std::process::id()));
        let now = jiff::Timestamp::now().as_millisecond();
        for period in ["3m", "5m", "15m", "30m"] {
            job.timeframes = vec![Timeframe::parse(period).unwrap()];
            let began = std::time::Instant::now();
            let result =
                evaluate_pair(&job, &symbol, now, &AtomicBool::new(false)).unwrap_or_else(|e| panic!("{period}: {e}"));
            println!(
                "Public scan smoke: {period}, matches={}, elapsed_ms={}",
                result.is_some(),
                began.elapsed().as_millis()
            );
        }
    }

    fn fixture(source: &str, timeframes: &[&str]) -> Job {
        let script = opentern_pine::compile(
            source,
            "scan-test.pine",
            Env {
                dynamic_symbol: true,
                ..Default::default()
            },
        )
        .unwrap();
        let inputs = script.meta().default_inputs();
        Job {
            profile: Arc::new(Profile {
                file: "scan-test.pine".into(),
                script,
                stamp: None,
            }),
            inputs,
            exchange: "GATE".into(),
            quote: String::new(),
            signal: "Entry".into(),
            timeframes: timeframes.iter().map(|s| Timeframe::parse(s).unwrap()).collect(),
            history: 100,
            cache: PathBuf::new(),
            demo: true,
        }
    }

    fn candles(tf: Timeframe, now: i64, buy: bool, forming_buy: bool) -> Vec<Bar> {
        let ms = tf.millis().unwrap();
        let current = now.div_euclid(ms) * ms;
        (0..30)
            .rev()
            .map(|i| {
                let time = current - i * ms;
                let mut b = bar(time);
                b.close = if (i == 0 && forming_buy) || (i != 0 && buy) {
                    1.5
                } else {
                    0.75
                };
                b
            })
            .collect()
    }

    #[test]
    fn every_selected_period_requires_the_exact_signal_on_closed_candles() {
        let source = "//@version=6\nindicator(\"Signal\")\nalertcondition(close>open and barstate.isconfirmed,\"Entry\",\"Entry\")\nalertcondition(close<open,\"Exit\",\"Exit\")";
        let symbol = Symbol::bare("GATE:TOKENUSDT");
        let now = 1_700_000_012_000;
        let cancel = AtomicBool::new(false);
        for periods in [
            &["5m", "15m"][..],
            &["5m", "15m", "30m"][..],
            &["3m", "5m", "15m", "30m", "1h"][..],
        ] {
            let job = fixture(source, periods);
            let result = evaluate_with(&job, &symbol, now, &cancel, &mut |_, tf, _| {
                Ok(candles(tf, now, true, false))
            })
            .unwrap()
            .unwrap();
            assert_eq!(result.hits.len(), periods.len());
            for h in result.hits {
                assert!(h.close_time <= now);
                assert!(h.bar_time < now);
            }
            // A bearish 15m candle cannot count as another kind of bullish
            // signal, nor can a transient buy on the forming candle match.
            assert!(
                evaluate_with(&job, &symbol, now, &cancel, &mut |_, tf, _| Ok(candles(
                    tf,
                    now,
                    tf != Timeframe::parse("15m").unwrap(),
                    true
                )))
                .unwrap()
                .is_none()
            );
        }
        let job = fixture(source, &["5m"]);
        assert!(
            evaluate_with(&job, &symbol, now, &cancel, &mut |_, tf, _| Ok(candles(
                tf, now, false, true
            )))
            .unwrap()
            .is_none()
        );
        let mut history = candles(Timeframe::parse("5m").unwrap(), now, true, true);
        let n = history.len();
        history[n - 2].close = 0.75;
        assert!(
            evaluate_with(&job, &symbol, now, &cancel, &mut |_, _, _| Ok(history.clone()))
                .unwrap()
                .is_none(),
            "an older signal is not the latest closed candle"
        );
    }

    #[test]
    fn scan_preserves_inputs_resolves_lower_timeframes_and_reports_stale_feeds() {
        let source = "//@version=6\nindicator(\"External\")\nlevel=input.float(0.0)\nx=request.security(syminfo.tickerid,\"3\",ta.sma(close,2))\nalertcondition(x>level and barstate.isconfirmed,\"Entry\",\"Entry\")";
        let mut job = fixture(source, &["5m"]);
        let symbol = Symbol::bare("GATE:TOKENUSDT");
        let now = 1_700_000_012_000;
        let cancel = AtomicBool::new(false);
        let mut calls = Vec::new();
        let result = evaluate_with(&job, &symbol, now, &cancel, &mut |s, tf, _| {
            calls.push((s.id.clone(), tf));
            Ok(candles(tf, now, true, true))
        })
        .unwrap();
        assert!(result.is_some());
        assert!(
            calls
                .iter()
                .any(|(s, tf)| *s == symbol.id && *tf == Timeframe::parse("3m").unwrap())
        );
        job.inputs.set(
            job.profile.script.meta().inputs[0].id,
            opentern_series::study::Value::Float(100.0),
        );
        assert!(
            evaluate_with(&job, &symbol, now, &cancel, &mut |_, tf, _| Ok(candles(
                tf, now, true, true
            )))
            .unwrap()
            .is_none()
        );
        let error = evaluate_with(&job, &symbol, now, &cancel, &mut |_, tf, _| {
            Ok(candles(
                tf,
                if tf == Timeframe::parse("3m").unwrap() {
                    now - 86_400_000
                } else {
                    now
                },
                true,
                true,
            ))
        })
        .err()
        .expect("stale external feed must fail the row");
        assert!(error.contains("stale"), "{error}");
        cancel.store(true, Ordering::Relaxed);
        assert!(
            evaluate_with(&job, &symbol, now, &cancel, &mut |_, _, _| panic!(
                "a stopped scan must not fetch"
            ))
            .is_err()
        );
    }

    #[test]
    fn and_scans_short_circuit_but_network_errors_are_not_treated_as_matches() {
        let source = "indicator(\"And\")\nalertcondition(close>open,\"Entry\",\"Entry\")";
        let job = fixture(source, &["5m", "15m", "30m"]);
        let symbol = Symbol::bare("GATE:TOKENUSDT");
        let now = 1_700_000_012_000;
        let mut calls = 0;
        let result = evaluate_with(&job, &symbol, now, &AtomicBool::new(false), &mut |_, tf, _| {
            calls += 1;
            Ok(candles(tf, now, false, true))
        })
        .unwrap();
        assert!(result.is_none());
        assert_eq!(calls, 1);
        assert!(
            evaluate_with(&job, &symbol, now, &AtomicBool::new(false), &mut |_, _, _| Err(
                "service unavailable".into()
            ))
            .is_err()
        );
    }

    fn bar(t: i64) -> Bar {
        Bar {
            time: t,
            open: 1.0,
            high: 2.0,
            low: 0.5,
            close: 1.5,
            volume: 10.0,
        }
    }

    #[test]
    fn screening_uses_each_intervals_latest_closed_bar() {
        let five = Timeframe::parse("5m").unwrap();
        let fifteen = Timeframe::parse("15m").unwrap();
        let now = 32 * 60_000;
        assert_eq!(
            closed_bars(vec![bar(20 * 60_000), bar(25 * 60_000), bar(30 * 60_000)], five, now)
                .unwrap()
                .last()
                .unwrap()
                .time,
            25 * 60_000
        );
        assert_eq!(
            closed_bars(vec![bar(0), bar(15 * 60_000), bar(30 * 60_000)], fifteen, now)
                .unwrap()
                .last()
                .unwrap()
                .time,
            15 * 60_000
        );
        assert!(closed_bars(vec![bar(20 * 60_000)], five, now).is_err());
        assert!(closed_bars(vec![bar(30 * 60_000)], five, now).is_err());
    }

    #[test]
    fn universe_keeps_every_pair_and_exchange_without_a_top_n_cutoff() {
        let mut all: Vec<Symbol> = (0..2500)
            .map(|i| Symbol {
                id: format!("GATE:COIN{i}USDT"),
                kind: opentern_core::AssetKind::Crypto,
                currency: "USDT".into(),
                ..Symbol::bare("")
            })
            .collect();
        all.push(Symbol {
            id: "OKX:COIN0USDT".into(),
            ..all[0].clone()
        });
        all.push(Symbol {
            id: "GATE:COIN0USDT.P".into(),
            ..all[0].clone()
        });
        all.push(all[0].clone());
        assert_eq!(filter_universe(all.clone(), "", "").len(), 2501);
        assert_eq!(filter_universe(all, "GATE", "USDT").len(), 2500);
    }
}

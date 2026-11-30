//! Watches alerts with no chart: a data session per (symbol, interval) an
//! alert needs, and each plot or script alert's study run on those bars.
//! The app uses it for alerts whose symbol or study isn't on the chart;
//! the background process (`opentern --daemon`) for every alert. Nothing
//! here touches the UI.

use opentern_core::{Bar, Symbol, Timeframe};
use opentern_data::{Event, Request};
use opentern_engine::alerts::{Alert, Condition};
use opentern_pine::PineStudy;
use opentern_series::study::{Inputs, Instance, sessions};
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime};

const RECHECK: Duration = Duration::from_secs(2);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ScriptFrequency {
    All,
    OncePerBar,
    OncePerBarClose,
}

/// Keep Pine's frequency alongside its message: dynamic prices do not create
/// another once-per-bar event, and close-only calls must wait for bar close.
#[derive(Clone, Debug)]
pub struct ScriptEvent {
    pub time: i64,
    pub message: String,
    pub title: String,
    pub frequency: ScriptFrequency,
}

/// What an alert sees now.
pub enum Probe {
    /// (value, level, bar time) for price, line and plot alerts.
    Values(f64, f64, i64),
    /// Script events, including their frequency, and the forming bar's time.
    Script(Vec<ScriptEvent>, i64),
    /// The first successful evaluation after rebuilding a study: history
    /// seeds the deduplication set and must never be delivered as new.
    ScriptReset(Vec<ScriptEvent>, i64),
    Failed(String),
    /// Not known yet (no bars, or the study failed).
    Nothing,
}

struct Feed {
    session: u64,
    symbol: Symbol,
    tf: Timeframe,
    bars: Vec<Bar>,
    /// Bumped on every change; `resets` when the whole series is replaced.
    version: u64,
    resets: u64,
}

struct Run {
    /// The spec and feed it was built for (rebuilt if either changes).
    key: String,
    inst: Option<Instance>,
    version: u64,
    resets: u64,
    error: Option<String>,
    checked: Instant,
    source: Option<(Option<SystemTime>, u64)>,
    retry: Option<Instant>,
    fresh: bool,
}

pub struct Watcher {
    feeds: HashMap<String, Feed>,
    runs: HashMap<i64, Run>,
    scripts: PathBuf,
}

/// The data an alert needs: its symbol on its interval.
fn feed_key(a: &Alert) -> String {
    format!("{}|{}", a.symbol, a.tf)
}

fn script_stamp(scripts: &std::path::Path, id: &str) -> Option<(Option<SystemTime>, u64)> {
    if opentern_series::builtins::by_id(id).is_some() {
        return None;
    }
    let file = id.split_once(':').map_or(id, |(_, file)| file);
    if !opentern_core::transfer::stays_inside(file) {
        return None;
    }
    let metadata = std::fs::metadata(scripts.join(file)).ok()?;
    Some((metadata.modified().ok(), metadata.len()))
}

impl Watcher {
    pub fn new(scripts: PathBuf) -> Watcher {
        Watcher {
            feeds: HashMap::new(),
            runs: HashMap::new(),
            scripts,
        }
    }

    pub fn set_scripts_dir(&mut self, dir: PathBuf) {
        if dir != self.scripts {
            self.scripts = dir;
            self.runs.clear();
        }
    }

    /// Opens sessions for these alerts' symbols and closes the rest.
    pub fn sync<'a>(&mut self, alerts: impl Iterator<Item = &'a Alert>, send: &dyn Fn(Request)) {
        let mut wanted: HashMap<String, (Symbol, Timeframe)> = HashMap::new();
        let mut ids = Vec::new();
        for a in alerts {
            ids.push(a.id);
            let Some(tf) = Timeframe::parse(&a.tf) else { continue };
            let sym = a.sym.clone().unwrap_or_else(|| Symbol::bare(&a.symbol));
            wanted.entry(feed_key(a)).or_insert((sym, tf));
        }
        self.feeds.retain(|k, f| {
            let keep = wanted.contains_key(k);
            if !keep {
                send(Request::Close { chart: f.session });
            }
            keep
        });
        for (k, (symbol, tf)) in wanted {
            if self.feeds.contains_key(&k) {
                continue;
            }
            let session = crate::chart::new_session_id();
            send(Request::Open {
                chart: session,
                symbol: symbol.clone(),
                tf,
                ext: false,
            });
            self.feeds.insert(
                k,
                Feed {
                    session,
                    symbol,
                    tf,
                    bars: Vec::new(),
                    version: 0,
                    resets: 0,
                },
            );
        }
        self.runs.retain(|id, _| ids.contains(id));
    }

    /// Takes the hub events meant for its sessions; hands back the rest.
    pub fn apply(&mut self, e: Event) -> Option<Event> {
        let chart = match &e {
            Event::Bars { chart, .. } | Event::Tick { chart, .. } | Event::Lot { chart, .. } => *chart,
            Event::Status { chart, .. } | Event::Corporate { chart, .. } => *chart,
            _ => return Some(e),
        };
        let Some(f) = self.feeds.values_mut().find(|f| f.session == chart) else {
            return Some(e);
        };
        match e {
            Event::Bars { bars, .. } => {
                f.bars = bars;
                f.version += 1;
                f.resets += 1;
            }
            Event::Tick { bar, .. } => {
                match f.bars.last_mut() {
                    Some(last) if last.time == bar.time => *last = bar,
                    Some(last) if last.time > bar.time => return None,
                    _ => f.bars.push(bar),
                }
                f.version += 1;
            }
            Event::Lot { min_qty, .. } => f.symbol.min_qty = min_qty,
            _ => {}
        }
        None
    }

    /// The latest price of a symbol it follows, on any interval.
    pub fn price(&self, symbol: &str) -> Option<f64> {
        self.feeds
            .values()
            .filter(|f| f.symbol.id == symbol)
            .filter_map(|f| f.bars.last())
            .max_by_key(|b| b.time)
            .map(|b| b.close)
    }

    /// A study's error, if its alert's study couldn't be built.
    pub fn error(&self, id: i64) -> Option<&str> {
        self.runs.get(&id).and_then(|r| r.error.as_deref())
    }

    /// What the alert sees now.
    pub fn probe(&mut self, a: &Alert, now: i64) -> Probe {
        let Some(f) = self.feeds.get(&feed_key(a)) else {
            return Probe::Nothing;
        };
        let Some(last) = f.bars.last() else {
            return Probe::Nothing;
        };
        let (price, bucket) = (last.close, last.time);
        match &a.condition {
            Condition::Price { value, .. } => Probe::Values(price, *value, bucket),
            Condition::Line { .. } => match a.condition.line_price(now) {
                Some(l) => Probe::Values(price, l, bucket),
                None => Probe::Nothing,
            },
            Condition::Plot { plot, value, .. } => {
                let (plot, value) = (*plot, *value);
                let Some(inst) = self.run(a) else {
                    return self
                        .error(a.id)
                        .map_or(Probe::Nothing, |e| Probe::Failed(e.to_string()));
                };
                match inst.out.plots.get(plot).and_then(|p| p.last()) {
                    Some(v) => Probe::Values(*v, value.unwrap_or(price), bucket),
                    None => Probe::Nothing,
                }
            }
            Condition::Script { .. } => {
                let Some(inst) = self.run(a) else {
                    return self
                        .error(a.id)
                        .map_or(Probe::Nothing, |e| Probe::Failed(e.to_string()));
                };
                let Some(list) = script_alerts(inst) else {
                    return Probe::Nothing;
                };
                if self.runs.get_mut(&a.id).is_some_and(|r| std::mem::take(&mut r.fresh)) {
                    Probe::ScriptReset(list, bucket)
                } else {
                    Probe::Script(list, bucket)
                }
            }
        }
    }

    /// The alert's study, built on first use and brought up to date with
    /// its feed.
    fn run(&mut self, a: &Alert) -> Option<&Instance> {
        let spec = a.study_spec.as_ref()?;
        let fk = feed_key(a);
        let f = self.feeds.get(&fk)?;
        let key = format!("{fk}|{}|{}", spec.id, spec.inputs);
        let now = Instant::now();
        let mut stale = self.runs.get(&a.id).is_none_or(|r| r.key != key);
        if let Some(r) = self.runs.get_mut(&a.id) {
            if now.duration_since(r.checked) >= RECHECK {
                r.checked = now;
                stale |= script_stamp(&self.scripts, &spec.id) != r.source;
            }
            stale |= r.retry.is_some_and(|retry| now >= retry);
        }
        if stale {
            let built = build(&self.scripts, &spec.id, &spec.inputs, &f.symbol);
            let (inst, error) = match built {
                Ok(i) => (Some(i), None),
                Err(e) => {
                    crate::diag::crumb(format!("alert {}: {e}", a.id));
                    (None, Some(e))
                }
            };
            self.runs.insert(
                a.id,
                Run {
                    key,
                    inst,
                    version: 0,
                    resets: u64::MAX,
                    checked: now,
                    source: script_stamp(&self.scripts, &spec.id),
                    retry: error.as_ref().map(|_| now + RECHECK),
                    fresh: true,
                    error,
                },
            );
        }
        let r = self.runs.get_mut(&a.id)?;
        let inst = r.inst.as_mut()?;
        if r.version != f.version {
            let tz = jiff::tz::TimeZone::get(&f.symbol.timezone).unwrap_or(jiff::tz::TimeZone::UTC);
            let s = sessions(&f.bars, f.tf, &tz);
            if r.resets != f.resets {
                inst.recompute(&f.bars, &s, f.tf);
            } else {
                inst.update(&f.bars, &s, f.tf);
            }
            r.version = f.version;
            r.resets = f.resets;
        }
        let error = study_error(inst);
        if error.is_some() && r.error.is_none() {
            r.retry = Some(now + RECHECK);
        } else if error.is_none() {
            r.retry = None;
        }
        r.error = error;
        if r.error.is_some() { None } else { r.inst.as_ref() }
    }
}

/// A built-in by id, or a script file (`pine:rsi.pine`) in `scripts`.
fn build(scripts: &std::path::Path, id: &str, inputs: &serde_json::Value, sym: &Symbol) -> Result<Instance, String> {
    let inputs: Option<Inputs> = serde_json::from_value(inputs.clone()).ok();
    if let Some(meta) = opentern_series::builtins::by_id(id) {
        let inputs = inputs
            .map(|i| i.normalized(meta))
            .unwrap_or_else(|| meta.default_inputs());
        return Ok(Instance::new(meta, &inputs));
    }
    let file = id.split_once(':').map(|(_, f)| f).unwrap_or(id);
    let inputs = inputs.unwrap_or_default();
    crate::pine_host::instance_for_file(scripts, file, sym, &inputs)
}

pub fn study_error(inst: &Instance) -> Option<String> {
    let st = inst.latest_state()?;
    if let Some(p) = st.downcast_ref::<PineStudy>() {
        p.error().map(ToString::to_string)
    } else {
        st.downcast_ref::<opentern_script::ScriptStudy>()?
            .error()
            .map(ToString::to_string)
    }
}

/// Every alert a script raised so far, from any language.
pub fn script_alerts(inst: &Instance) -> Option<Vec<ScriptEvent>> {
    let st = inst.latest_state()?;
    if let Some(p) = st.downcast_ref::<PineStudy>() {
        Some(
            p.alerts()
                .iter()
                .map(|a| ScriptEvent {
                    time: a.time,
                    message: a.message.clone(),
                    title: a.title.clone(),
                    // alertcondition's frequency is selected in the dialog.
                    frequency: if !a.title.is_empty() || a.freq == "all" {
                        ScriptFrequency::All
                    } else if a.freq == "once_per_bar_close" {
                        ScriptFrequency::OncePerBarClose
                    } else {
                        ScriptFrequency::OncePerBar
                    },
                })
                .collect(),
        )
    } else {
        st.downcast_ref::<opentern_script::ScriptStudy>().map(|p| {
            p.alerts()
                .iter()
                .map(|a| ScriptEvent {
                    time: a.time,
                    message: a.message.clone(),
                    title: String::new(),
                    frequency: ScriptFrequency::All,
                })
                .collect()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use opentern_engine::alerts::{Op, StudySpec};

    fn bar(t: i64, c: f64) -> Bar {
        Bar {
            time: t,
            open: c,
            high: c,
            low: c,
            close: c,
            volume: 1.0,
        }
    }

    #[test]
    fn queued_live_pine_bars_do_not_flush_old_signals_after_an_evaluation_gap() {
        use opentern_engine::alerts::Freq;
        for (tf, span) in [("1m", 60_000), ("3m", 180_000), ("5m", 300_000), ("15m", 900_000)] {
            for frequency in ["once_per_bar", "once_per_bar_close"] {
                let mut d = crate::drive::Driver::new(&format!("pine-queued-{tf}-{frequency}"));
                let scripts = d.dir.join("queued-scripts");
                std::fs::create_dir_all(&scripts).unwrap();
                std::fs::write(
                    scripts.join("queued.pine"),
                    format!("//@version=6\nindicator(\"Queued live signals\")\nplot(close)\nif barstate.isrealtime\n    alert(\"Signal \" + str.tostring(close), alert.freq_{frequency})\n"),
                ).unwrap();
                d.app.alerts.watcher.set_scripts_dir(scripts);
                d.app.alerts.save(
                    &mut d.app.store,
                    Alert {
                        symbol: "BINANCE:BTCUSDT".into(),
                        tf: tf.into(),
                        freq: Freq::EveryTime,
                        notify: false,
                        sound: false,
                        condition: Condition::Script {
                            uid: 1,
                            study: "Queued live signals".into(),
                            title: None,
                        },
                        study_spec: Some(StudySpec {
                            id: "pine:queued.pine".into(),
                            inputs: serde_json::Value::Null,
                        }),
                        ..Alert::default()
                    },
                );
                let alert = d.app.alerts.list[0].0.clone();
                d.app.alerts.watcher.feeds.insert(
                    feed_key(&alert),
                    Feed {
                        session: 1,
                        symbol: Symbol::bare(&alert.symbol),
                        tf: Timeframe::parse(tf).unwrap(),
                        bars: vec![bar(0, 100.0), bar(span, 101.0)],
                        version: 1,
                        resets: 1,
                    },
                );
                assert!(
                    d.app
                        .alerts
                        .evaluate(&mut d.app.store, |a, w, now| w.probe(a, now))
                        .is_empty()
                );
                // Feed several live bars before the next evaluation, as after
                // a suspended frame / burst of queued network events.
                for n in 2..=10 {
                    d.app.alerts.watcher.apply(Event::Tick {
                        chart: 1,
                        bar: bar(span * n, 100.0 + n as f64),
                    });
                }
                let fired = d.app.alerts.evaluate(&mut d.app.store, |a, w, now| w.probe(a, now));
                let expected = usize::from(frequency == "once_per_bar");
                assert_eq!(
                    fired.len(),
                    expected,
                    "{tf}/{frequency}: sent accumulated historical signals"
                );
                d.app.alerts.watcher.apply(Event::Tick {
                    chart: 1,
                    bar: bar(span * 11, 111.0),
                });
                assert_eq!(
                    d.app
                        .alerts
                        .evaluate(&mut d.app.store, |a, w, now| w.probe(a, now))
                        .len(),
                    1,
                    "{tf}/{frequency}: next live bar/close stopped working"
                );
            }
        }
    }

    #[test]
    fn pine_alert_frequency_survives_live_price_updates_in_three_and_five_minute_bars() {
        use opentern_engine::alerts::Freq;
        for (tf, span) in [("3m", 180_000), ("5m", 300_000)] {
            for frequency in ["once_per_bar", "once_per_bar_close"] {
                let mut d = crate::drive::Driver::new(&format!("pine-frequency-{tf}-{frequency}"));
                let scripts = d.dir.join("frequency-scripts");
                std::fs::create_dir_all(&scripts).unwrap();
                std::fs::write(scripts.join("dynamic.pine"), format!(
                    "//@version=6\nindicator(\"Synthetic dynamic alert\")\nplot(close)\nalert(\"Signal \" + str.tostring(close), alert.freq_{frequency})\n"
                )).unwrap();
                d.app.alerts.watcher.set_scripts_dir(scripts);
                d.app.alerts.save(
                    &mut d.app.store,
                    Alert {
                        symbol: "BINANCE:BTCUSDT".into(),
                        tf: tf.into(),
                        freq: Freq::EveryTime,
                        notify: false,
                        sound: false,
                        condition: Condition::Script {
                            uid: 1,
                            study: "Synthetic dynamic alert".into(),
                            title: None,
                        },
                        study_spec: Some(StudySpec {
                            id: "pine:dynamic.pine".into(),
                            inputs: serde_json::Value::Null,
                        }),
                        ..Alert::default()
                    },
                );
                let alert = d.app.alerts.list[0].0.clone();
                d.app.alerts.watcher.feeds.insert(
                    feed_key(&alert),
                    Feed {
                        session: 1,
                        symbol: Symbol::bare(&alert.symbol),
                        tf: Timeframe::parse(tf).unwrap(),
                        bars: vec![bar(0, 100.0), bar(span, 101.0)],
                        version: 1,
                        resets: 1,
                    },
                );
                assert!(
                    d.app
                        .alerts
                        .evaluate(&mut d.app.store, |a, w, now| w.probe(a, now))
                        .is_empty()
                );
                d.app.alerts.watcher.apply(Event::Tick {
                    chart: 1,
                    bar: bar(span * 2, 102.0),
                });
                let fired = d.app.alerts.evaluate(&mut d.app.store, |a, w, now| w.probe(a, now));
                assert_eq!(fired.len(), 1, "{tf}/{frequency}: first eligible event missing");
                for price in [103.0, 104.0, 105.0] {
                    d.app.alerts.watcher.apply(Event::Tick {
                        chart: 1,
                        bar: bar(span * 2, price),
                    });
                    assert!(
                        d.app
                            .alerts
                            .evaluate(&mut d.app.store, |a, w, now| w.probe(a, now))
                            .is_empty(),
                        "{tf}/{frequency}: repeated a signal when price changed to {price}"
                    );
                }
                d.app.alerts.watcher.apply(Event::Tick {
                    chart: 1,
                    bar: bar(span * 3, 106.0),
                });
                assert_eq!(
                    d.app
                        .alerts
                        .evaluate(&mut d.app.store, |a, w, now| w.probe(a, now))
                        .len(),
                    1,
                    "{tf}/{frequency}: next bar must still deliver"
                );
            }
        }
    }

    #[test]
    fn a_plot_alert_runs_its_study_off_chart() {
        let mut w = Watcher::new(std::env::temp_dir());
        let a = Alert {
            id: 7,
            symbol: "BINANCE:BTCUSDT".into(),
            tf: "1h".into(),
            condition: Condition::Plot {
                uid: 1,
                study: "SMA".into(),
                plot: 0,
                title: "SMA".into(),
                op: Op::Crossing,
                value: Some(0.0),
            },
            study_spec: Some(StudySpec {
                id: "sma".into(),
                inputs: serde_json::Value::Null,
            }),
            ..Alert::default()
        };
        let sent = std::cell::RefCell::new(Vec::new());
        w.sync(std::iter::once(&a), &|r| sent.borrow_mut().push(r));
        let session = match sent.borrow().first() {
            Some(Request::Open { chart, .. }) => *chart,
            _ => panic!("no session opened"),
        };
        assert!(matches!(w.probe(&a, 0), Probe::Nothing));
        let bars: Vec<Bar> = (0..40).map(|i| bar(i * 3_600_000, 100.0 + i as f64)).collect();
        assert!(
            w.apply(Event::Bars {
                chart: session,
                bars,
                complete: true
            })
            .is_none()
        );
        let Probe::Values(v, _, t) = w.probe(&a, 0) else {
            panic!("no value")
        };
        // SMA 9 of 131..139 (the default length) is 135.
        assert!((v - 135.0).abs() < 1e-9, "{v}");
        assert_eq!(t, 39 * 3_600_000);
        // A tick moves it.
        w.apply(Event::Tick {
            chart: session,
            bar: bar(39 * 3_600_000, 148.0),
        });
        let Probe::Values(v, _, _) = w.probe(&a, 0) else {
            panic!("no value")
        };
        assert!((v - 136.0).abs() < 1e-9, "{v}");
        // Dropping the alert closes the session.
        w.sync(std::iter::empty(), &|r| sent.borrow_mut().push(r));
        assert!(matches!(sent.borrow().last(), Some(Request::Close { .. })));
    }

    #[test]
    fn off_chart_scripts_retry_failures_and_reload_successful_edits() {
        let dir = std::env::temp_dir().join(format!(
            "opentern-alert-script-recovery-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("recovery.pine");
        let mut w = Watcher::new(dir.clone());
        let a = Alert {
            id: 17,
            symbol: "BINANCE:BTCUSDT".into(),
            tf: "1m".into(),
            condition: Condition::Plot {
                uid: 1,
                study: "Recovery".into(),
                plot: 0,
                title: "Value".into(),
                op: Op::Crossing,
                value: Some(0.0),
            },
            study_spec: Some(StudySpec {
                id: "pine:recovery.pine".into(),
                inputs: serde_json::Value::Null,
            }),
            ..Alert::default()
        };
        let symbol = Symbol::bare(&a.symbol);
        w.feeds.insert(
            feed_key(&a),
            Feed {
                session: 1,
                symbol,
                tf: Timeframe::parse(&a.tf).unwrap(),
                bars: vec![bar(0, 100.0), bar(60_000, 101.0)],
                version: 1,
                resets: 1,
            },
        );
        assert!(
            matches!(w.probe(&a, 0), Probe::Failed(_)),
            "a missing script must report its error"
        );
        let retry = w.runs[&a.id].retry;
        assert!(retry.is_some());
        assert!(w.runs[&a.id].inst.is_none());
        std::fs::write(&file, "//@version=5\nindicator(\"Recovery\")\nplot(close)\n").unwrap();
        assert!(
            matches!(w.probe(&a, 0), Probe::Failed(_)),
            "a frame must not rebuild during backoff"
        );
        assert_eq!(w.runs[&a.id].retry, retry);
        // Advance the retry deadline without sleeping or relying on wall-clock timing.
        w.runs.get_mut(&a.id).unwrap().retry = Some(Instant::now() - RECHECK);
        let Probe::Values(value, _, _) = w.probe(&a, 0) else {
            panic!("fixed script did not recover")
        };
        assert_eq!(value, 101.0);
        assert!(w.runs[&a.id].error.is_none());

        std::fs::write(
            &file,
            "//@version=5\nindicator(\"Recovery\")\nplot(close)\nruntime.error(\"broken at runtime\")\n",
        )
        .unwrap();
        w.runs.get_mut(&a.id).unwrap().checked = Instant::now() - RECHECK;
        assert!(
            matches!(w.probe(&a, 0), Probe::Failed(_)),
            "runtime errors must also be reported"
        );
        assert!(w.runs[&a.id].inst.is_some(), "the failure happened after compilation");
        assert!(w.runs[&a.id].retry.is_some());
        std::fs::write(&file, "//@version=5\nindicator(\"Recovery\")\nplot(close * 2)\n").unwrap();
        w.runs.get_mut(&a.id).unwrap().retry = Some(Instant::now() - RECHECK);
        let Probe::Values(value, _, _) = w.probe(&a, 0) else {
            panic!("runtime failure did not recover")
        };
        assert_eq!(value, 202.0);

        // A successful script reloads too; a different length makes this
        // deterministic even on filesystems with coarse modification times.
        std::fs::write(&file, "//@version=5\nindicator(\"Recovery\")\nplot(close * 30)\n").unwrap();
        w.runs.get_mut(&a.id).unwrap().checked = Instant::now() - RECHECK;
        let Probe::Values(value, _, _) = w.probe(&a, 0) else {
            panic!("successful script edit did not reload")
        };
        assert_eq!(value, 3030.0);
        std::fs::remove_file(file).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn reloading_script_messages_seeds_history_and_preserves_the_next_bar_close() {
        use opentern_engine::alerts::Freq;
        for (mode, freq, expected) in [
            ("intrabar", Freq::OncePerBar, "revised 2"),
            ("close", Freq::OncePerBarClose, "revised 1"),
        ] {
            let dir = std::env::temp_dir().join(format!(
                "opentern-alert-script-baseline-{mode}-{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(SystemTime::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            let mut store = opentern_core::Store::open(&dir).unwrap();
            let file = dir.join("messages.pine");
            std::fs::write(
                &file,
                "//@version=5\nindicator(\"Messages\")\nplot(close)\nalert(\"old \" + str.tostring(bar_index))\n",
            )
            .unwrap();
            let mut alerts = crate::alerts::Alerts::load(&store, dir.clone());
            alerts.save(
                &mut store,
                Alert {
                    symbol: "BINANCE:BTCUSDT".into(),
                    tf: "1m".into(),
                    freq,
                    notify: false,
                    condition: Condition::Script {
                        uid: 1,
                        study: "Messages".into(),
                        title: None,
                    },
                    study_spec: Some(StudySpec {
                        id: "pine:messages.pine".into(),
                        inputs: serde_json::Value::Null,
                    }),
                    ..Alert::default()
                },
            );
            let a = alerts.list[0].0.clone();
            alerts.watcher.feeds.insert(
                feed_key(&a),
                Feed {
                    session: 1,
                    symbol: Symbol::bare(&a.symbol),
                    tf: Timeframe::parse(&a.tf).unwrap(),
                    bars: vec![bar(0, 100.0), bar(60_000, 101.0)],
                    version: 1,
                    resets: 1,
                },
            );
            assert!(alerts.evaluate(&mut store, |a, w, now| w.probe(a, now)).is_empty());
            assert!(alerts.evaluate(&mut store, |a, w, now| w.probe(a, now)).is_empty());
            std::fs::write(
                &file,
                "//@version=5\nindicator(\"Messages\")\nplot(close)\nalert(\"revised \" + str.tostring(bar_index))\n",
            )
            .unwrap();
            alerts.watcher.runs.get_mut(&a.id).unwrap().checked = Instant::now() - RECHECK;
            assert!(
                alerts.evaluate(&mut store, |a, w, now| w.probe(a, now)).is_empty(),
                "{mode}: rebuilt history was replayed"
            );
            assert!(alerts.evaluate(&mut store, |a, w, now| w.probe(a, now)).is_empty());
            alerts.watcher.apply(Event::Tick {
                chart: 1,
                bar: bar(120_000, 102.0),
            });
            let fired = alerts.evaluate(&mut store, |a, w, now| w.probe(a, now));
            assert_eq!(fired.len(), 1, "{mode}: expected only the new eligible bar");
            assert_eq!(fired[0].1, expected, "{mode}: wrong bar was delivered");
            assert!(
                alerts.evaluate(&mut store, |a, w, now| w.probe(a, now)).is_empty(),
                "{mode}: eligible bar fired twice"
            );
            alerts.flush(&mut store);
            drop(alerts);
            drop(store);
            std::fs::remove_dir_all(dir).unwrap();
        }
    }
}

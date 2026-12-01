//! Other symbols' and timeframes' bars for Pine `request.security`. A
//! script that asks for a series it doesn't have gets `na` and lists it
//! (`PineStudy::wanted`); this fetches it into the shared `Feeds`
//! (`opentern_pine::Env::feeds`, one store for every chart) and reruns the
//! scripts. Feeds in use are refreshed once a minute, so realtime values
//! keep moving.

use crate::app::App;
use opentern_core::{Bar, Symbol, Timeframe};
use opentern_pine::PineStudy;
use opentern_series::study::{Factory, Inputs, Instance};
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::time::{Duration, Instant};

/// Fetch sequence numbers for feeds start here (the screener and the
/// Strategy Lab use lower ranges).
pub const SEQ_BASE: u64 = 1 << 42;
const REFRESH: Duration = Duration::from_secs(60);

pub struct FeedReq {
    pub symbol: String,
    pub tf: Timeframe,
    seq: u64,
    asked: Instant,
    /// When a script last asked for it (refreshes stop for unused feeds).
    used: Instant,
    pending: bool,
}

#[derive(Default)]
pub struct FeedState {
    pub reqs: HashMap<String, FeedReq>,
    next_seq: u64,
    /// Coalesce a batch of feed replies, including replies received while a
    /// rebuild is running. Only one worker runs at a time.
    pub(crate) dirty: bool,
    running: Option<Receiver<Rebuilt>>,
}

struct Rebuild {
    chart: u64,
    uid: u64,
    symbol: String,
    tf: Timeframe,
    bars: Arc<Vec<Bar>>,
    sessions: Arc<Vec<bool>>,
    inputs: Inputs,
    source: Factory,
    script: opentern_pine::Script,
}

struct Rebuilt {
    job: Rebuild,
    inst: Instance,
}

impl Rebuilt {
    fn apply(mut self, chart: &mut crate::chart::Chart) -> bool {
        let j = &self.job;
        // The last snapshot bar was still forming: it and any new bars
        // can be caught up incrementally. Older history must match exactly.
        let closed = j.bars.len().saturating_sub(1);
        if chart.id != j.chart
            || chart.symbol.id != j.symbol
            || chart.tf != j.tf
            || chart.bars.len() < j.bars.len()
            || chart.bars.get(..closed) != j.bars.get(..closed)
            || chart.bars.get(closed).map(|b| b.time) != j.bars.get(closed).map(|b| b.time)
        {
            return false;
        }
        let Some(index) = chart.studies.iter().position(|s| s.uid == j.uid) else {
            return false;
        };
        let s = &chart.studies[index];
        // Input edits, recompiles and replacements invalidate an old result,
        // even when the user switches away and back during the calculation.
        if s.inst.inputs != j.inputs
            || !std::ptr::eq(s.inst.meta, self.inst.meta)
            || !s.inst.factory().is_some_and(|f| Arc::ptr_eq(&f, &j.source))
        {
            return false;
        }
        self.inst.update(&chart.bars, chart.sessions(), chart.tf);
        chart.studies[index].inst = self.inst;
        // Strategy reports/marks also depend on study state, not just prices.
        chart.touch();
        true
    }
}

/// How many bars of `tf` cover the chart's history, with some warm-up.
fn bars_needed(chart: &[Bar], tf: Timeframe) -> usize {
    let span = match (chart.first(), chart.last()) {
        (Some(a), Some(b)) => (b.time - a.time).max(0),
        _ => 0,
    };
    let ms = tf.millis().unwrap_or(30 * 86_400_000).max(1);
    ((span / ms) as usize + 300).clamp(300, 20_000)
}

impl App {
    #[cfg(test)]
    pub(crate) fn feed_runs_pending(&self) -> bool {
        self.feeds_state.running.is_some()
    }

    /// The symbol a script's string means: a full id, or a bare ticker
    /// resolved against the watchlists (as formulas are).
    fn feed_symbol(&self, text: &str) -> Symbol {
        let mut known: Vec<Symbol> = opentern_core::starter_watchlist();
        for w in &self.watchlists {
            known.extend(w.symbols());
        }
        known.push(self.chart.symbol.clone());
        let id = opentern_data::expr::resolve(text.trim(), &known);
        known.into_iter().find(|s| s.id == id).unwrap_or_else(|| {
            let mut s = Symbol::bare(&id);
            s.timezone = opentern_data::expr::guess_tz(&id);
            s
        })
    }

    /// Asks for what this chart's scripts want; refreshes feeds in use.
    pub(crate) fn request_feeds(&mut self) {
        let mut wanted: Vec<(String, Timeframe)> = Vec::new();
        for s in &self.chart.studies {
            if let Some(p) = s.inst.latest_state().and_then(|a| a.downcast_ref::<PineStudy>()) {
                wanted.extend(p.wanted().iter().cloned());
            }
        }
        // Feeds already loaded aren't "wanted" any more; keep them fresh
        // while a script on this chart uses them.
        let now = Instant::now();
        if self.scripts.iter().any(|r| r.pine.is_some()) {
            for r in self.feeds_state.reqs.values_mut() {
                r.used = now;
            }
        }
        let count_for = |tf| bars_needed(&self.chart.bars, tf);
        let mut sends = Vec::new();
        for (sym, tf) in wanted {
            let key = opentern_pine::feed_key(&sym, tf);
            if self.feeds_state.reqs.contains_key(&key) {
                continue;
            }
            let st = &mut self.feeds_state;
            st.next_seq += 1;
            let seq = SEQ_BASE + st.next_seq;
            st.reqs.insert(
                key,
                FeedReq {
                    symbol: sym.clone(),
                    tf,
                    seq,
                    asked: now,
                    used: now,
                    pending: true,
                },
            );
            sends.push((seq, sym, tf, count_for(tf)));
        }
        // Refresh feeds that are in use and a minute old.
        for r in self.feeds_state.reqs.values_mut() {
            if !r.pending && now - r.asked > REFRESH && now - r.used < REFRESH * 2 {
                r.asked = now;
                r.pending = true;
                sends.push((r.seq, r.symbol.clone(), r.tf, count_for(r.tf)));
            }
        }
        for (seq, sym, tf, count) in sends {
            let symbol = self.feed_symbol(&sym);
            self.hub.send(opentern_data::Request::Fetch { seq, symbol, tf, count });
        }
    }

    /// A feed arrived: store it and schedule one background rebuild for the
    /// whole batch. Never replay indicator history in the UI event loop.
    pub(crate) fn feed_fetched(&mut self, seq: u64, result: Result<Vec<Bar>, String>) {
        let Some((key, req)) = self.feeds_state.reqs.iter_mut().find(|(_, r)| r.seq == seq) else {
            return;
        };
        req.pending = false;
        let bars = match result {
            Ok(b) => b,
            Err(e) => {
                crate::diag::crumb(format!("couldn't load {key} for a script: {e}"));
                Vec::new()
            }
        };
        let key = key.clone();
        let changed = {
            let mut m = self.feeds.write().unwrap_or_else(|e| e.into_inner());
            let same = m.get(&key).is_some_and(|old| **old == bars);
            if !same {
                m.insert(key, Arc::new(bars));
            }
            !same
        };
        if changed {
            self.feeds_state.dirty = true;
        }
    }

    pub(crate) fn poll_feed_runs(&mut self) {
        // Bound the catch-up work per frame even with many indicator panes.
        for _ in 0..2 {
            let result = self.feeds_state.running.as_ref().map(|r| r.try_recv());
            match result {
                Some(Ok(result)) => {
                    let id = result.job.chart;
                    // Slots can be activated or reordered during a rebuild.
                    let mut result = Some(result);
                    self.each_chart(|a| {
                        if a.chart.id == id
                            && let Some(r) = result.take()
                            && !r.apply(&mut a.chart)
                        {
                            // Rebuild the new configuration against the
                            // latest feeds rather than waiting a minute.
                            a.feeds_state.dirty = true;
                        }
                    });
                }
                Some(Err(TryRecvError::Disconnected)) => self.feeds_state.running = None,
                _ => break,
            }
        }
        if self.feeds_state.running.is_none() && self.feeds_state.dirty {
            self.start_feed_runs();
        }
        if self.feeds_state.running.is_some() {
            self.egui_ctx.request_repaint_after(Duration::from_millis(100));
        }
    }

    fn start_feed_runs(&mut self) {
        self.feeds_state.dirty = false;
        let mut jobs = Vec::new();
        self.each_chart(|a| {
            if a.chart.bars.is_empty() {
                return;
            }
            let bars = a.chart.bars_arc();
            let sessions = Arc::new(a.chart.sessions().to_vec());
            for run in &a.scripts {
                if let (Some(script), Some(study)) = (
                    run.pine.as_ref(),
                    run.uid.and_then(|u| a.chart.studies.iter().find(|s| s.uid == u)),
                ) && let Some(source) = study.inst.factory()
                {
                    jobs.push(Rebuild {
                        chart: a.chart.id,
                        uid: study.uid,
                        symbol: a.chart.symbol.id.clone(),
                        tf: a.chart.tf,
                        bars: bars.clone(),
                        sessions: sessions.clone(),
                        inputs: study.inst.inputs.clone(),
                        source,
                        script: script.clone(),
                    });
                }
            }
        });
        if jobs.is_empty() {
            return;
        }
        let feeds = Arc::new(std::sync::RwLock::new(
            self.feeds.read().unwrap_or_else(|e| e.into_inner()).clone(),
        ));
        let (tx, rx) = mpsc::sync_channel(1);
        let ctx = self.egui_ctx.clone();
        match std::thread::Builder::new()
            .name("pine-feed-refresh".into())
            .stack_size(32 << 20)
            .spawn(move || {
                for job in jobs {
                    let started = Instant::now();
                    let script = job.script.with_feeds(feeds.clone());
                    let mut inst = Instance::with_factory(script.meta(), &job.inputs, script.factory());
                    inst.recompute(&job.bars, &job.sessions, job.tf);
                    if started.elapsed() >= Duration::from_secs(2) {
                        crate::diag::note(
                            "BACKGROUND REBUILD",
                            &format!(
                                "Pine feed refresh took {} ms for {} bars.",
                                started.elapsed().as_millis(),
                                job.bars.len()
                            ),
                        );
                    }
                    if tx.send(Rebuilt { job, inst }).is_err() {
                        break;
                    }
                    ctx.request_repaint();
                }
            }) {
            Ok(_) => self.feeds_state.running = Some(rx),
            Err(e) => {
                self.feeds_state.dirty = true;
                crate::diag::crumb(format!("couldn't start Pine feed refresh: {e}"));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chart::{Chart, StudyLook};
    use opentern_data::Event;

    fn bar(i: i64, price: f64) -> Bar {
        Bar {
            time: i * 60_000,
            open: price - 0.25,
            high: price,
            low: price - 0.25,
            close: price,
            volume: 1.0,
        }
    }

    fn fixture() -> (Chart, opentern_pine::Script, Rebuild) {
        let script = opentern_pine::compile(
            "//@version=6\nindicator(\"Refresh\")\nn = input.int(2)\nplot(ta.sma(close,n))\nalertcondition(close > open, \"Up\", \"Up\")",
            "refresh.pine", Default::default(),
        ).unwrap();
        let inputs = script.meta().default_inputs();
        let mut c = Chart::new(123, Symbol::bare("DEMO:TEST"), Timeframe::parse("1m").unwrap());
        c.apply(Event::Bars {
            chart: c.id,
            bars: (0..10).map(|i| bar(i, 100.0 + i as f64)).collect(),
            complete: true,
        });
        let inst = Instance::with_factory(script.meta(), &inputs, script.factory());
        let uid = c.add_instance(inst, StudyLook::defaults(script.meta()), None, true);
        let job = Rebuild {
            chart: c.id,
            uid,
            symbol: c.symbol.id.clone(),
            tf: c.tf,
            bars: c.bars_arc(),
            sessions: Arc::new(c.sessions().to_vec()),
            inputs,
            source: c.studies[0].inst.factory().unwrap(),
            script: script.clone(),
        };
        (c, script, job)
    }

    fn finish(job: Rebuild) -> Rebuilt {
        let mut inst = Instance::with_factory(job.script.meta(), &job.inputs, job.script.factory());
        inst.recompute(&job.bars, &job.sessions, job.tf);
        Rebuilt { job, inst }
    }

    #[test]
    fn rebuilt_feed_catches_up_live_bars_and_matches_the_full_result() {
        let (mut c, script, job) = fixture();
        let ready = finish(job);
        c.apply(Event::Tick {
            chart: c.id,
            bar: bar(9, 120.0),
        });
        c.apply(Event::Tick {
            chart: c.id,
            bar: bar(10, 122.0),
        });
        let version = c.changed;
        assert!(ready.apply(&mut c));
        assert_ne!(c.changed, version, "strategy reports must refresh after a rebuild");
        let mut reference = Instance::with_factory(script.meta(), &script.meta().default_inputs(), script.factory());
        reference.recompute(&c.bars, c.sessions(), c.tf);
        for (a, b) in c.studies[0].inst.out.plots[0].iter().zip(&reference.out.plots[0]) {
            assert!(a == b || (a.is_nan() && b.is_nan()));
        }
        let actual = c.studies[0]
            .inst
            .latest_state()
            .unwrap()
            .downcast_ref::<PineStudy>()
            .unwrap();
        let expected = reference.latest_state().unwrap().downcast_ref::<PineStudy>().unwrap();
        assert!(!expected.alerts().is_empty());
        assert_eq!(actual.alerts(), expected.alerts());
    }

    #[test]
    fn outdated_feed_jobs_never_overwrite_edits_or_new_history() {
        for change in 0..7 {
            let (mut c, script, job) = fixture();
            let ready = finish(job);
            match change {
                0 => c.reset_series(Symbol::bare("DEMO:OTHER"), c.tf),
                1 => c.reset_series(c.symbol.clone(), Timeframe::parse("3m").unwrap()),
                2 => {
                    let mut inputs = c.studies[0].inst.inputs.clone();
                    inputs
                        .values
                        .insert(script.meta().inputs[0].id.into(), opentern_series::study::Value::Int(3));
                    c.set_inputs(ready.job.uid, &inputs);
                }
                3 => c.replace_instance(
                    ready.job.uid,
                    Instance::with_factory(script.meta(), &ready.job.inputs, script.factory()),
                ),
                4 => c.bars[0].close += 10.0,
                5 => {
                    c.remove_study(ready.job.uid);
                }
                _ => c.id += 1,
            }
            let source = c.studies.first().and_then(|s| s.inst.factory());
            assert!(!ready.apply(&mut c));
            if let Some(source) = source {
                assert!(
                    Arc::ptr_eq(&source, &c.studies[0].inst.factory().unwrap()),
                    "stale result applied after change {change}"
                );
            } else {
                assert!(c.studies.is_empty());
            }
        }
    }

    #[test]
    fn feed_replies_are_coalesced_and_rebuild_on_a_worker() {
        let mut d = crate::drive::Driver::new("feed-worker");
        let dir = d.app.scripts_dir();
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("refresh.pine"),
            "//@version=6\nindicator(\"Refresh\")\nplot(close)\n",
        )
        .unwrap();
        d.app.add_script("refresh.pine");
        let original = d.app.chart.studies.last().unwrap().inst.factory().unwrap();
        let tf = Timeframe::parse("1m").unwrap();
        let key = opentern_pine::feed_key("DEMO:OTHER", tf);
        d.app.feeds_state.reqs.insert(
            key.clone(),
            FeedReq {
                symbol: "DEMO:OTHER".into(),
                tf,
                seq: SEQ_BASE,
                asked: Instant::now(),
                used: Instant::now(),
                pending: true,
            },
        );
        for price in [100.0, 101.0, 102.0] {
            d.app.feed_fetched(SEQ_BASE, Ok(vec![bar(0, price)]));
        }
        assert!(
            d.app.feeds_state.running.is_none(),
            "receiving data must not run history inline"
        );
        assert!(Arc::ptr_eq(
            &original,
            &d.app.chart.studies.last().unwrap().inst.factory().unwrap()
        ));
        d.app.poll_feed_runs();
        assert!(d.app.feeds_state.running.is_some());
        assert!(!d.app.feeds_state.dirty);
        // A further reply while busy is retained for one follow-up rebuild.
        d.app.feed_fetched(SEQ_BASE, Ok(vec![bar(0, 103.0)]));
        assert!(d.app.feeds_state.dirty);
        let deadline = Instant::now() + Duration::from_secs(15);
        while d.app.feeds_state.running.is_some() || d.app.feeds_state.dirty {
            assert!(Instant::now() < deadline);
            d.app.poll_feed_runs();
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(!Arc::ptr_eq(
            &original,
            &d.app.chart.studies.last().unwrap().inst.factory().unwrap()
        ));
        assert_eq!(d.app.feeds.read().unwrap()[&key][0].close, 103.0);
        d.app.feed_fetched(SEQ_BASE, Ok(vec![bar(0, 103.0)]));
        assert!(!d.app.feeds_state.dirty, "unchanged feed should not schedule work");
    }
}

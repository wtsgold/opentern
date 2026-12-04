//! The right-side, closed-candle multi-timeframe signal scanner.
mod engine;

use crate::app::App;
use crate::i18n::{nt, tr, trf, trm};
use crate::theme::Theme;
use crate::widgets as w;
use engine::{Event, Profile, Session};
use opentern_core::Timeframe;
use opentern_series::study::Inputs;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, atomic::Ordering};
use std::time::{Duration, Instant};

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Setup {
    pub exchange: String,
    pub quote: String,
    pub file: String,
    pub signal: String,
    pub timeframes: Vec<String>,
    pub history: usize,
    pub chart_inputs: bool,
    pub refresh_seconds: u64,
}

impl Default for Setup {
    fn default() -> Self {
        Self {
            exchange: String::new(),
            quote: String::new(),
            file: String::new(),
            signal: String::new(),
            timeframes: vec!["5m".into(), "15m".into()],
            history: 5000,
            chart_inputs: true,
            refresh_seconds: 0,
        }
    }
}

#[derive(Default)]
pub struct Scanner {
    pub setup: Setup,
    loaded: bool,
    files: Vec<String>,
    files_checked: Option<Instant>,
    folder: Option<std::path::PathBuf>,
    profile: Option<Arc<Profile>>,
    preparing: Option<crossbeam_channel::Receiver<Result<Profile, String>>>,
    session: Option<Session>,
    matches: Vec<engine::Match>,
    failures: Vec<(String, String)>,
    warnings: Vec<String>,
    total: usize,
    done: usize,
    last_checked: Option<i64>,
    status: String,
    finished: bool,
    stopped: bool,
    next: Option<Instant>,
    error: Option<String>,
    start_after_prepare: Option<bool>,
    /// Immutable parameters belonging to the displayed scan, used for review.
    result_inputs: Inputs,
    result_file: String,
    result_signal: String,
}

impl Scanner {
    fn busy(&self) -> bool {
        self.session.is_some()
    }

    fn stop(&mut self) {
        if let Some(s) = &self.session {
            s.cancel.store(true, Ordering::Relaxed);
        }
        self.stopped = true;
        self.next = None;
        self.status = nt!("Stopping scan…").into();
    }

    fn poll(&mut self) {
        if let Some(rx) = &self.preparing {
            match rx.try_recv() {
                Ok(Ok(profile)) => {
                    let titles = profile.script.alert_conditions();
                    if self.setup.signal.is_empty() {
                        self.setup.signal = titles.first().cloned().unwrap_or_default();
                    } else if !titles.contains(&self.setup.signal) {
                        self.setup.signal.clear();
                    }
                    self.profile = Some(Arc::new(profile));
                    self.preparing = None;
                    self.error = None;
                }
                Ok(Err(e)) => {
                    self.error = Some(e);
                    self.preparing = None;
                }
                Err(crossbeam_channel::TryRecvError::Disconnected) => {
                    self.error = Some(nt!("Couldn't prepare the indicator.").into());
                    self.preparing = None;
                }
                _ => {}
            }
        }
        // Bound list processing too, so a fast scan does not monopolize UI.
        for _ in 0..64 {
            let event = self.session.as_ref().map(|s| s.rx.try_recv());
            match event {
                Some(Ok(Event::Catalogue { total, warnings })) => {
                    self.total = total;
                    self.warnings = warnings;
                    self.status.clear();
                }
                Some(Ok(Event::Pair {
                    symbol,
                    checked_at,
                    result,
                })) => {
                    if self.stopped {
                        continue;
                    }
                    self.done += 1;
                    self.last_checked = Some(checked_at);
                    match result {
                        Ok(Some(found)) => self.matches.push(found),
                        Ok(None) => {}
                        Err(e) => self.failures.push((symbol, e)),
                    }
                }
                Some(Ok(Event::Failed(e))) => self.error = Some(e),
                Some(Ok(Event::Done)) | Some(Err(crossbeam_channel::TryRecvError::Disconnected)) => {
                    self.session = None;
                    self.finished = true;
                    self.status = if self.stopped {
                        nt!("Scan stopped.").into()
                    } else {
                        String::new()
                    };
                    self.matches.sort_by(|a, b| a.symbol.id.cmp(&b.symbol.id));
                    self.next = if !self.stopped && self.error.is_none() && self.setup.refresh_seconds > 0 {
                        Some(Instant::now() + Duration::from_secs(self.setup.refresh_seconds))
                    } else {
                        None
                    };
                    break;
                }
                _ => break,
            }
        }
    }
}

impl App {
    fn load_market_scan(&mut self) {
        if self.market_scan.loaded {
            return;
        }
        self.market_scan.setup = self
            .store
            .value("market_scan")
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        if self.market_scan.setup.file.is_empty() {
            self.market_scan.setup.file = self
                .scripts
                .iter()
                .find(|r| r.pine.is_some())
                .map(|r| r.file.clone())
                .unwrap_or_default();
        }
        self.market_scan.loaded = true;
    }

    fn prepare_market_scan(&mut self) {
        if self.market_scan.preparing.is_some() || self.market_scan.setup.file.is_empty() {
            return;
        }
        let folder = self.scripts_dir();
        let file = self.market_scan.setup.file.clone();
        let symbol = self.chart.symbol.clone();
        let ctx = self.egui_ctx.clone();
        let (tx, rx) = crossbeam_channel::bounded(1);
        self.market_scan.profile = None;
        self.market_scan.error = None;
        match std::thread::Builder::new()
            .name("scan-indicator".into())
            .stack_size(32 << 20)
            .spawn(move || {
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    engine::prepare(&folder, &file, &symbol)
                }))
                .unwrap_or_else(|_| Err(nt!("Couldn't prepare the indicator.").into()));
                let _ = tx.send(result);
                ctx.request_repaint();
            }) {
            Ok(_) => self.market_scan.preparing = Some(rx),
            Err(e) => self.market_scan.error = Some(e.to_string()),
        }
    }

    fn market_scan_inputs(&self) -> Option<Inputs> {
        let sc = &self.market_scan;
        let profile = sc.profile.as_ref()?;
        if sc.setup.chart_inputs {
            return self
                .scripts
                .iter()
                .find(|r| r.file == sc.setup.file)
                .and_then(|r| r.uid)
                .and_then(|uid| self.chart.studies.iter().find(|s| s.uid == uid))
                .map(|s| s.inst.inputs.clone());
        }
        Some(profile.script.meta().default_inputs())
    }

    pub(crate) fn start_market_scan(&mut self) {
        self.run_market_scan(false);
    }

    fn run_market_scan(&mut self, automatic: bool) {
        if self.market_scan.busy() {
            return;
        }
        let Some(profile) = self.market_scan.profile.clone() else {
            return;
        };
        if !profile.current(&self.scripts_dir()) {
            if automatic {
                self.market_scan.next = None;
                self.market_scan.error =
                    Some(nt!("The indicator changed. Restart the scan to use the new version.").into());
                return;
            }
            self.market_scan.start_after_prepare = Some(automatic);
            self.prepare_market_scan();
            return;
        }
        let inputs = if automatic {
            Some(self.market_scan.result_inputs.clone())
        } else {
            self.market_scan_inputs()
        };
        let Some(inputs) = inputs else {
            self.market_scan.error = Some(
                nt!("Add this indicator to the current chart to use its inputs, or choose default inputs.").into(),
            );
            return;
        };
        let timeframes: Vec<_> = self
            .market_scan
            .setup
            .timeframes
            .iter()
            .filter_map(|s| Timeframe::parse(s))
            .collect();
        if timeframes.is_empty() {
            self.market_scan.error = Some(nt!("Select at least one timeframe.").into());
            return;
        }
        let config = self.market_scan.setup.clone();
        if profile.file != config.file || !profile.script.alert_conditions().contains(&config.signal) {
            self.market_scan.error = Some(nt!("Select a signal from this indicator.").into());
            return;
        }
        let ctx = self.egui_ctx.clone();
        let job = engine::Job {
            profile,
            inputs: inputs.clone(),
            exchange: config.exchange,
            quote: config.quote,
            signal: config.signal.clone(),
            timeframes,
            history: config.history.clamp(100, 10000),
            cache: self.store.dir().join("cache"),
            demo: self.demo,
        };
        match engine::spawn(job, Arc::new(move || ctx.request_repaint())) {
            Ok(session) => {
                let sc = &mut self.market_scan;
                sc.session = Some(session);
                sc.matches.clear();
                sc.failures.clear();
                sc.warnings.clear();
                sc.total = 0;
                sc.done = 0;
                sc.last_checked = None;
                sc.finished = false;
                sc.stopped = false;
                sc.error = None;
                sc.next = None;
                sc.status = nt!("Loading market list…").into();
                sc.result_inputs = inputs;
                sc.result_file = config.file;
                sc.result_signal = config.signal;
                if let Ok(json) = serde_json::to_string(&sc.setup) {
                    let _ = self.store.set_value("market_scan", &json);
                }
            }
            Err(e) => self.market_scan.error = Some(e),
        }
    }

    pub(crate) fn poll_market_scan(&mut self) {
        self.market_scan.poll();
        if self.market_scan.preparing.is_none()
            && let Some(automatic) = self.market_scan.start_after_prepare.take()
            && self.market_scan.error.is_none()
        {
            self.run_market_scan(automatic);
        }
        if self.market_scan.next.is_some_and(|due| due <= Instant::now()) {
            self.market_scan.next = None;
            self.run_market_scan(true);
        }
        if self.market_scan.busy() || self.market_scan.preparing.is_some() {
            self.egui_ctx.request_repaint_after(Duration::from_millis(200));
        } else if let Some(next) = self.market_scan.next {
            self.egui_ctx
                .request_repaint_after(next.saturating_duration_since(Instant::now()));
        }
    }

    pub(crate) fn market_scan_widget(&mut self, ui: &mut egui::Ui, t: &Theme) {
        self.load_market_scan();
        let folder = self.scripts_dir();
        if self.market_scan.folder.as_ref() != Some(&folder) {
            if self.market_scan.busy() {
                self.market_scan.stop();
            }
            self.market_scan.folder = Some(folder);
            self.market_scan.profile = None;
            self.market_scan.preparing = None;
            self.market_scan.start_after_prepare = None;
            self.market_scan.files_checked = None;
        }
        if self
            .market_scan
            .files_checked
            .is_none_or(|s| s.elapsed() > Duration::from_secs(2))
        {
            self.market_scan.files = self
                .script_files()
                .into_iter()
                .filter(|f| f.ends_with(".pine"))
                .collect();
            self.market_scan.files_checked = Some(Instant::now());
            if self.market_scan.busy()
                && self
                    .market_scan
                    .profile
                    .as_ref()
                    .is_some_and(|p| !p.current(&self.scripts_dir()))
            {
                self.market_scan.stop();
                self.market_scan.error =
                    Some(nt!("The indicator changed. Restart the scan to use the new version.").into());
            }
        }
        if self.market_scan.setup.file.is_empty() {
            self.market_scan.setup.file = self.market_scan.files.first().cloned().unwrap_or_default();
        }
        if self.market_scan.profile.is_none()
            && self.market_scan.preparing.is_none()
            && self.market_scan.error.is_none()
        {
            self.prepare_market_scan();
        }
        let before = serde_json::to_string(&self.market_scan.setup).ok();
        let mut sc = std::mem::take(&mut self.market_scan);
        let busy = sc.busy();
        let mut prepare = false;
        let mut start = false;
        let mut open = None;
        let tz = self.message_timezone();
        let stamp = |ms| {
            jiff::Timestamp::from_millisecond(ms)
                .map(|x| x.to_zoned(tz.clone()).strftime("%m-%d %H:%M:%S").to_string())
                .unwrap_or_default()
        };
        egui::ScrollArea::vertical().id_salt("market-scan-panel").show(ui, |ui| {
            ui.set_width(ui.available_width());
            if self.demo { ui.colored_label(t.text2, tr("Demo data")); }
            egui::CollapsingHeader::new(tr("Scan settings")).id_salt("scan-settings").default_open(true).show(ui,|ui| {
            ui.add_enabled_ui(!busy, |ui| {
                ui.label(tr("Exchange"));
                w::combo("scan-exchange").width(ui.available_width()).truncate()
                    .selected_text(engine::EXCHANGES.iter().find(|(id,_)| *id == sc.setup.exchange).map_or(tr("All exchanges"),|(_,name)| *name))
                    .show_ui(ui, |ui| {
                        w::option_value(ui, &mut sc.setup.exchange, String::new(), tr("All exchanges"));
                        for &(id,name) in engine::EXCHANGES { w::option_value(ui,&mut sc.setup.exchange,id.into(),name); }
                    });
                ui.horizontal_wrapped(|ui| {
                    ui.label(tr("Quote currency"));
                    w::combo("scan-quote").width(100.0).selected_text(if sc.setup.quote.is_empty() { tr("All") } else { &sc.setup.quote })
                        .show_ui(ui,|ui| { for q in ["","USDT","USDC","USD","BTC","ETH","EUR"] {
                            w::option_value(ui,&mut sc.setup.quote,q.into(),if q.is_empty() { tr("All") } else { q });
                        }});
                    ui.label(tr("Spot"));
                });
                ui.label(tr("Indicator"));
                ui.add_enabled_ui(sc.preparing.is_none(), |ui| {
                    w::combo("scan-indicator").width(ui.available_width()).truncate()
                        .selected_text(if sc.setup.file.is_empty() { tr("Select indicator") } else { &sc.setup.file })
                        .show_ui(ui,|ui| { for file in &sc.files {
                            if w::option(ui,sc.setup.file == *file,file).clicked() { sc.setup.file = file.clone(); prepare = true; }
                        }});
                    if w::secondary(ui,tr("Reload")).on_hover_text(tr("Reload the indicator after editing its file.")).clicked() { prepare = true; }
                });
                if sc.preparing.is_some() { ui.label(tr("Preparing indicator…")); }
                if let Some(p) = &sc.profile {
                    ui.label(tr("Signal"));
                    w::combo("scan-signal").width(ui.available_width()).truncate().selected_text(&sc.setup.signal)
                        .show_ui(ui,|ui| { for name in p.script.alert_conditions() { w::option_value(ui,&mut sc.setup.signal,name.clone(),name); }});
                }
                w::checkbox(ui,&mut sc.setup.chart_inputs,tr("Use current chart inputs"))
                    .on_hover_text(tr("Uses the selected indicator's inputs from the active chart. Otherwise uses its default inputs."));
                ui.label(tr("Timeframes"));
                ui.horizontal_wrapped(|ui| { for tf in Timeframe::STANDARD {
                    let name = tf.label();
                    let mut on = sc.setup.timeframes.contains(&name);
                    if w::checkbox(ui,&mut on,&name).changed() {
                        if on { sc.setup.timeframes.push(name); } else { sc.setup.timeframes.retain(|s| *s != name); }
                        sc.setup.timeframes.sort_by_key(|s| Timeframe::parse(s).and_then(|t| t.millis()).unwrap_or(i64::MAX));
                    }
                }});
                ui.label(egui::RichText::new(tr("Every selected timeframe must match on its latest closed candle.")).size(11.5).color(t.text2));
                ui.horizontal(|ui| {
                    ui.label(tr("History bars"));
                    w::combo("scan-history").width(90.0).selected_text(sc.setup.history.to_string()).show_ui(ui,|ui| {
                        for n in [500,1000,2000,3000,5000,10000] { w::option_value(ui,&mut sc.setup.history,n,n.to_string()); }
                    }).response.on_hover_text(tr("Match the chart's history length for consistent stateful indicator results. More history takes longer."));
                });
                ui.horizontal(|ui| {
                    ui.label(tr("Auto refresh"));
                    let options = [(0,tr("Off")),(60,tr("1 minute")),(300,tr("5 minutes")),(900,tr("15 minutes"))];
                    w::combo("scan-refresh").width(120.0).selected_text(options.iter().find(|(n,_)| *n == sc.setup.refresh_seconds).map_or(tr("Off"),|(_,label)| *label))
                        .show_ui(ui,|ui| { for (n,label) in options { w::option_value(ui,&mut sc.setup.refresh_seconds,n,label); }});
                });
            });
            });
            if serde_json::to_string(&sc.setup).ok() != before {
                sc.matches.clear(); sc.failures.clear(); sc.warnings.clear(); sc.total=0; sc.done=0; sc.finished=false; sc.next=None;
                sc.status = nt!("Settings changed. Run the scan again.").into();
            }
            ui.add_space(6.0);
            if busy {
                if w::button(ui,w::Kind::Secondary,!sc.stopped,None,tr("Stop scan")).clicked() { sc.stop(); }
            } else if w::button(ui,w::Kind::Primary,sc.profile.is_some() && !sc.setup.timeframes.is_empty(),Some(crate::icons::ph::FUNNEL),tr("Scan market")).clicked() { start = true; }
            if let Some(error) = &sc.error { ui.colored_label(t.neg,trm(error)); }
            if !sc.status.is_empty() { ui.label(trm(&sc.status)); }
            if busy { for (service,seconds) in opentern_data::rate_limit::waiting(){ui.colored_label(t.warn,trf!("{service} rate limit: retrying in {seconds}s…"));} }
            if sc.total > 0 || sc.finished {
                ui.label(trf!("Scanned {done}/{total} · {matches} matches", done=sc.done,total=sc.total,matches=sc.matches.len()));
            }
            if let Some(checked) = sc.last_checked {
                ui.label(egui::RichText::new(trf!("Last checked: {time}",time=stamp(checked))).size(11.5).color(t.text2))
                    .on_hover_text(tr("Results are snapshots at each pair's check time. Rescan to refresh them."));
            }
            if !sc.warnings.is_empty() {
                egui::CollapsingHeader::new(tr("Incomplete market coverage")).id_salt("scan-warnings").show(ui,|ui| { for error in &sc.warnings { ui.colored_label(t.neg,trm(error)); } });
            }
            if !sc.failures.is_empty() {
                egui::CollapsingHeader::new(trf!("Failed pairs: {n}",n=sc.failures.len())).id_salt("scan-failures").show(ui,|ui| {
                    egui::ScrollArea::vertical().id_salt("scan-errors-scroll").max_height(220.0).show_rows(ui,55.0,sc.failures.len(),|ui,rows| {
                        for row in rows { let (symbol,error) = &sc.failures[row]; ui.label(symbol); ui.label(egui::RichText::new(trm(error).chars().take(100).collect::<String>()).size(11.5).color(t.text2)).on_hover_text(error); }
                    });
                });
            }
            ui.separator();
            for found in &sc.matches {
                let width = ui.available_width();
                let rows = ((found.hits.len() as f32 * 72.0) / (width-20.0).max(1.0)).ceil().max(1.0);
                let signal_rows = ((sc.result_signal.chars().count() as f32*12.0)/(width-20.0).max(1.0)).ceil().max(1.0);
                let (_,rect) = ui.allocate_space(egui::vec2(width,110.0 + rows*34.0 + (signal_rows-1.0)*16.0));
                if !ui.is_rect_visible(rect) { continue; }
                let mut card = ui.new_child(egui::UiBuilder::new().max_rect(rect));
                card.set_clip_rect(rect.intersect(ui.clip_rect()));
                egui::Frame::new().fill(t.elevated).corner_radius(7).inner_margin(10).show(&mut card,|ui| {
                    if w::secondary(ui,&found.symbol.id).clicked() { open = found.hits.first().map(|h| (found.symbol.clone(),h.tf)); }
                    ui.label(egui::RichText::new(&sc.result_signal).size(12.0).color(t.pos));
                    ui.horizontal_wrapped(|ui| { for hit in &found.hits {
                        if w::secondary(ui,&format!("{} ✓",hit.tf.label())).on_hover_text(format!("{} → {}\n{}\n{}",stamp(hit.bar_time),stamp(hit.close_time),crate::format::price(hit.price,found.symbol.precision()),trf!("History bars: {n}",n=hit.bars))).clicked() {
                            open = Some((found.symbol.clone(),hit.tf));
                        }
                    }});
                    ui.label(egui::RichText::new(stamp(found.checked_at)).size(11.0).color(t.text2));
                });
                ui.add_space(6.0);
            }
            if sc.finished && sc.matches.is_empty() && sc.error.is_none() {
                ui.label(tr("No matching pairs"));
            }
        });
        let after = serde_json::to_string(&sc.setup).ok();
        if after != before {
            sc.next = None;
            if let Some(json) = after {
                let _ = self.store.set_value("market_scan", &json);
            }
        }
        let review = (sc.result_file.clone(), sc.result_inputs.clone());
        self.market_scan = sc;
        if prepare {
            self.prepare_market_scan();
        }
        if start {
            self.start_market_scan();
        }
        if let Some((symbol, tf)) = open {
            self.open_symbol_synced(symbol);
            self.set_interval_synced(tf);
            if !self.scripts.iter().any(|r| r.file == review.0) {
                self.add_script(&review.0);
            }
            if let Some(uid) = self.scripts.iter().find(|r| r.file == review.0).and_then(|r| r.uid) {
                self.chart.set_inputs(uid, &review.1);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scanner_sits_under_agent_and_runs_without_changing_chart_or_alerts() {
        let widgets = crate::shell::Widget::ALL;
        let agent = widgets.iter().position(|w| *w == crate::shell::Widget::Claude).unwrap();
        assert_eq!(widgets[agent + 1], crate::shell::Widget::MarketScan);
        let mut d = crate::drive::Driver::new("market-scan-ui");
        let folder = d.app.scripts_dir();
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("signal.pine"),"//@version=6\nindicator(\"Scan fixture\")\nlevel=input.float(0.0)\nplot(close)\nalertcondition(close>level and barstate.isconfirmed,\"Entry\",\"Entry\")").unwrap();
        d.app.add_script("signal.pine");
        d.app.layout.widget = Some(crate::shell::Widget::MarketScan);
        d.wait(|a| a.market_scan.profile.is_some());
        assert_eq!(d.app.market_scan.setup.signal, "Entry");
        d.app.market_scan.setup.exchange = "GATE".into();
        d.app.market_scan.setup.timeframes = vec!["5m".into(), "15m".into(), "30m".into()];
        d.app.market_scan.setup.history = 500;
        let uid = d
            .app
            .scripts
            .iter()
            .find(|r| r.file == "signal.pine")
            .unwrap()
            .uid
            .unwrap();
        let meta = d.app.market_scan.profile.as_ref().unwrap().script.meta();
        let mut inputs = meta.default_inputs();
        inputs.set(meta.inputs[0].id, opentern_series::study::Value::Float(1e12));
        d.app.chart.set_inputs(uid, &inputs);
        let original_symbol = d.app.chart.symbol.id.clone();
        let original_tf = d.app.chart.tf;
        let alerts = d.app.alerts.list.len();
        d.app.start_market_scan();
        d.wait(|a| a.market_scan.finished);
        assert!(
            d.app.market_scan.matches.is_empty(),
            "must use chart inputs rather than silently using defaults"
        );
        assert!(
            d.app.market_scan.failures.is_empty(),
            "{:?}",
            d.app.market_scan.failures
        );
        assert!(d.app.market_scan.total > 0);
        assert_eq!(d.app.market_scan.done, d.app.market_scan.total);
        d.app.market_scan.setup.chart_inputs = false;
        d.app.start_market_scan();
        d.wait(|a| a.market_scan.finished);
        assert_eq!(d.app.market_scan.matches.len(), d.app.market_scan.total);
        assert!(
            d.app
                .market_scan
                .matches
                .iter()
                .all(|m| m.hits.len() == 3 && m.symbol.exchange() == "GATE")
        );
        assert_eq!(d.app.chart.symbol.id, original_symbol);
        assert_eq!(d.app.chart.tf, original_tf);
        assert_eq!(
            d.app.chart.studies.iter().find(|s| s.uid == uid).unwrap().inst.inputs,
            inputs
        );
        assert_eq!(d.app.alerts.list.len(), alerts);
        assert!(d.app.store.value("market_scan").unwrap().contains("signal.pine"));
        assert_eq!(d.app.panics, 0);
        std::fs::write(folder.join("signal.pine"), "indicator(\"Changed\")").unwrap();
        d.app.run_market_scan(true);
        assert!(!d.app.market_scan.busy(), "changed code needs a new explicit scan");
        assert!(d.app.market_scan.error.as_ref().unwrap().contains("changed"));
    }

    #[test]
    fn cancellation_does_not_accept_queued_matches_or_restart_automatically() {
        let (tx, rx) = crossbeam_channel::bounded(4);
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let mut scanner = Scanner::default();
        scanner.setup.refresh_seconds = 60;
        scanner.session = Some(Session {
            rx,
            cancel: stop.clone(),
        });
        tx.send(Event::Pair {
            symbol: "GATE:TESTUSDT".into(),
            checked_at: 0,
            result: Ok(Some(engine::Match {
                symbol: opentern_core::Symbol::bare("GATE:TESTUSDT"),
                checked_at: 0,
                hits: vec![],
            })),
        })
        .unwrap();
        tx.send(Event::Done).unwrap();
        scanner.stop();
        scanner.poll();
        assert!(stop.load(Ordering::Relaxed));
        assert!(scanner.matches.is_empty());
        assert_eq!(scanner.done, 0);
        assert!(scanner.finished);
        assert!(scanner.next.is_none());
    }
}

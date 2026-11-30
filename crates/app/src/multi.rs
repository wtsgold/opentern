//! Multi-chart layouts (TradingView's "Select layout"): 1–8 charts in a
//! grid, with symbol, interval, crosshair, time and date range synced
//! between them as asked.
//!
//! One chart is active: it lives in `App::chart` (with its UI state,
//! scripts and strategy runs), so everything that works on "the chart"
//! works on the active one. The others wait in `App::slots`; to paint or
//! update one, it's swapped into place for the call (`App::with_slot`).

use crate::app::App;
use crate::chart::ui::ChartUi;
use crate::chart::{Chart, ChartState};
use crate::i18n::{tr, trf};
use crate::icons::ph;
use crate::theme::Theme;
use egui::{CornerRadius, Rect, Sense, Stroke, Ui, pos2, vec2};
use serde::{Deserialize, Serialize};

/// How the charts are arranged.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum Grid {
    #[default]
    One,
    TwoCols,
    TwoRows,
    ThreeCols,
    ThreeRows,
    BigLeftTwo,
    BigTopTwo,
    Four,
    FourCols,
    BigLeftThree,
    Five,
    Six,
    SixRows,
    Seven,
    Eight,
}

impl Grid {
    pub const ALL: [Grid; 15] = [
        Grid::One,
        Grid::TwoCols,
        Grid::TwoRows,
        Grid::ThreeCols,
        Grid::ThreeRows,
        Grid::BigLeftTwo,
        Grid::BigTopTwo,
        Grid::Four,
        Grid::FourCols,
        Grid::BigLeftThree,
        Grid::Five,
        Grid::Six,
        Grid::SixRows,
        Grid::Seven,
        Grid::Eight,
    ];

    pub fn count(self) -> usize {
        self.unit_cells().len()
    }

    /// The cells as fractions of the area (x0, y0, x1, y1).
    fn unit_cells(self) -> Vec<[f32; 4]> {
        let cols = |n: usize, y0: f32, y1: f32| -> Vec<[f32; 4]> {
            (0..n)
                .map(|i| [i as f32 / n as f32, y0, (i + 1) as f32 / n as f32, y1])
                .collect()
        };
        let rows = |n: usize| -> Vec<[f32; 4]> {
            (0..n)
                .map(|i| [0.0, i as f32 / n as f32, 1.0, (i + 1) as f32 / n as f32])
                .collect()
        };
        match self {
            Grid::One => vec![[0.0, 0.0, 1.0, 1.0]],
            Grid::TwoCols => cols(2, 0.0, 1.0),
            Grid::TwoRows => rows(2),
            Grid::ThreeCols => cols(3, 0.0, 1.0),
            Grid::ThreeRows => rows(3),
            Grid::BigLeftTwo => vec![[0.0, 0.0, 0.5, 1.0], [0.5, 0.0, 1.0, 0.5], [0.5, 0.5, 1.0, 1.0]],
            Grid::BigTopTwo => vec![[0.0, 0.0, 1.0, 0.5], [0.0, 0.5, 0.5, 1.0], [0.5, 0.5, 1.0, 1.0]],
            Grid::Four => [cols(2, 0.0, 0.5), cols(2, 0.5, 1.0)].concat(),
            Grid::FourCols => cols(4, 0.0, 1.0),
            Grid::BigLeftThree => {
                let mut v = vec![[0.0, 0.0, 0.5, 1.0]];
                v.extend((0..3).map(|i| [0.5, i as f32 / 3.0, 1.0, (i + 1) as f32 / 3.0]));
                v
            }
            Grid::Five => [cols(3, 0.0, 0.5), cols(2, 0.5, 1.0)].concat(),
            Grid::Six => [cols(3, 0.0, 0.5), cols(3, 0.5, 1.0)].concat(),
            Grid::SixRows => [
                cols(2, 0.0, 1.0 / 3.0),
                cols(2, 1.0 / 3.0, 2.0 / 3.0),
                cols(2, 2.0 / 3.0, 1.0),
            ]
            .concat(),
            Grid::Seven => [cols(4, 0.0, 0.5), cols(3, 0.5, 1.0)].concat(),
            Grid::Eight => [cols(4, 0.0, 0.5), cols(4, 0.5, 1.0)].concat(),
        }
    }

    /// The cells laid out in `r`, with a narrow gap for their resize handles.
    pub fn cells(self, r: Rect) -> Vec<Rect> {
        self.cells_with(r, &Splits::default())
    }

    fn cuts(self, vertical: bool) -> Vec<f32> {
        let mut cuts: Vec<f32> = self
            .unit_cells()
            .iter()
            .flat_map(|c| if vertical { [c[0], c[2]] } else { [c[1], c[3]] })
            .filter(|p| *p > 0.0 && *p < 1.0)
            .collect();
        cuts.sort_by(f32::total_cmp);
        cuts.dedup();
        cuts
    }

    fn cells_with(self, r: Rect, splits: &Splits) -> Vec<Rect> {
        let defaults = [self.cuts(true), self.cuts(false)];
        let actual = [
            splits.axis_at(self, true, r.width()),
            splits.axis_at(self, false, r.height()),
        ];
        let remap = |v: f32, axis: usize| {
            defaults[axis]
                .iter()
                .position(|p| *p == v)
                .map_or(v, |i| actual[axis][i])
        };
        self.unit_cells()
            .into_iter()
            .map(|[x0, y0, x1, y1]| {
                let px = |f: f32| (r.left() + r.width() * f).round();
                let py = |f: f32| (r.top() + r.height() * f).round();
                let inset = |f: f32, a: f32| if f > 0.0 && f < 1.0 { a } else { 0.0 };
                Rect::from_min_max(
                    pos2(px(remap(x0, 0)) + inset(x0, 2.0), py(remap(y0, 1)) + inset(y0, 2.0)),
                    pos2(px(remap(x1, 0)) - inset(x1, 2.0), py(remap(y1, 1)) - inset(y1, 2.0)),
                )
            })
            .collect()
    }
}

/// Inner grid lines, as fractions of the chart area. Missing or invalid
/// values from an older/imported layout use the grid's original proportions.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Splits {
    pub x: Vec<f32>,
    pub y: Vec<f32>,
}

impl Splits {
    fn axis(&self, grid: Grid, vertical: bool) -> Vec<f32> {
        let defaults = grid.cuts(vertical);
        let values = if vertical { &self.x } else { &self.y };
        let mut previous = 0.0;
        let valid = values.len() == defaults.len()
            && values.iter().all(|v| {
                let ok = v.is_finite() && *v >= previous + 0.08 && *v <= 0.92;
                previous = *v;
                ok
            });
        if valid { values.clone() } else { defaults }
    }

    /// A saved ratio can become too small after the window is narrowed.
    /// Blend towards the preset just enough to keep every actual cell useful;
    /// leaving the saved ratio alone restores it when more space is available.
    fn axis_at(&self, grid: Grid, vertical: bool, span: f32) -> Vec<f32> {
        let defaults = grid.cuts(vertical);
        let actual = self.axis(grid, vertical);
        let (start, end, points) = if vertical { (0, 2, 160.0) } else { (1, 3, 100.0) };
        let coordinate = |v: f32| defaults.iter().position(|p| *p == v).map_or(v, |i| actual[i]);
        let mut blend = 0.0_f32;
        for cell in grid.unit_cells() {
            let original = cell[end] - cell[start];
            let current = coordinate(cell[end]) - coordinate(cell[start]);
            let minimum = (points / span.max(1.0)).min(original * 0.75);
            if current < minimum {
                blend = blend.max((minimum - current) / (original - current));
            }
        }
        actual
            .iter()
            .zip(defaults)
            .map(|(value, default)| value + (default - value) * blend)
            .collect()
    }

    fn set(&mut self, grid: Grid, vertical: bool, index: usize, value: f32) -> bool {
        if !value.is_finite() {
            return false;
        }
        let mut values = self.axis(grid, vertical);
        if index >= values.len() {
            return false;
        }
        let low = if index == 0 { 0.08 } else { values[index - 1] + 0.08 };
        let high = values.get(index + 1).map_or(0.92, |v| v - 0.08);
        if low > high {
            return false;
        }
        let next = value.clamp(low, high);
        if values[index] == next {
            return false;
        }
        values[index] = next;
        if vertical {
            self.x = values
        } else {
            self.y = values
        }
        true
    }
}

/// Keep an active hidden tab visible without replacing or closing its peers.
fn visible_charts(total: usize, active: usize, count: usize, maximized: bool) -> Vec<usize> {
    if maximized || count == 1 {
        return vec![active.min(total.saturating_sub(1))];
    }
    let mut indices: Vec<usize> = (0..count.min(total)).collect();
    if active >= indices.len()
        && let Some(last) = indices.last_mut()
    {
        *last = active.min(total.saturating_sub(1));
    }
    indices
}

/// What's kept in step between the charts of a layout.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Sync {
    pub symbol: bool,
    pub interval: bool,
    pub crosshair: bool,
    pub time: bool,
    pub date_range: bool,
}

impl Default for Sync {
    fn default() -> Self {
        Sync {
            symbol: false,
            interval: false,
            crosshair: true,
            time: false,
            date_range: false,
        }
    }
}

/// A saved layout: the grid and every chart in it.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LayoutState {
    pub version: u32,
    #[serde(default)]
    pub grid: Grid,
    #[serde(default)]
    pub sync: Sync,
    #[serde(default)]
    pub active: usize,
    #[serde(default)]
    pub maximized: bool,
    #[serde(default)]
    pub splits: Splits,
    pub charts: Vec<ChartState>,
}

impl LayoutState {
    /// Reads a layout, including ones saved before there were grids (a
    /// single chart's state).
    pub fn parse(json: &str) -> Option<LayoutState> {
        if let Ok(l) = serde_json::from_str::<LayoutState>(json)
            && !l.charts.is_empty()
        {
            return Some(l);
        }
        serde_json::from_str::<ChartState>(json).ok().map(|c| LayoutState {
            version: 2,
            grid: Grid::One,
            sync: Sync::default(),
            active: 0,
            maximized: false,
            splits: Splits::default(),
            charts: vec![c],
        })
    }
}

/// A chart that isn't the active one, with everything that goes with it.
pub struct Slot {
    pub chart: Chart,
    pub ui: ChartUi,
    pub scripts: Vec<crate::scripting::ScriptRun>,
    pub strategies: crate::strategy::Strategies,
    pub drawings_saved: u64,
}

impl Slot {
    pub fn new(chart: Chart) -> Slot {
        Slot {
            chart,
            ui: ChartUi::default(),
            scripts: Vec::new(),
            strategies: Default::default(),
            drawings_saved: 0,
        }
    }
}

/// Sync state carried between frames.
#[derive(Default)]
pub struct Multi {
    pub grid: Grid,
    pub sync: Sync,
    pub maximized: bool,
    pub splits: Splits,
    /// Prevent chart gestures from handling a divider's pointer input.
    pub resizing: bool,
    dragging_divider: bool,
    /// The time under the pointer on whichever chart it's over.
    pub cross_time: Option<i64>,
    /// The (right-edge time, visible span) last pushed to the others.
    last_view: Option<(i64, i64)>,
    /// Bumped on grid and sync changes (they're saved with the layout).
    pub changed: u64,
}

impl App {
    fn swap_slot(&mut self, s: &mut Slot) {
        std::mem::swap(&mut self.chart, &mut s.chart);
        std::mem::swap(&mut self.chart_ui, &mut s.ui);
        std::mem::swap(&mut self.scripts, &mut s.scripts);
        std::mem::swap(&mut self.strategies, &mut s.strategies);
        std::mem::swap(&mut self.drawings_saved, &mut s.drawings_saved);
    }

    /// Runs `f` with chart `i` in the active chart's place (the active
    /// chart itself when `i` is active). A panic inside still puts
    /// everything back before it carries on up.
    pub fn with_slot<R>(&mut self, i: usize, f: impl FnOnce(&mut App) -> R) -> Option<R> {
        if i == self.active {
            return Some(f(self));
        }
        let mut s = self.slots.get_mut(i)?.take()?;
        self.swap_slot(&mut s);
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(self)));
        self.swap_slot(&mut s);
        self.slots[i] = Some(s);
        match r {
            Ok(v) => Some(v),
            Err(p) => std::panic::resume_unwind(p),
        }
    }

    /// Runs `f` on every chart of the layout, the active one included.
    pub fn each_chart(&mut self, mut f: impl FnMut(&mut App)) {
        for i in 0..self.chart_count() {
            self.with_slot(i, &mut f);
        }
    }

    pub fn chart_count(&self) -> usize {
        self.slots.len().max(1)
    }

    /// Makes chart `i` the active one.
    pub fn activate(&mut self, i: usize) {
        if i == self.active || i >= self.slots.len() {
            return;
        }
        let Some(mut s) = self.slots[i].take() else { return };
        self.save_symbol_indicators();
        self.chart_ui.draw.cancel();
        self.study_menu = None;
        self.swap_slot(&mut s);
        self.slots[self.active] = Some(s);
        self.active = i;
        self.multi.changed += 1;
    }

    /// Bumps on any change worth saving in the layout.
    pub(crate) fn layout_version(&self) -> u64 {
        let others: u64 = self.slots.iter().flatten().map(|s| s.chart.changed).sum();
        self.chart.changed + others + self.multi.changed
    }

    pub(crate) fn layout_state(&self) -> LayoutState {
        let charts = (0..self.chart_count())
            .filter_map(|i| {
                let (chart, scripts) = if i == self.active {
                    (&self.chart, &self.scripts)
                } else {
                    let slot = self.slots.get(i)?.as_ref()?;
                    (&slot.chart, &slot.scripts)
                };
                let mut state = chart.state();
                state.studies = crate::scripting::saved_chart_studies(chart, scripts);
                Some(state)
            })
            .collect();
        LayoutState {
            version: 3,
            grid: self.multi.grid,
            sync: self.multi.sync,
            active: self.active,
            maximized: self.multi.maximized,
            splits: self.multi.splits.clone(),
            charts,
        }
    }

    /// Puts a whole layout on screen: the active chart in place, the rest in
    /// slots, all of them opened.
    pub(crate) fn install_layout(&mut self, l: LayoutState) {
        // A malformed/imported layout must not close the current workspace.
        if l.charts.is_empty() {
            return;
        }
        // Close what's there now.
        self.save_drawings_now();
        for i in 0..self.slots.len() {
            if i != self.active {
                self.with_slot(i, |a| {
                    a.save_drawings_now();
                    a.close_chart_data();
                });
            }
        }
        self.close_chart_data();
        let n = l.charts.len().max(l.grid.count()).min(8);
        let mut charts: Vec<ChartState> = l.charts;
        while charts.len() < n {
            let c = charts[0].clone();
            charts.push(c);
        }
        charts.truncate(n);
        let active = l.active.min(n - 1);
        self.multi.grid = l.grid;
        self.multi.sync = l.sync;
        self.multi.maximized = l.maximized;
        self.multi.splits = l.splits;
        self.multi.last_view = None;
        self.slots = charts
            .into_iter()
            .map(|c| Some(Slot::new(Chart::from_state(0, c))))
            .collect();
        // The active one moves into place.
        if let Some(mut s) = self.slots[active].take() {
            self.swap_slot(&mut s);
            self.chart_ui = Default::default();
            self.scripts = Vec::new();
            self.strategies = Default::default();
        }
        self.active = active;
        if n == 1 {
            self.slots = vec![None];
        }
        self.each_chart(|a| {
            a.reload_drawings();
            a.open_chart_data();
        });
        self.multi.changed += 1;
    }

    /// Changes the visible grid; extra charts stay open as switchable tabs.
    pub fn set_grid(&mut self, g: Grid) {
        if g == self.multi.grid && self.slots.len() >= g.count() && !self.multi.maximized {
            return;
        }
        let n = g.count();
        if self.slots.is_empty() {
            self.slots = vec![None];
        }
        while self.slots.len() < n {
            let chart = Chart::from_state(0, self.chart.state());
            self.slots.push(Some(Slot::new(chart)));
            let i = self.slots.len() - 1;
            self.with_slot(i, |a| {
                a.reload_drawings();
                a.open_chart_data();
            });
        }
        if self.multi.grid != g {
            self.multi.splits = Splits::default();
        }
        self.multi.grid = g;
        self.multi.maximized = false;
        self.multi.last_view = None;
        self.multi.changed += 1;
    }

    pub(crate) fn toggle_chart_maximized(&mut self) {
        self.multi.maximized = !self.multi.maximized;
        self.multi.cross_time = None;
        self.multi.changed += 1;
    }

    /// A new symbol starts in its own chart, leaving every existing tab intact.
    pub(crate) fn add_chart(&mut self, symbol: opentern_core::Symbol) {
        if self.chart_count() >= 8 {
            return;
        }
        if self.slots.is_empty() {
            self.slots = vec![None];
        }
        let mut state = self.chart.state();
        state.symbol = symbol;
        let i = self.slots.len();
        self.slots.push(Some(Slot::new(Chart::from_state(0, state))));
        self.activate(i);
        self.restore_symbol_indicators();
        // Inherit appearance, not the previous symbol's manual price range.
        self.chart.reset_view();
        self.reload_drawings();
        self.open_chart_data();
        self.layout.overview = false;
        self.multi.changed += 1;
    }

    pub(crate) fn close_chart(&mut self, index: usize) {
        if self.chart_count() <= 1 || index >= self.slots.len() {
            return;
        }
        if index == self.active {
            self.activate(if index == 0 { 1 } else { 0 });
        }
        self.with_slot(index, |a| {
            a.save_drawings_now();
            a.close_chart_data();
        });
        self.slots.remove(index);
        if self.active > index {
            self.active -= 1;
        }
        if self.multi.grid.count() > self.chart_count() {
            let grid = Grid::ALL
                .into_iter()
                .find(|g| g.count() == self.chart_count())
                .unwrap_or(Grid::One);
            self.set_grid(grid);
        }
        self.multi.changed += 1;
    }

    /// Applies a symbol to the active chart, and to all of them when the
    /// symbol is synced.
    pub fn open_symbol_synced(&mut self, symbol: opentern_core::Symbol) {
        // Picking a symbol anywhere shows its chart.
        self.layout.overview = false;
        if self.multi.sync.symbol {
            let s = symbol.clone();
            self.each_chart(move |a| a.open_symbol(s.clone()));
        } else {
            self.open_symbol(symbol);
        }
    }

    pub fn set_interval_synced(&mut self, tf: opentern_core::Timeframe) {
        if self.multi.sync.interval {
            self.each_chart(move |a| a.set_interval(tf));
        } else {
            self.set_interval(tf);
        }
    }

    /// Lays out and paints every chart of the grid. Pressing on a chart
    /// makes it active.
    pub(crate) fn chart_grid(&mut self, ui: &mut Ui, t: &Theme) {
        let area = ui.max_rect();
        let tabs = Rect::from_min_max(area.min, pos2(area.right(), area.top() + 34.0));
        let mut header = ui.new_child(egui::UiBuilder::new().max_rect(tabs));
        header.set_clip_rect(tabs.intersect(ui.clip_rect()));
        self.chart_tabs(&mut header, t);
        let full = Rect::from_min_max(pos2(area.left(), tabs.bottom() + 2.0), area.max);
        // Panel animations can leave 60–95 points for this whole area.
        // The tab strip consumes 36 of those; do not give the chart a
        // negative plot height after its time axis is taken out as well.
        if full.height() < 60.0 || full.width() < 100.0 {
            self.grid_rect = Rect::NOTHING;
            self.multi.resizing = false;
            self.multi.dragging_divider = false;
            return;
        }
        self.grid_rect = full;
        self.favbar.charts_pass = ui.ctx().cumulative_pass_nr();
        let visible = visible_charts(
            self.chart_count(),
            self.active,
            self.multi.grid.count(),
            self.multi.maximized,
        );
        let dragging = self.multi.dragging_divider && ui.input(|i| i.pointer.any_down());
        self.multi.resizing = false;
        self.multi.dragging_divider = false;
        let cells = self.multi.grid.cells_with(full, &self.multi.splits);
        if visible.len() == 1 || cells.iter().any(|cell| cell.height() < 60.0 || cell.width() < 100.0) {
            // A short or narrow window can temporarily show the active
            // tab alone without changing or closing the saved grid.
            self.multi.cross_time = None;
            self.chart_cell(ui, t, full, self.active);
            self.sync_views(self.active);
            return;
        }
        let dividers = self.grid_dividers(full);
        let pointer = ui.ctx().pointer_hover_pos();
        self.multi.resizing = pointer.is_some_and(|p| dividers.iter().any(|(_, _, r)| r.contains(p))) || dragging;
        ui.painter().rect_filled(full, CornerRadius::ZERO, t.border);
        let pressed = ui.input(|i| i.pointer.any_pressed());
        // Which chart the pointer is over, for the crosshair and the press.
        let over = pointer
            .and_then(|p| cells.iter().position(|c| c.contains(p)))
            .map(|cell| visible[cell]);
        if pressed
            && !self.multi.resizing
            && let Some(i) = over
            && i != self.active
            && self.modal.is_none()
            && !egui::Popup::is_any_open(ui.ctx())
        {
            self.activate(i);
        }
        let mut cross = None;
        for (i, cell) in visible.iter().copied().zip(&cells) {
            let sync_t = if self.multi.sync.crosshair && over != Some(i) {
                self.multi.cross_time
            } else {
                None
            };
            let hover_t = self
                .with_slot(i, |a| {
                    a.chart_ui.sync_cross = sync_t;
                    a.chart_cell(ui, t, *cell, i);
                    a.chart_ui.hover_time
                })
                .flatten();
            if over == Some(i) {
                cross = hover_t;
            }
        }
        if self.multi.cross_time != cross {
            self.multi.cross_time = cross;
            ui.ctx().request_repaint();
        }
        // The active chart's outline.
        if let Some(r) = visible
            .iter()
            .position(|i| *i == self.active)
            .and_then(|i| cells.get(i))
        {
            ui.painter().rect_stroke(
                *r,
                CornerRadius::ZERO,
                Stroke::new(1.5, t.accent),
                egui::StrokeKind::Inside,
            );
        }
        self.grid_resize(ui, t, full, &dividers);
        self.sync_views(over.unwrap_or(self.active));
    }

    fn chart_tabs(&mut self, ui: &mut Ui, t: &Theme) {
        use crate::widgets as w;
        ui.horizontal_centered(|ui| {
            ui.spacing_mut().item_spacing.x = 2.0;
            // Lay out controls first so the chart tabs scroll in the room left.
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                if self.chart_count() > 1 {
                    let (glyph, tip) = if self.multi.maximized {
                        (ph::CORNERS_IN, tr("Restore chart layout"))
                    } else {
                        (ph::CORNERS_OUT, tr("Maximize chart"))
                    };
                    if w::tool_button(ui, t, glyph, tip, self.multi.maximized, 30.0).clicked() {
                        self.toggle_chart_maximized();
                    }
                }
                let resp = w::bar_button(ui, t, Some(ph::LAYOUT), tr("Layout"), tr("Select layout"), false);
                egui::Popup::menu(&resp)
                    .close_behavior(egui::PopupCloseBehavior::CloseOnClickOutside)
                    .show(|ui| self.grid_menu(ui, t));
                if self.chart_count() < 8 && w::tool_button(ui, t, ph::PLUS, tr("Add chart"), false, 30.0).clicked() {
                    let search = crate::dialogs::SymbolSearch::for_new_chart();
                    self.modal = Some(crate::dialogs::Modal::Symbol(search));
                }
                let room = ui.available_width().max(40.0);
                let labels: Vec<String> = (0..self.chart_count())
                    .filter_map(|i| {
                        self.with_slot(i, |a| {
                            let ticker = a.chart.symbol.id.rsplit(':').next().unwrap_or(&a.chart.symbol.id);
                            format!("{}  {ticker} · {}", i + 1, a.chart.tf.label())
                        })
                    })
                    .collect();
                let mut activate = None;
                let mut close = None;
                ui.with_layout(egui::Layout::left_to_right(egui::Align::Center), |ui| {
                    w::tab_scroll(ui, "chart-tabs", self.active, room, |ui, reveal| {
                        for (i, label) in labels.iter().enumerate() {
                            let selected = i == self.active;
                            let resp = w::bar_button(ui, t, None, label, "", selected);
                            if selected && reveal {
                                resp.scroll_to_me(Some(egui::Align::Center));
                            }
                            if resp.clicked() {
                                activate = Some(i);
                            }
                            if resp.double_clicked() {
                                activate = Some(i);
                                self.toggle_chart_maximized();
                            }
                            if labels.len() > 1
                                && w::tool_button(ui, t, ph::X, tr("Close chart"), false, 22.0).clicked()
                            {
                                close = Some(i);
                            }
                        }
                    });
                });
                if let Some(i) = activate {
                    self.activate(i);
                }
                if let Some(i) = close {
                    self.close_chart(i);
                }
            });
        });
    }

    /// Only real cell edges get handles: a T-junction does not place an
    /// invisible divider through the large chart on its other side.
    fn grid_dividers(&self, full: Rect) -> Vec<(bool, usize, Rect)> {
        let defaults = [self.multi.grid.cuts(true), self.multi.grid.cuts(false)];
        let actual = [
            self.multi.splits.axis_at(self.multi.grid, true, full.width()),
            self.multi.splits.axis_at(self.multi.grid, false, full.height()),
        ];
        let map = |v: f32, axis: usize| {
            defaults[axis]
                .iter()
                .position(|p| *p == v)
                .map_or(v, |i| actual[axis][i])
        };
        let mut result = Vec::new();
        for [x0, y0, x1, y1] in self.multi.grid.unit_cells() {
            for (axis, edges, from, to) in [(0, [x0, x1], y0, y1), (1, [y0, y1], x0, x1)] {
                for edge in edges {
                    let Some(index) = defaults[axis].iter().position(|p| *p == edge) else {
                        continue;
                    };
                    let r = if axis == 0 {
                        let x = full.left() + actual[axis][index] * full.width();
                        Rect::from_min_max(
                            pos2(x - 3.0, full.top() + map(from, 1) * full.height()),
                            pos2(x + 3.0, full.top() + map(to, 1) * full.height()),
                        )
                    } else {
                        let y = full.top() + actual[axis][index] * full.height();
                        Rect::from_min_max(
                            pos2(full.left() + map(from, 0) * full.width(), y - 3.0),
                            pos2(full.left() + map(to, 0) * full.width(), y + 3.0),
                        )
                    };
                    if !result.contains(&(axis == 0, index, r)) {
                        result.push((axis == 0, index, r));
                    }
                }
            }
        }
        result.sort_by(|a, b| {
            a.0.cmp(&b.0).then(a.1.cmp(&b.1)).then_with(|| {
                if a.0 {
                    a.2.top().total_cmp(&b.2.top())
                } else {
                    a.2.left().total_cmp(&b.2.left())
                }
            })
        });
        let mut merged: Vec<(bool, usize, Rect)> = Vec::new();
        for (vertical, index, rect) in result {
            if let Some((v, i, previous)) = merged.last_mut()
                && *v == vertical
                && *i == index
                && (if vertical {
                    rect.top() <= previous.bottom()
                } else {
                    rect.left() <= previous.right()
                })
            {
                *previous = previous.union(rect);
            } else {
                merged.push((vertical, index, rect));
            }
        }
        merged
    }

    fn grid_resize(&mut self, ui: &mut Ui, t: &Theme, full: Rect, dividers: &[(bool, usize, Rect)]) {
        if self.modal.is_some()
            || self.study_menu.is_some()
            || self.compare_menu.is_some()
            || egui::Popup::is_any_open(ui.ctx())
        {
            return;
        }
        // Several segments can share one line, but all use the same cut value.
        for (segment, &(vertical, index, rect)) in dividers.iter().enumerate() {
            let resp = ui
                .interact(rect, ui.id().with(("chart-divider", segment)), Sense::drag())
                .on_hover_cursor(if vertical {
                    egui::CursorIcon::ResizeHorizontal
                } else {
                    egui::CursorIcon::ResizeVertical
                });
            self.multi.dragging_divider |= resp.dragged() || resp.is_pointer_button_down_on();
            if resp.dragged() {
                self.multi.resizing = true;
                if let Some(pointer) = resp.interact_pointer_pos() {
                    let span = if vertical { full.width() } else { full.height() };
                    let effective = self.multi.splits.axis_at(self.multi.grid, vertical, span);
                    let current = if vertical {
                        &mut self.multi.splits.x
                    } else {
                        &mut self.multi.splits.y
                    };
                    let normalized = *current != effective;
                    *current = effective;
                    let value = if vertical {
                        (pointer.x - full.left()) / full.width().max(1.0)
                    } else {
                        (pointer.y - full.top()) / full.height().max(1.0)
                    };
                    let (low, high) = self.divider_limits(vertical, index, full);
                    if (low <= high
                        && self
                            .multi
                            .splits
                            .set(self.multi.grid, vertical, index, value.clamp(low, high)))
                        || normalized
                    {
                        self.multi.changed += 1;
                        ui.ctx().request_repaint();
                    }
                }
            }
            let lit = crate::motion::hover_if(&resp, resp.hovered() || resp.dragged());
            if lit > 0.0 {
                let stroke = Stroke::new(2.0, crate::motion::with_alpha(t.accent, lit));
                if vertical {
                    ui.painter().vline(rect.center().x, rect.y_range(), stroke);
                } else {
                    ui.painter().hline(rect.x_range(), rect.center().y, stroke);
                }
            }
        }
    }

    /// Keep neighbouring chart cells useful while dragging. On small windows
    /// the minimum adapts to the grid's original cell size rather than making
    /// a four-column layout impossible to resize.
    fn divider_limits(&self, vertical: bool, index: usize, full: Rect) -> (f32, f32) {
        let cells = self.multi.grid.unit_cells();
        let cuts = self.multi.grid.cuts(vertical);
        let (start, end, span, minimum_points) = if vertical {
            (0, 2, full.width(), 160.0)
        } else {
            (1, 3, full.height(), 100.0)
        };
        let actual = self.multi.splits.axis_at(self.multi.grid, vertical, span);
        let smallest = cells.iter().map(|c| c[end] - c[start]).fold(1.0_f32, f32::min);
        let minimum = (minimum_points / span.max(1.0)).min(smallest * 0.75).max(0.08);
        let map = |v: f32| cuts.iter().position(|p| *p == v).map_or(v, |i| actual[i]);
        let mut low = 0.08_f32;
        let mut high = 0.92_f32;
        for cell in cells {
            if cell[end] == cuts[index] {
                low = low.max(map(cell[start]) + minimum);
            }
            if cell[start] == cuts[index] {
                high = high.min(map(cell[end]) - minimum);
            }
        }
        (low, high)
    }

    fn chart_cell(&mut self, ui: &mut Ui, t: &Theme, rect: Rect, _i: usize) {
        let mut child = ui.new_child(egui::UiBuilder::new().max_rect(rect));
        child.set_clip_rect(rect.intersect(ui.clip_rect()));
        self.chart_area_in(&mut child, t);
    }

    /// Time and date-range sync: the chart being worked on leads.
    fn sync_views(&mut self, lead: usize) {
        let s = self.multi.sync;
        if !(s.time || s.date_range) {
            return;
        }
        let Some((right_t, span_t)) = self.with_slot(lead, |a| view_times(&a.chart)).flatten() else {
            return;
        };
        if self.multi.last_view == Some((right_t, span_t)) {
            return;
        }
        self.multi.last_view = Some((right_t, span_t));
        for i in 0..self.chart_count() {
            if i == lead {
                continue;
            }
            self.with_slot(i, |a| {
                let c = &mut a.chart;
                let Some(step) = c.tf.millis() else { return };
                if c.bars.is_empty() {
                    return;
                }
                let right = index_at(&c.bars, step, right_t);
                if s.date_range {
                    let left = index_at(&c.bars, step, right_t - span_t);
                    let bars = (right - left).max(5.0);
                    let width = a.chart_ui.main_rect.width().max(100.0);
                    c.view.bar_w = (width / bars as f32).clamp(0.4, 80.0);
                }
                c.view.right = right;
            });
        }
    }

    /// The "Select layout" menu: grid choices drawn as little diagrams and
    /// what to sync.
    pub(crate) fn grid_menu(&mut self, ui: &mut Ui, t: &Theme) {
        ui.set_min_width(250.0);
        crate::widgets::menu_heading(ui, t, tr("CHARTS IN THIS WINDOW"));
        let per_row = 5;
        for row in Grid::ALL.chunks(per_row) {
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = 4.0;
                for g in row {
                    let (r, resp) = ui.allocate_exact_size(vec2(42.0, 32.0), Sense::click());
                    let on = self.multi.grid == *g;
                    let hov = crate::motion::toggle(ui.ctx(), resp.id, resp.hovered(), crate::motion::MICRO);
                    let p = ui.painter();
                    if on {
                        p.rect_filled(r, CornerRadius::same(6), t.accent_soft());
                    } else {
                        p.rect_filled(r, CornerRadius::same(6), crate::motion::with_alpha(t.hover_wash(), hov));
                    }
                    let inner = r.shrink2(vec2(8.0, 7.0));
                    let col = if on { t.accent } else { t.text2 };
                    for c in g.cells(inner) {
                        p.rect_stroke(
                            c.shrink(0.5),
                            CornerRadius::same(1),
                            Stroke::new(1.0, col),
                            egui::StrokeKind::Inside,
                        );
                    }
                    let resp = resp.on_hover_text(match g.count() {
                        1 => tr("1 chart").to_string(),
                        n => trf!("{n} charts"),
                    });
                    if resp.clicked() {
                        self.set_grid(*g);
                    }
                }
            });
        }
        crate::widgets::menu_rule(ui, t);
        crate::widgets::menu_heading(ui, t, tr("KEEP IN SYNC"));
        let mut s = self.multi.sync;
        crate::widgets::checkbox(ui, &mut s.symbol, tr("Symbol"));
        crate::widgets::checkbox(ui, &mut s.interval, tr("Interval"));
        crate::widgets::checkbox(ui, &mut s.crosshair, tr("Crosshair"));
        crate::widgets::checkbox(ui, &mut s.time, tr("Time"));
        crate::widgets::checkbox(ui, &mut s.date_range, tr("Date range"));
        if s != self.multi.sync {
            // Turning symbol or interval sync on brings the others in line.
            let was = self.multi.sync;
            self.multi.sync = s;
            self.multi.changed += 1;
            self.multi.last_view = None;
            if s.symbol && !was.symbol {
                let sym = self.chart.symbol.clone();
                self.open_symbol_synced(sym);
            }
            if s.interval && !was.interval {
                let tf = self.chart.tf;
                self.set_interval_synced(tf);
            }
        }
        let _ = ph::LAYOUT;
    }
}

/// The chart's right-edge time and visible time span.
fn view_times(c: &Chart) -> Option<(i64, i64)> {
    let step = c.tf.millis()?;
    if c.bars.is_empty() {
        return None;
    }
    let t_at = |i: f64| {
        let n = c.bars.len() as f64;
        let last = n - 1.0;
        if i <= 0.0 {
            c.bars[0].time + (i * step as f64) as i64
        } else if i >= last {
            c.bars[c.bars.len() - 1].time + ((i - last) * step as f64) as i64
        } else {
            let k = i.floor() as usize;
            let f = i - k as f64;
            let (a, b) = (c.bars[k].time, c.bars[k + 1].time);
            a + ((b - a) as f64 * f) as i64
        }
    };
    let width = 800.0f64;
    let bars = width / c.view.bar_w as f64;
    let right = t_at(c.view.right);
    Some((right, right - t_at(c.view.right - bars)))
}

/// The fractional bar index of time `t` (extrapolated past the ends).
pub fn index_at(bars: &[opentern_core::Bar], step: i64, t: i64) -> f64 {
    if bars.is_empty() {
        return 0.0;
    }
    let step = step.max(1) as f64;
    let last = bars.len() - 1;
    if t <= bars[0].time {
        return (t - bars[0].time) as f64 / step;
    }
    if t >= bars[last].time {
        return last as f64 + (t - bars[last].time) as f64 / step;
    }
    match bars.binary_search_by_key(&t, |b| b.time) {
        Ok(i) => i as f64,
        Err(i) => {
            let (a, b) = (bars[i - 1].time, bars[i].time);
            (i - 1) as f64 + (t - a) as f64 / (b - a).max(1) as f64
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grids_have_their_counts_and_fill_the_area() {
        let r = Rect::from_min_size(pos2(0.0, 0.0), vec2(1200.0, 800.0));
        for g in Grid::ALL {
            let cells = g.cells(r);
            assert_eq!(cells.len(), g.count());
            let area: f32 = cells.iter().map(|c| c.area()).sum();
            assert!(area > r.area() * 0.98 && area <= r.area() + 1.0, "{g:?}");
        }
        let counts: Vec<usize> = Grid::ALL.iter().map(|g| g.count()).collect();
        for n in 1..=8 {
            assert!(counts.contains(&n), "no grid with {n} charts");
        }
    }

    #[test]
    fn old_single_chart_layouts_still_load() {
        let sym = opentern_core::starter_watchlist().remove(0);
        let c = Chart::new(1, sym, opentern_core::Timeframe::parse("1h").unwrap());
        let old = serde_json::to_string(&c.state()).unwrap();
        let l = LayoutState::parse(&old).unwrap();
        assert_eq!(l.charts.len(), 1);
        assert_eq!(l.grid, Grid::One);
        assert!(!l.maximized);
        assert_eq!(l.splits, Splits::default());
    }

    #[test]
    fn older_multi_layouts_keep_their_charts_and_use_default_proportions() {
        let sym = opentern_core::starter_watchlist().remove(0);
        let c = Chart::new(1, sym, opentern_core::Timeframe::parse("5m").unwrap());
        let old = serde_json::json!({
            "version": 2, "grid": "Four", "active": 3,
            "charts": vec![c.state(); 4],
        });
        let l = LayoutState::parse(&old.to_string()).unwrap();
        assert_eq!(l.charts.len(), 4);
        assert_eq!(l.active, 3);
        assert!(!l.maximized);
        assert_eq!(l.splits.axis(l.grid, true), vec![0.5]);
        assert_eq!(l.splits.axis(l.grid, false), vec![0.5]);
    }

    #[test]
    fn resizing_and_invalid_imports_cannot_overlap_or_invert_cells() {
        let area = Rect::from_min_size(pos2(10.0, 20.0), vec2(1200.0, 800.0));
        for grid in Grid::ALL {
            let mut splits = Splits {
                x: vec![f32::NAN, -10.0],
                y: vec![1.0, 0.0],
            };
            for vertical in [true, false] {
                for index in 0..grid.cuts(vertical).len() {
                    assert!(!splits.set(grid, vertical, index, f32::INFINITY));
                    splits.set(grid, vertical, index, if index % 2 == 0 { -5.0 } else { 5.0 });
                }
            }
            let cells = grid.cells_with(area, &splits);
            for (i, cell) in cells.iter().enumerate() {
                assert!(cell.width() > 0.0 && cell.height() > 0.0, "{grid:?}: {cell:?}");
                assert!(area.contains_rect(*cell));
                for other in &cells[i + 1..] {
                    assert!(!cell.intersects(*other), "{grid:?}: {cell:?} overlaps {other:?}");
                }
            }
            let narrow = Rect::from_min_size(pos2(0.0, 0.0), vec2(600.0, 320.0));
            let cells = grid.cells_with(narrow, &splits);
            for (cell, original) in cells.iter().zip(grid.unit_cells()) {
                let min_width = 160.0_f32.min((original[2] - original[0]) * narrow.width() * 0.75);
                let min_height = 100.0_f32.min((original[3] - original[1]) * narrow.height() * 0.75);
                assert!(cell.width() >= min_width - 5.0, "{grid:?}: {cell:?}");
                assert!(cell.height() >= min_height - 5.0, "{grid:?}: {cell:?}");
            }
        }
    }

    #[test]
    fn hidden_active_chart_is_visible_without_reordering_the_other_tabs() {
        assert_eq!(visible_charts(8, 6, 4, false), vec![0, 1, 2, 6]);
        assert_eq!(visible_charts(8, 6, 4, true), vec![6]);
        assert_eq!(visible_charts(8, 6, 1, false), vec![6]);
        assert_eq!(visible_charts(8, 2, 4, false), vec![0, 1, 2, 3]);
    }
}

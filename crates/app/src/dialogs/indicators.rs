//! The Indicators dialog: search, favourites and categories on the left,
//! the list on the right. Click adds to the chart (the dialog stays open,
//! so several can be added); the star marks a favourite.

use super::{Done, frame};
use crate::app::App;
use crate::i18n::tr;
use crate::icons::ph;
use crate::motion;
use crate::theme::{self, Theme};
use egui::{Align2, CornerRadius, Sense, Ui, pos2, vec2};
use opentern_series::builtins;
use opentern_series::study::{Category, Meta};

#[derive(Clone, Copy, PartialEq)]
enum Tab {
    Scripts,
    Favorites,
    All,
    Cat(Category),
}

pub struct Indicators {
    query: String,
    tab: Tab,
    focused: bool,
    files: Vec<String>,
    library_root: std::path::PathBuf,
    scanned: Option<std::time::Instant>,
}

impl Indicators {
    pub fn new(has_favorites: bool) -> Indicators {
        Indicators {
            query: String::new(),
            tab: if has_favorites { Tab::Favorites } else { Tab::All },
            focused: false,
            files: Vec::new(),
            library_root: std::path::PathBuf::new(),
            scanned: None,
        }
    }

    pub fn show(&mut self, ui: &mut Ui, app: &mut App, t: &Theme) -> Done {
        if self.tab == Tab::Scripts {
            let root = app.scripts_dir();
            if root != self.library_root || self.scanned.is_none_or(|at| at.elapsed().as_secs() >= 1) {
                self.files = app.script_files();
                self.library_root = root;
                self.scanned = Some(std::time::Instant::now());
            }
            ui.ctx().request_repaint_after(std::time::Duration::from_secs(1));
        }
        let mut done = Done::Keep;
        let mut add: Option<&'static Meta> = None;
        let mut star: Option<&'static str> = None;
        let mut script = None;
        if frame(ui, t, tr("Indicators"), 720.0, |ui| {
            let r = crate::widgets::search_field(ui, t, &mut self.query, tr("Search"), ui.available_width());
            if !self.focused {
                r.request_focus();
                self.focused = true;
            }
            ui.add_space(8.0);
            // Fits the window: the dialog's title, search and margins take
            // about 200 px.
            let height = (ui.ctx().content_rect().height() - 210.0).clamp(220.0, 460.0);
            ui.horizontal_top(|ui| {
                // Left column: where to look.
                let names = Category::ALL.map(|c| tr(c.name()));
                let left = crate::widgets::widest(ui, theme::medium(13.0), names) + 48.0;
                let left = left.max(170.0);
                ui.allocate_ui_with_layout(vec2(left, height), egui::Layout::top_down(egui::Align::Min), |ui| {
                    ui.set_min_size(vec2(left, height));
                    let mut item = |ui: &mut Ui, tab: Tab, icon: &str, label: &str| {
                        let on = self.tab == tab && (self.query.is_empty() || tab == Tab::Scripts);
                        let (rect, resp) = ui.allocate_exact_size(vec2(170.0, 30.0), Sense::click());
                        let hov = motion::toggle(ui.ctx(), resp.id, resp.hovered(), motion::MICRO);
                        let bg = if on {
                            t.accent_soft()
                        } else {
                            motion::with_alpha(t.hover_wash(), hov)
                        };
                        ui.painter().rect_filled(rect, CornerRadius::same(7), bg);
                        ui.painter().text(
                            pos2(rect.left() + 20.0, rect.center().y),
                            Align2::CENTER_CENTER,
                            icon,
                            theme::regular(15.0),
                            if on { t.accent } else { t.text2 },
                        );
                        ui.painter().text(
                            pos2(rect.left() + 36.0, rect.center().y),
                            Align2::LEFT_CENTER,
                            label,
                            theme::medium(13.0),
                            if on { t.accent } else { t.text },
                        );
                        if resp.clicked() {
                            self.tab = tab;
                            self.query.clear();
                        }
                    };
                    item(ui, Tab::Favorites, ph::STAR, tr("Favorites"));
                    item(ui, Tab::All, ph::FUNCTION, tr("Built-ins"));
                    item(ui, Tab::Scripts, ph::FOLDER_OPEN, tr("My indicators"));
                    ui.add_space(6.0);
                    ui.label(
                        egui::RichText::new(tr("Categories"))
                            .font(theme::medium(12.0))
                            .color(t.text3),
                    );
                    ui.add_space(2.0);
                    for c in Category::ALL {
                        item(ui, Tab::Cat(c), category_icon(c), tr(c.name()));
                    }
                });
                let (line, _) = ui.allocate_exact_size(vec2(17.0, height), Sense::hover());
                ui.painter()
                    .vline(line.center().x, line.y_range(), egui::Stroke::new(1.0, t.border));
                // Right: the list.
                let w = ui.available_width();
                ui.allocate_ui_with_layout(vec2(w, height), egui::Layout::top_down(egui::Align::Min), |ui| {
                    let q = self.query.trim().to_lowercase();
                    if self.tab == Tab::Scripts {
                        ui.horizontal(|ui| {
                            if crate::widgets::secondary(ui, tr("Choose a scripts folder")).clicked() {
                                app.choose_scripts_folder();
                            }
                            let root = app.scripts_dir();
                            let path = root.to_string_lossy();
                            let label = crate::format::elide_to(
                                ui.painter(),
                                &path,
                                &theme::regular(12.0),
                                ui.available_width().max(0.0),
                            );
                            ui.label(egui::RichText::new(label).font(theme::regular(12.0)).color(t.text3))
                                .on_hover_text(path);
                        });
                        ui.add_space(6.0);
                        egui::ScrollArea::vertical()
                            .id_salt("my-indicators")
                            .max_height(height - 42.0)
                            .show(ui, |ui| {
                                ui.set_width(w - 16.0);
                                let files: Vec<_> =
                                    self.files.iter().filter(|f| f.to_lowercase().contains(&q)).collect();
                                if files.is_empty() {
                                    crate::widgets::empty_state(ui, t, ph::FOLDER_OPEN, tr("No indicator files"));
                                }
                                for file in files {
                                    let on = app.scripts.iter().any(|r| r.file == *file);
                                    if crate::widgets::menu_item(ui, t, Some(ph::CODE), file, "", on).clicked() {
                                        script = Some(file.clone());
                                    }
                                }
                            });
                        return;
                    }
                    let list: Vec<&'static Meta> = builtins::all()
                        .iter()
                        .filter(|m| {
                            if !q.is_empty() {
                                return m.name.to_lowercase().contains(&q)
                                    || tr(m.name).to_lowercase().contains(&q)
                                    || m.short.to_lowercase().contains(&q);
                            }
                            match self.tab {
                                Tab::Favorites => app.store.is_favorite("indicator", m.id),
                                Tab::All => true,
                                Tab::Cat(c) => m.category == c,
                                Tab::Scripts => false,
                            }
                        })
                        .collect();
                    egui::ScrollArea::vertical()
                        .id_salt("indicator-list")
                        .max_height(height)
                        .show(ui, |ui| {
                            // Rows stop short of the floating scrollbar.
                            ui.set_width(w - 16.0);
                            if list.is_empty() {
                                if self.tab == Tab::Favorites && q.is_empty() {
                                    crate::widgets::empty_state(ui, t, ph::STAR, tr("No favorites yet"));
                                } else {
                                    crate::widgets::empty_state(ui, t, ph::MAGNIFYING_GLASS, tr("Nothing matches"));
                                }
                            }
                            for m in list {
                                let (rect, resp) =
                                    ui.allocate_exact_size(vec2(ui.available_width(), 32.0), Sense::click());
                                let hov = motion::toggle(ui.ctx(), resp.id, resp.hovered(), motion::MICRO);
                                ui.painter().rect_filled(
                                    rect,
                                    CornerRadius::same(7),
                                    motion::with_alpha(t.hover_wash(), hov),
                                );
                                let fav = app.store.is_favorite("indicator", m.id);
                                let star_rect = egui::Rect::from_center_size(
                                    pos2(rect.left() + 16.0, rect.center().y),
                                    vec2(22.0, 22.0),
                                );
                                let star_resp = ui.interact(star_rect, resp.id.with("star"), Sense::click());
                                let star_col = if fav {
                                    t.warn
                                } else {
                                    let rest = motion::with_alpha(t.text3, 0.3 + hov * 0.7);
                                    motion::lerp_color(rest, t.text2, motion::hover(&star_resp))
                                };
                                let glyph = ph::STAR;
                                ui.painter().text(
                                    star_rect.center(),
                                    Align2::CENTER_CENTER,
                                    glyph,
                                    theme::regular(14.0),
                                    star_col,
                                );
                                ui.painter().text(
                                    pos2(rect.left() + 36.0, rect.center().y),
                                    Align2::LEFT_CENTER,
                                    tr(m.name),
                                    theme::regular(13.5),
                                    t.text,
                                );
                                ui.painter().text(
                                    pos2(rect.right() - 12.0, rect.center().y),
                                    Align2::RIGHT_CENTER,
                                    tr(m.category.name()),
                                    theme::regular(12.0),
                                    t.text3,
                                );
                                if star_resp
                                    .on_hover_text(if fav {
                                        tr("Remove from favorites")
                                    } else {
                                        tr("Add to favorites")
                                    })
                                    .clicked()
                                {
                                    star = Some(m.id);
                                } else if resp.clicked() {
                                    add = Some(m);
                                }
                            }
                        });
                });
            });
        }) {
            done = Done::Close;
        }
        if let Some(id) = star {
            app.toggle_favorite("indicator", id);
        }
        if let Some(m) = add {
            app.add_study(m);
        }
        if let Some(file) = script {
            let uids: Vec<_> = app
                .scripts
                .iter()
                .filter(|r| r.file == file)
                .filter_map(|r| r.uid)
                .collect();
            if app.scripts.iter().any(|r| r.file == file) {
                app.scripts.retain(|r| r.file != file);
                for uid in uids {
                    app.chart.remove_study(uid);
                }
            } else {
                app.add_script(&file);
            }
            app.chart.touch();
            app.save_symbol_indicators();
        }
        done
    }
}

fn category_icon(c: Category) -> &'static str {
    match c {
        Category::MovingAverages => ph::WAVE_SINE,
        Category::Bands => ph::ARROWS_OUT_LINE_VERTICAL,
        Category::Trend => ph::TREND_UP,
        Category::Oscillators => ph::PULSE,
        Category::Volatility => ph::LIGHTNING,
        Category::Volume => ph::CHART_BAR,
    }
}

#[cfg(test)]
mod tests {
    use crate::drive::Driver;
    use opentern_series::study::Value;

    #[test]
    fn an_indicator_waiting_to_start_is_saved_in_the_layout() {
        let mut d = Driver::new("indicator-pending");
        let folder = d.app.scripts_dir();
        std::fs::create_dir_all(&folder).unwrap();
        let source = b"# a synthetic imported indicator\n";
        std::fs::write(folder.join("pending.py"), source).unwrap();
        let hash = opentern_core::transfer::script_hash(source);
        d.app
            .store
            .set_value(
                opentern_core::transfer::PYTHON_HELD_KEY,
                &serde_json::to_string(&vec![hash]).unwrap(),
            )
            .unwrap();
        d.app.add_script("pending.py");
        assert!(d.app.scripts.iter().any(|r| r.file == "pending.py" && r.uid.is_none()));
        let layout = d.app.layout_state();
        assert_eq!(
            layout.charts[0]
                .studies
                .iter()
                .filter(|s| s.id == "py:pending.py")
                .count(),
            1
        );
        d.app.save_symbol_indicators();
        let symbol = d.app.chart.symbol.clone();
        let other = opentern_core::starter_watchlist()
            .into_iter()
            .find(|s| s.id != symbol.id)
            .unwrap();
        d.app.open_symbol(other);
        d.app.open_symbol(symbol);
        assert_eq!(d.app.scripts.iter().filter(|r| r.file == "pending.py").count(), 1);
        assert!(d.app.python_held("pending.py"));
        let dir = d.app.store.dir().to_path_buf();
        d.app.on_exit_for_tests();
        std::mem::forget(d);
        let again = Driver::open(dir);
        assert_eq!(again.app.scripts.iter().filter(|r| r.file == "pending.py").count(), 1);
        assert!(again.app.python_held("pending.py"));
    }

    #[test]
    fn folder_library_and_symbol_indicators_survive_switches_and_restart() {
        let mut d = Driver::new("indicator-library");
        let folder = d.app.store.dir().join("custom-library");
        std::fs::create_dir_all(folder.join("趋势")).unwrap();
        std::fs::write(folder.join("趋势/我的均线.pine"), "//@version=6\nindicator(\"我的均线\", overlay=true)\nn = input.int(14, title=\"周期\")\nplot(ta.sma(close, n))\n").unwrap();
        d.app.set_folder(crate::settings::Folder::Scripts, Some(folder));
        d.app.modal = Some(crate::dialogs::Modal::Indicators(super::Indicators::new(false)));
        d.frame(vec![]);
        let library = d.text_rect("My indicators").unwrap();
        d.click(library.center());
        let file = d.text_rect("趋势/我的均线.pine").unwrap();
        d.click(file.center());
        d.wait(|a| a.chart.studies.iter().any(|s| s.meta().id == "pine:趋势/我的均线.pine"));
        d.app.modal = None;
        let first = d.app.chart.symbol.clone();
        let uid = d
            .app
            .chart
            .studies
            .iter()
            .find(|s| s.meta().id.starts_with("pine:"))
            .unwrap()
            .uid;
        let input_key = d.app.chart.studies.iter().find(|s| s.uid == uid).unwrap().meta().inputs[0]
            .id
            .to_string();
        let mut inputs = d
            .app
            .chart
            .studies
            .iter()
            .find(|s| s.uid == uid)
            .unwrap()
            .inst
            .inputs
            .clone();
        inputs.values.insert(input_key.clone(), Value::Int(27));
        d.app.chart.set_inputs(uid, &inputs);
        let second = opentern_core::starter_watchlist()
            .into_iter()
            .find(|s| s.id != first.id)
            .unwrap();
        d.app.open_symbol(second.clone());
        assert!(d.app.chart.studies.is_empty());
        assert!(d.app.scripts.is_empty());
        let rsi = opentern_series::builtins::all().iter().find(|m| m.id == "rsi").unwrap();
        d.app.add_study(rsi);
        d.app.open_symbol(first.clone());
        d.wait(|a| a.chart.studies.iter().any(|s| s.meta().id.starts_with("pine:")));
        let own = d
            .app
            .chart
            .studies
            .iter()
            .find(|s| s.meta().id.starts_with("pine:"))
            .unwrap();
        assert_eq!(own.inst.inputs.int(&input_key), 27);
        assert!(!d.app.chart.studies.iter().any(|s| s.meta().id == "rsi"));
        d.app.add_chart(second);
        assert!(d.app.chart.studies.iter().any(|s| s.meta().id == "rsi"));
        assert!(d.app.scripts.is_empty());
        d.app.activate(0);
        let dir = d.app.store.dir().to_path_buf();
        d.app.on_exit_for_tests();
        std::mem::forget(d);
        let mut again = Driver::open(dir);
        again.wait(|a| a.chart.studies.iter().any(|s| s.meta().id.starts_with("pine:")));
        assert!(again.app.script_files().contains(&"趋势/我的均线.pine".into()));
        assert_eq!(again.app.panics, 0);
    }
}

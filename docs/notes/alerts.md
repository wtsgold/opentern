# Notes: alerts, background alerts, earnings, EXT

Moved out of `CLAUDE.md` (Nov 2026) to keep the briefing short. Keep it current: update it in the same commit as the code.

## Phase 8 (done): alerts
- Unread state belongs to each occurrence (`alert_log.is_read`, DB v6), separately
  from delivery status. Pre-upgrade history starts read; new records, including
  failures and daemon events, start unread. UI caches the retained 2,000 records
  and unread IDs. Red counts appear on the Alerts rail icon and Messages tab;
  counts attach to the tab/icon corners. Unread cards have an accent tint,
  border and stripe; a card becomes read only when clicked. Opening, scrolling
  or searching the list does not mark messages read. Mark all read covers
  all retained occurrences, including filtered/off-screen rows, without deleting
  history. Receipt updates do not reset reading. Clear/prune removes read state.
  History timestamps use the workspace display timezone, independent of which
  symbol is active (Exchange display mode uses system time for global history).
- Message history is also beside the Alerts list in the right widget. Search
  includes symbol, timeframe, message, status and channel errors. Each occurrence
  snapshots its timeframe and records per-channel delivery receipts, completion
  time and safe failure reasons. Success means the OS/server accepted delivery;
  it does not prove a person read the message. In-app-only alerts are recorded too.
- `alert_delivery.rs` owns bounded network requests and receipt classification.
  The alert form shows Telegram token/chat-ID examples, bot setup steps and the
  direct-delivery/Webhook distinction. Message guidance lists supported template
  variables and explains that script-supplied messages take precedence; scripts
  with a Telegram Webhook JSON mode should disable it for direct plain-text sends.
  Telegram tokens accept the raw BotFather value or one leading `bot` prefix
  (including surrounding whitespace), normalized both before keychain saves and
  when sending older saved values. Malformed tokens are rejected locally with a
  credential-free message. Telegram HTTP and API failures share safe per-code
  reasons, including a bot-token hint for 404. Tests use synthetic tokens only.
  UI polls while receipts are pending; UI and daemon flush receipts before closing.
  SQLite migration v5 preserves history and gives occurrences AUTOINCREMENT IDs,
  so clearing history cannot let a late receipt overwrite a new event. Existing
  events without receipts/timeframes show Not recorded; interrupted sends show
  Unknown instead of claiming success. Repeated evaluation errors are logged once
  until the alert recovers or the error changes. Missing channel configuration is
  a failure, not a silent skip. Test/headless runs never send external messages.
- `opentern_engine::alerts`: `Alert` (price / drawn line / study plot / script),
  `Op` (crossing, up, down, greater, less), `Freq` (only once, once per bar, once per bar
  close, every time ≤ 1/s), `Watch::feed` (pure, tested). DB v4: `alerts`, `alert_log`
  (latest 2,000).
- `app/src/alerts.rs`: evaluated every frame but only fed new (value, level, bar)
  triples; price alerts work for any symbol with a price (chart or quotes), plot alerts
  need the study on the chart; line alerts follow their drawing; script alerts
  (`alert()`, `alertcondition`) fire only for alerts newer than when they were armed
  (historical events seed the deduplication state). Preserve each Pine call's
  frequency through `watcher::ScriptEvent`: once-per-bar calls use bar time,
  not dynamic message text; close-only calls wait until that bar has closed.
  Intrabar and close-only script layers are separate; a dialog-level once-per-bar
  limit combines them, and Only once queues at most one message per evaluation.
  Explicit all-frequency / non-Pine events retain message-based deduplication.
  Source reloads add a baseline without rearming already delivered bars.
  A per-alert monotonic live-bar cursor rejects late/revised historical events.
  An adjacent bar transition still delivers the observed bar's close; a gap of
  multiple fixed-length bars skips intermediate signals instead of flushing a
  notification backlog after reconnects, resumed frames or delayed evaluation.
  Older cached snapshots never move the cursor backward. This gate is shared
  by chart, off-chart and background evaluation, independently of interval.
  Synthetic Pine price-update tests cover 3m/5m bars in the shared UI/daemon path.
  Fired → log, toast (top right, 8 s), and a
  delivery thread: desktop notification + sound (`notify-rust`), webhook (JSON or text
  body; logs only the host), Telegram (bot token in the OS keychain via `keyring`,
  service `opentern`; chat id in settings `telegram_chat_id`). Nothing is sent when
  `OPENTERN_HEADLESS` is set.
- UI: Create/Edit alert dialog (Alt+A, top-bar Alert, the widget's +), Alerts widget
  (state, pause/restart, edit, delete on hover), Alerts log tab (clear log).
- **Gotcha (hover flicker):** a row that shows buttons on hover must test
  `ui.rect_contains_pointer(rect)`, not `resp.hovered()`: the button takes the
  hover, the row hides it, and it flickers every frame.
- **Gotcha:** egui's `Event::Text` carries no modifiers; type-to-search must check
  `i.modifiers` or Alt+A/Alt+T also type into symbol search. Tests must send
  `Event::ModifiersChanged` to model held keys.
- Email (Oct 2026): `lettre` over SMTP with rustls (STARTTLS, or TLS on 465);
  password in the keychain (`email-smtp-password`), server/port/login/recipient
  in settings (`email_smtp_*`, `email_to`); "Send a test email" in the dialog.
  Never tested against a real mail server.
- `opentern --daemon` and off-chart alerts: done Nov 2026 (see "Background
  alerts" above). Not yet: sound files.

## Background alerts, earnings, EXT (0.2.5, Nov 2026)
- **`opentern --daemon`** (`daemon.rs`): watches alerts with no window.
  One evaluator per workspace: the app holds `app.lock` (std file locks,
  hence `rust-version` 1.89), the daemon `alerts.lock`; the daemon checks
  `app.lock` every ~200 ms and exits when the app opens (the app waits up
  to 1.5 s for it before loading alerts); it also exits when no alert is
  active. The app spawns it on exit (own process group / detached) when
  `alerts_background` isn't "off" and an alert is active; `alerts_at_login`
  writes an XDG autostart file / LaunchAgent plist / HKCU Run value
  (macOS and Windows untested). `alerts_fired_away` counts fires for the
  app's "N alerts fired while Opentern was closed" note.
- **`watcher.rs`**: UI-free alert evaluation: a hub session per (symbol,
  tf) and the alert's study rebuilt from `Alert::study_spec` (built-in id
  or `pine:file`, inputs) via `pine_host::instance_for_file` (Pine with the
  folder's libraries, Luau/JS/TS; Python needs the app; no feeds, so
  `request.security` on other symbols is `na` there). The app uses it for
  alerts whose symbol or study isn't on the active chart. Alerts now save
  `sym` and `study_spec` (`App::fill_alert_context`, refreshed on exit).
  `Alerts::{evaluate, fire, save}` are shared by both.
- **Earnings** (`data/src/earnings.rs`): Yahoo's visualization API
  (history, but stale after mid-2025), Nasdaq's earnings-surprise (last 4
  quarters, US), Yahoo `calendarEvents` (next date), merged within 5
  days; carried in `Corporate::earnings`, drawn as E markers (upcoming
  ones placed past the last bar by time). Demo stocks get made-up ones.
- **EXT**: `Request::Open { ext }`; US stocks on Yahoo get
  `includePrePost=true`, cached as `<id>#ext`; `Chart::ext` (saved),
  shading in `draw_ext_hours`. Still `ext`.
- **Journal: shelved** (the maintainer, 2 Nov 2026: "don't want it"). The
  module is in `git stash` ("shelved: trade journal"); its glue (tab, App
  field, `Snap::Journal`, notes' trade link) was removed. Don't bring it
  back unless asked.

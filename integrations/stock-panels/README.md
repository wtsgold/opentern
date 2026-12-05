# wantotrading stock workspaces

Two independent, lazy-started local applications use the desktop's retained
webview host and have separate data directories. They are not a shared cloud
account system. Closing the desktop closes its owned services, including the
local database. Existing desktop workspaces, scripts, credentials and alerts
are not imported, moved or changed.

Pinned forks and licenses are recorded in `upstream.json`. Tick Stock Panel is
MIT; OpenStock is AGPL-3.0-only. Every installed page offers its license and a
ZIP containing the complete actual adapted sources and integration code.
Original source checkouts remain unchanged; builds use an owned detached
`wantotrading-local` worktree beside each source checkout.

Tick requires Python 3.12+ and `uv sync --frozen` in its prepared `backend`,
plus `pnpm install --frozen-lockfile --ignore-scripts` in its `frontend`.
OpenStock requires Node 24+, `npm ci --ignore-scripts` in the source checkout,
and a separately installed MongoDB executable. MongoDB is not redistributed
inside the core package or installed as a system service. Its owned process
uses loopback, database authentication and a bounded cache.

```sh
node scripts/install-stock-panel.mjs --application tick-stock-panel --source /path/to/tick/source --data-dir /path/to/workspace --python /path/to/python --build
node scripts/install-stock-panel.mjs --application openstock --source /path/to/openstock/source --data-dir /path/to/workspace --python /path/to/python --mongo /path/to/mongod --build
```

OpenStock uses our own market widgets, not TradingView scripts or iframes.
Crypto coverage is active Binance USDT spot pairs, with a 24-hour percentage
change and turnover-weighted heatmap. Stocks cover each configured market's
representative securities and show equal-area tiles with Yahoo daily changes;
they are not a full global stock-universe or market-cap heatmap. Data is shared
and cached for one minute per source/market; the page retains its last valid
result on refresh failure. Daily technicals use SMA and Wilder RSI, not user
Pine scripts. No K-line chart is included in this workspace.

The research workspace opens at `/global-research`: crypto spot (Binance,
Gate, OKX), US equities and A-shares share the desktop's read-only public data
worker, caches, resampling and rate limits. No extra data key is required.
The worker has its own cache directory, never opens the desktop user store,
and cannot change alerts, run scripts, access credentials or submit orders.
Only the authenticated research origin can request a chart/Strategy Lab handoff.

A-share discovery validates the complete Sina directory against its reported
count before publishing it; the UI displays up to 250 matches, with search for
the rest. US discovery starts with bundled constituents and supports Yahoo
symbol search, rather than claiming every US listing is preloaded.
US search results are confined to Nasdaq/NYSE/AMEX listings. Unsupported
foreign ticker suffixes are rejected instead of inheriting USD/New York metadata.
Historical OHLCV reuses the desktop Yahoo adapter; crypto uses exchange adapters.
Public snapshots may be delayed. Currency, exchange timezone, source, units
and fetch time are displayed. Failed refreshes keep the last valid result
for the same instrument/period, not the previous symbol's prices.

The original A-share engine also gets a built-in provider, selected by default
in the desktop host only when the user has no explicit selection. Volume is
converted from shares to lots; native split-adjusted prices are restored to
raw prices before import. Corporate actions supply basic event factors.
Actual quote timestamps are retained; missing turnover/timestamps remain null.
Minute bars use Beijing wallclock and explicit public-history limits (1m about
7 days, most intraday about 60 days). US/crypto backtests use the desktop lab;
A-share backtests stay in the dedicated engine with its market rules.

Free features include candles, SMA/RSI, chart/indicator and backtest entry
points, public news, available current TTM financial metrics, crypto books
and A-share five-price level-one snapshots. Proprietary tick/L2 feeds, full
point-in-time financial statements, unlimited minute history and licensed
third-party engines are not included. Missing coverage is reported, not
simulated or unlocked by changing license checks. Sina/Yahoo availability
and redistribution rights depend on their services; no central collection
or distribution server is included in this desktop integration.

In the heatmap workspace, company profiles, financial metrics, news and social scoring retain their
provider requirements. Optional keys can be entered under Data settings and
stay in this host process until exit. Empty/unconfigured sources are labelled.
OpenStock's email alerts require SMTP and a background worker; the existing
desktop alert panel remains available independently. No test sends email,
Telegram messages or exchange orders.

The desktop packaging entry point is still `scripts/package-windows.ps1`.
These optional runtimes stay outside its core ZIP. macOS/Linux source setup
is supported by the adapters, but the new workspaces have only been exercised
on Windows so far.

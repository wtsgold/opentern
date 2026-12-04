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

Company profiles, financial metrics, news and social scoring retain their
provider requirements. Optional keys can be entered under Data settings and
stay in this host process until exit. Empty/unconfigured sources are labelled.
OpenStock's email alerts require SMTP and a background worker; the existing
desktop alert panel remains available independently. No test sends email,
Telegram messages or exchange orders.

The desktop packaging entry point is still `scripts/package-windows.ps1`.
These optional runtimes stay outside its core ZIP. macOS/Linux source setup
is supported by the adapters, but the new workspaces have only been exercised
on Windows so far.

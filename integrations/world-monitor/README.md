# World Monitor in Opentern

The globe button on the right rail opens the actual World Monitor dashboard
inside the main workspace. The chart layout and alerts keep their state. World,
finance, technology, commodity, energy and positive-news variants share one local
installation. Switching away hides and retains the page and its owned host until
Opentern exits, preserving map, layers, scroll and caches. Settings temporarily
hides the child webview. Chart home on the right rail returns to charts. The
extra native top toolbar is removed; rail hints paint above the web content.

The first entry in each application session defaults to Finance. Switching views
thereafter retains the chosen variant. A shared selector above the right information
area has All, Crypto, Stocks, FX/bonds, Commodities, Macro and Other filters. It applies
to every news feed and the local voice/event readers; unrelated empty news cards
are hidden. It is outside individual cards. Headlines can match more
than one market. Filtering reuses the original feed, not another request. English
panel headings receive Chinese alongside the original using a local catalog.
The header's personal social credit links to the fork owner's GitHub; upstream
licenses, source downloads and copyright attribution remain intact.

World Monitor is an independent **AGPL-3.0-only** application, not MIT-licensed
Opentern code. Its license is included here. `upstream.json` pins its source.
The local JavaScript/CSS are AGPL-3.0-only as well. No upstream application source is copied
into the Rust program: a local HTTP process serves its compiled application.
Source archives remain available from the local host. Keep its branding and
source notices; this is a local integration, not the official World Monitor site.

## Local installation

Use Node.js 24+ and the pinned upstream revision:

```sh
git clone https://github.com/koala73/worldmonitor.git /path/to/worldmonitor
git -C /path/to/worldmonitor checkout <revision-from-upstream.json>
cd /path/to/worldmonitor
npm ci
cd /path/to/opentern
node scripts/install-world-monitor.mjs --source /path/to/worldmonitor --data-dir /path/to/workspace --build
```

The installer keeps a portable Node executable, a host script, the license,
source archive and a local runtime manifest under
`<workspace>/integrations/world-monitor`. The full upstream source and its
dependencies remain in the selected checkout. These are user-owned files outside
Opentern's source tree and are preserved by ordinary application updates. Another
prepared installation can be selected in the panel if needed.

The frontend is built with analytics disabled and without a Sentry DSN. It uses
the upstream local API service with public-cloud fallback. Only loopback is
listened on; a per-session HttpOnly cookie, host/origin validation and a separate
API token protect it. Same-origin fetches that omit cookies use a host nonce;
it is never attached to other origins. Web content has no native filesystem, shell, keychain or
Opentern command bridge. Local administration endpoints are not exposed.

This local interface removes hosted sign-in, subscription promotion, the floating
Analyst launcher and locked placeholders. Clerk/banner initialization is disabled
and hosted-only default panels are omitted. It does not claim premium entitlements
or bypass provider authentication. Advanced tools need independent implementations.

Native embedding is supported on Windows (WebView2) and macOS (WKWebView).
The Opentern application package stays independent of this optional installation.

## Local controls and data

- Top-right language: English, Simplified/Traditional Chinese, changing menus,
  controls and local UI, with a persisted explicit choice. Other upstream languages
  remain in Settings. Source names, symbols and original text remain intact.
- Bottom-right Translate / Show original on news, briefs and airport advisories.
  Only clicking sends that selected public text to MyMemory; nothing is uploaded
  automatically. Original links/citations are retained. No key/account is required,
  but anonymous daily quotas apply. Calls coalesce/cache in memory by text and
  language pair, bound input to 2,000 UTF-8 bytes and provider segments below 500
  bytes. Errors and quota exhaustion are never presented as translated content.
  API: https://mymemory.translated.net/doc/spec.php .
- Shipping chokepoints and Airport delays lead the left map layer list in every
  variant, including SVG. Existing toggles control the map. Details opens alongside
  it; location clicks center the map. Data setters feed the same observations to it.
- Shipping uses the daily CC BY 4.0 dataset of 13 chokepoints at
  https://www.worldmonitor.app/data/v1/chokepoints/latest.json , with attribution,
  original times, risk, congestion, flow/baseline and available 24-hour transits.
  Scores and flow reductions do not confirm operational closure. Missing daily
  AIS counts stay unknown, independently of historical flow availability.
- US aviation uses official https://nasstatus.faa.gov/api/airport-events ; preserve
  event times, conditions and source, exclude expired/future events, and never call
  a conditional aircraft restriction a whole-airport closure. International airports
  come from upstream explicit coverage, with covered/unknown totals and source times.
  Missing or stale coverage never implies normal worldwide operations.
- Iran-area tankers use bounded AIS snapshots for Hormuz, western Persian Gulf and
  Gulf of Oman, optionally a direct AISStream subscription with the user's own key.
  Keep positions under 15 minutes old, tanker types 80–89, deduplicate MMSI, and
  count speed <=0.5 knots separately from unknown speed. Empty samples are unknown,
  not zero ships; slow-moving does not confirm anchorage, obstruction or a full
  regional inventory. Direct keys stay in the owned local process, go server-side
  only to `wss://stream.aisstream.io/v0/stream`, never persist or enter logs/source,
  and clear when Opentern exits. The form clears its password field. AISStream
  announces shutdown on **31 December 2026**, requiring a replacement provider then:
  https://aisstream.io/documentation.html . No real authenticated stream was tested.

## Local monitoring panels

Three standard, resizable panels live in the right information grid: Whale flows,
Market voices and Polymarket events. Settings and watchlists remain local. Provider
keys are opt-in, memory-only, cleared on disconnect/exit and never returned by the
HTTP API, written to disk, or included in source archives.

Panels poll automatically every 30 seconds while the page is active, including
offscreen panels. Provider caches and quota intervals still apply. Unchanged data
does not replace the cards. New record IDs receive a themed NEW tag/count; clicking
or reading at least half a visible card for 1.2 seconds acknowledges it. A bounded
local read state preserves that acknowledgement across refresh/restart.
Source buttons, icons and cards use the upstream theme's text/accent/border colors.

The local Focus editor is available without an account: countries, neighbours and
date windows filter already available local data, with normal per-panel scope
notices. This changes only the client-side personal filter. Hosted team publishing,
provider authentication and remote data permissions remain independent.

- Stationary ships is a left map layer with projected map icons, clustered counts
  and details. It needs at least three distinct fresh AIS reports, speed <=0.5kn,
  a bounded radius (default 250m), and continuous duration (default 30 minutes).
  A gap over ten minutes or movement resets accumulation. Re-reading cached points
  does not advance it. Session-only history and limited regional AIS coverage do
  not establish anchorage, a blocked route, or a global vessel census.
  A selectable Fintraffic Digitraffic source provides fresh open AIS positions in
  Finland/Baltic waters (CC BY 4.0), including names and navigation status. The map
  separately labels low-speed AIS-reported anchorage/mooring immediately and
  locally observed continuous dwell. Reported status never invents a duration.
  Red SVG icons use the same 10px type scale as the layer controls. Iranian coverage
  is kept separate; no fresh covered source means unknown, never another region's
  ships or zero activity. Global Fishing Watch's Events API is an additional open
  historical-event option requiring an independently obtained API token and subject
  to its non-commercial terms, not a keyless realtime Hormuz feed.
- Whale flows covers BTC, ETH and Ethereum's actual USDT/USDC contract addresses.
  Public mode uses Blockchain.com's unconfirmed BTC stream (gross outputs include
  change) and Blockscout's latest 50 observations per ETH/token endpoint each minute.
  These are capped samples, not complete global chain flows. Exchange directions
  require structured provider ownership or explicit user labels; unknown stays
  unknown, mint/burn and internal/inter-exchange transfers stay separate. Optional
  Whale Alert subscriptions use the user's own quota. Source windows, missing
  coverage and attributed sample totals are shown. Public 429s halt the remaining
  batch and honor a bounded cooldown.
- Market voices includes editable tech/finance/CEO/government/Fed groups. The
  top-20 company ranking refreshes every six hours; CEO/account metadata is a dated
  starter list. New companies have unconfirmed accounts until reviewed. Applying
  the latest top-20 list is explicit; no silent overwriting of custom watchlists.
  Own-key X API reads at most 10 posts per rotating batch every two minutes, checks
  actual authors and pins numeric account IDs. Pagination means partial coverage.
  Media mentions are clearly secondary sources. Keyword tags are not evidence of
  causal market impact. Original posts require an independently authorized X key.
- Polymarket uses the public Gamma API, top 50 active events by 24h volume, cached
  for two minutes. Up to 20 locally saved favorites are queried independently even
  outside that top 50; closed favorites remain identified. Missing prices remain
  unknown. Percentage-point moves, liquidity, source times, stale readings and
  adjacent-refresh large moves are labeled. It never connects a wallet or trades.

Primary API documentation: https://developer.whale-alert.io/api-account/documentation,
https://www.blockchain.com/explorer/api/api_websocket,
https://eth.blockscout.com/api-docs,
https://docs.x.com/x-api/posts/search/introduction,
https://docs.polymarket.com/market-data/discover-markets .

Transport requests coalesce/cache for two minutes, bound response sizes/timeouts
and disclose independent failures. Tests use synthetic fixtures, with separate
live smoke checks. The complete source ZIP is under About this local version at
the page bottom. `local-build.mjs` adapts ten pinned files and one local panel
component using Vite transforms; builds stage before replacing the served assets;
the upstream checkout remains clean. Exact anchors/stale-build checks fail closed.
The archive contains actual adapted files at upstream paths, plus the complete
host/extension/build sources under `opentern-integration/`. Rebuild extracted adapted
sources with `npm ci` and normal upstream frontend/sidecar build commands; run the
host files together with a runtime JSON specifying the build root and loopback port.
Use the documented Opentern installer with a clean pinned checkout for updates.

# World Monitor in Opentern

The globe button on the right rail opens the actual World Monitor dashboard
inside the main workspace. The chart layout and alerts keep their state. World,
finance, technology, commodity, energy and positive-news variants share one local
installation. Switching away hides and retains the page and its owned host until
Opentern exits, preserving map, layers, scroll and caches. Settings temporarily
hides the child webview. Chart home on the right rail returns to charts. The
extra native top toolbar is removed; rail hints paint above the web content.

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

Transport requests coalesce/cache for two minutes, bound response sizes/timeouts
and disclose independent failures. Tests use synthetic fixtures, with separate
live smoke checks. The complete source ZIP is under About this local version at
the page bottom. `local-build.mjs` adapts six pinned files using Vite transforms;
the upstream checkout remains clean. Exact anchors/stale-build checks fail closed.
The archive contains actual adapted files at upstream paths, plus the complete
host/extension/build sources under `opentern-integration/`. Rebuild extracted adapted
sources with `npm ci` and normal upstream frontend/sidecar build commands; run the
host files together with a runtime JSON specifying the build root and loopback port.
Use the documented Opentern installer with a clean pinned checkout for updates.

# World Monitor in Opentern

The globe button on the right rail opens the actual World Monitor dashboard
inside the main workspace. The chart layout and alerts keep their state. World,
finance, technology, commodity, energy and positive-news variants share one local
installation. Closing the panel releases the webview and stops its owned local
host; opening settings or a native popup temporarily hides the child webview.

World Monitor is an independent **AGPL-3.0-only** application, not MIT-licensed
Opentern code. Its license is included here. `upstream.json` pins its source.
`server.mjs` is AGPL-3.0-only as well. No upstream application source is copied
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

News and other public data work without Opentern credentials. Some upstream
datasets need a World Monitor account, provider keys or upstream infrastructure;
those panels retain their unavailable/error state. Local hosting does not make
paid or unavailable datasets available.

Native embedding is supported on Windows (WebView2) and macOS (WKWebView).
The Opentern application package stays independent of this optional installation.

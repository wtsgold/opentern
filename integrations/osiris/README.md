# Local OSIRIS integration

OSIRIS is a separate MIT-licensed application from
https://github.com/simplifaisoul/osiris . The binoculars entry on Opentern's right
rail opens it in an independent native webview, retaining its page and owned local
host on switches until app exit. World Monitor, charts and alerts retain their own
state. No native filesystem, keychain or command bridge is exposed to web content.

Use Node.js 24+ and the revision pinned in `upstream.json`:

```sh
git clone https://github.com/simplifaisoul/osiris.git /path/to/osiris/source
git -C /path/to/osiris/source checkout <pinned-revision>
cd /path/to/osiris/source
npm ci --ignore-scripts --no-audit --no-fund
cd /path/to/opentern
node scripts/install-osiris.mjs --source /path/to/osiris/source --data-dir /path/to/workspace --build
```

The installer creates an owned detached worktree beside the original checkout,
leaving that checkout unchanged. Dependencies may be shared through a directory
link. The prepared source, dependencies and build stay outside Opentern's repo.
`<workspace>/integrations/osiris/runtime.json` records the build root, portable Node,
license, pinned revision, local host hashes and loopback port. Re-running without
`--build` refreshes the integration files while preserving application data.

Local adaptations are reproducible in the installer and `prepare-routes.mjs`:

- Next route helper exports move into sibling implementation modules. Route files
  expose only supported handlers/config; static, dynamic and test imports keep the
  helper implementations. Type checking remains enabled.
- Use normal webpack production output with external installed dependencies.
  Register `/dashboard` as a root-page rewrite for the shared native host contract.
- Load the core map dependency with the entry, and defer initial feed/catalog
  requests until the map is ready. Slow providers cannot occupy every connection
  before the map's worker/chunks load on a cold start. Other tools remain lazy.
- Use OpenFreeMap's public Dark style instead of requiring a private tile server.
  Preserve its OpenStreetMap/OpenMapTiles/OpenFreeMap attribution.
- Disable the upstream analytics middleware and Next telemetry. Disable shared
  hosted geocoding by default; existing public fallback search remains available.
- Add local source/license information. Preserve original branding and copyright.

The HTTP host validates loopback Host and same Origin, authenticates every resource
with a session-only HttpOnly/SameSite cookie, and exposes no native app commands.
Scanner, GitHub webhook, SDK and MCP HTTP endpoints are disabled in this integration.
The application has no inherited scanner/webhook/private-basemap configuration.
Runtime logs go to stderr so the native startup channel contains only its ready
record. Data caches stay under the prepared root on the selected drive.

Dataset coverage varies by source. OSIRIS's maritime port/chokepoint reference data
is not live ship positioning or a replacement for AIS around Iran. Some optional
tools require independent services, and public feeds can fail or be rate limited.
This integration does not configure paid providers, send Telegram messages, connect
wallets, execute trades or run reconnaissance scans on the user's behalf.

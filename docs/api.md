# ReleaseGap API

Alpha API reference. Use with ordinary Playwright tests; no runner integration or cloud account is required.

## API

```ts
const run = await releaseGap.start({
  from: 'http://127.0.0.1:4101',
  to: 'http://127.0.0.1:4102',
  assets: { retain: [/^\/assets\/[a-z0-9-]+-[a-f0-9]{12}\.js$/] },
  timeoutMs: 30000,
  maxRecords: 2000,
});
```

- **from / to**: distinct already-running HTTP origins on literal
  `127.0.0.1` or `[::1]`, with an explicit non-default port. No hostnames,
  credentials, extra paths, fragments, query strings, or remote targets.
  The harness does not launch or stop your upstreams. The full browser origin
  always uses a randomized port on `127.0.0.1`.
- **assets.retain** (optional): explicit regular expressions for immutable,
  content-addressed **asset paths**, not API routes. Default is no fallback.
  On a bodyless GET or HEAD in phase `to`, only if the new build returns 404 or
  410 for a matching path, try the old build once. Both attempts are captured.
  The old upstream must remain running. A previously unloaded lazy chunk may
  be retained; the harness never deliberately retries a mutation or a request
  carrying a body. Do not allowlist an application route merely because it
  happens to end in `.js`. GET itself is not a guarantee of side-effect freedom.
  The new release takes precedence when both contain an asset. A miss on both
  remains a miss. A SPA catch-all returning 200 HTML for a missing JavaScript
  asset is not a 404/410; no fallback is triggered, and app assertions must
  identify the failure.
- **timeoutMs**: total request budget in milliseconds, 100–300000, default
  30000. Includes fallback.
- **maxRecords**: per-collection evidence bound (requests, events, errors),
  1–100000, default 2000. Overflow is explicit and makes evidence unknown.
- **run.origin**: stable browser-visible loopback origin.
- **run.phase**: current release (`from` or `to`).
- **run.switchTo(version)**: synchronous and explicit. New requests route to
  the new phase; existing streams stay pinned to their starting phase. Calling
  it again with the same version is harmless. Rollback to the starting release
  is supported as a routing transition; this does not undo database changes.
- **run.evidence()**: detached JSON-compatible snapshot of phase, request IDs,
  opaque per-run path digests, attempt release/role/status, elapsed times,
  transport errors, phase-transition events, pending count, full downstream
  responses grouped by their starting phase (including retained assets), and
  truncation.
- **run.assertHealthy()**: throws when transport evidence is inconclusive.
- **run.acknowledgeClientAbort(id, retryId)**: optionally acknowledge one
  explicitly reviewed browser-canceled bodyless GET/HEAD if a subsequently started, completed
  2xx/3xx retry matched the exact request target (including query), method and
  phase. It retains both the canceled request and acknowledgment ID. It cannot
  hide upstream timeout, stream, connection, redirect or other harness errors.
  Only use this after checking the actual application end state and confirming
  the browser intentionally retried. The matching metadata does not prove that
  two requests came from the same tab, session, or identical request headers.
  Check your browser trace where necessary. Do not bulk-acknowledge arbitrary
  cancellations based solely on a green assertion.
- **run.close()**: idempotent promise; terminates this run's listener, sockets
  and pending upstream requests. You still own and stop the two app servers.

### Routing and evidence

The browser sees one origin across versions (including cookies and
local/session storage). Cookie headers are forwarded without domain rewriting; applications
with hardcoded host, port, or cookie domains may need local test configuration.
Requests preserve ordinary headers and bodies; hop-by-hop
headers and caller-provided forwarding headers are removed, and the upstream
receives the browser-visible Host / X-Forwarded-Host so framework Origin checks
can work. Absolute upstream redirects back to either configured release are
rewritten to the rehearsal origin; relative redirects remain relative. External
absolute redirects and response Refresh headers are rejected explicitly rather
than followed silently.

A 404 or 500 from your app is **not** a proxy error. A successful HTTP exchange
may still be a serious app malfunction. The evidence distinguishes:

| Condition | Meaning |
| --- | --- |
| `outcome: "observed"` | Completed HTTP responses in both phases, no pending requests or unacknowledged harness errors, no truncated evidence. Does **not** mean app success. |
| `outcome: "unknown"` | A phase was not exercised, a request is pending, evidence was truncated, or an unacknowledged harness failure occurred. |
| App assertion failed | The observed behavior did not satisfy your test contract; inspect the application and the local trace. |

Browser navigation can intentionally cancel requests. The default conservative
behavior is to treat cancellation as unknown. The explicit matched-retry
acknowledgment exists for that specific case. Missing, speculative or
unobserved retries remain unknown. A successful retry does not prove that your
application handled earlier cancellation correctly; use domain assertions.

Reports omit raw paths and query strings (only a keyed per-run path digest),
headers, request/response bodies, cookies and credentials. The digest is
correlation-only, not an anonymous universal identifier. It intentionally does
not correlate across runs. The caller is responsible for safely storing any
additional Playwright trace, screenshot or console log, which may include
secrets.

## Current scope and limits

This is local, trusted-test tooling, **not a network sandbox or production
reverse proxy**. Use only synthetic data and local upstreams you own. The
library refuses arbitrary destination origins, HTTP CONNECT and protocol
upgrades, but browser JS, HTML, images, iframes, app backends and workers may
perform their own networking. It cannot prevent that. Configure an appropriate
isolated test environment and block external application traffic if needed.

This alpha speaks ordinary HTTP/1.1 only. TLS, HTTP/2, WebSockets, production
CDN routing, service worker/cache strategies, multi-instance rollout,
database migrations, live calls, payment correctness and cross-browser
behavior are not certified by this tool. It does not replay real traffic,
copy production records, expose a listener on the public network, automate
deployment or make changes to an app. Redirect/body URL rewriting beyond
ordinary Location headers is not provided, so applications with hardcoded
upstream origins may need a local test configuration.

Playwright integration has been tested with Chromium. The core Node tests
verify request/response handling, redaction, loopback invariants, routing,
retention and failure states. Windows/macOS, Firefox, and WebKit are not yet
claimed tested.

See [CONTRIBUTING.md](../CONTRIBUTING.md) for what needs real maintainer feedback and
[SECURITY.md](../SECURITY.md) for boundaries.

## Design principle

A tool should never turn missing evidence into a passing result. Keep the
transport observation honest, assert the actual user experience independently,
and make the broken and repaired cases reproducible.

Released under the MIT license. The 0.1 alpha API may change.

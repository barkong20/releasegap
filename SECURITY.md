# Security and privacy scope

ReleaseGap processes requests and responses on a local, developer-owned test
machine. The first alpha accepts two distinct literal loopback HTTP origins and
binds a random port on 127.0.0.1. It rejects malformed request targets and
client-supplied incorrect Host, strips forwarding and hop-by-hop headers,
and blocks external absolute redirects, CONNECT and protocol upgrades.

It is **not a security boundary against untrusted app code or users**.
Processes on the same host can access loopback ports. App browsers and
upstreams can independently make outbound requests; this library does not
restrict filesystem access or network access outside its own transport.
Use isolated synthetic test fixtures. Do not route real credentials, customer
records, production services, or untrusted software through it. Do not use
a broad retention expression: explicit immutable asset paths only.

The default report stores no raw path/query, request or response body,
header, cookie or credential values. Opaque per-run keyed path digests can
still reveal repetition within a run. Other tooling, particularly screenshots
and Playwright traces, can contain sensitive data. Inspect them before
sharing.

Known limits: plain HTTP/1.1, no websocket/CONNECT or arbitrary upstream
routing. Client-cancelled requests remain evidence errors unless explicitly
paired by the caller with an exact successful retry; upstream errors are
never acknowledged this way.

For a suspected vulnerability, use GitHub private vulnerability reporting if
available on the repository. If it is not available, contact the maintainer
privately through the GitHub profile. Please do not publish exploit details or
include credentials or real records in a reproduction.

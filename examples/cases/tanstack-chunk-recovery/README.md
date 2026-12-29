# Case 01 · Lazy route fails after a deploy

[Reported issue: TanStack Router #7633](https://github.com/TanStack/router/issues/7633) ·
[Proposed classifier change in PR #7653](https://github.com/TanStack/router/pull/7653)

A real historical library combination, independently reproduced in a minimal app.
TanStack Router **1.167.1**, Rspack **1.7.3**, React **19.2.3**. The original
reported application is not used. Four distinct production builds contain
different content-hashed lazy routes.

## Reproduce

From this directory, after running `npm ci && npm run build` in the ReleaseGap
repository root:

```sh
npm ci --ignore-scripts
npx playwright install chromium
npm run build
npm test                  # independent baseline
npm test -- --core        # actual ReleaseGap integration
```

Use Node 22.12+ and an installed Playwright-compatible Chromium. To use your
own browser executable, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chromium`.
Results and screenshots from your run go to `evidence/runs/`.

The baseline is an independently implemented minimal same-origin switch. The
core mode uses the ReleaseGap API. Both modes test actual generated bundles
and the actual browser's import failure.

## Verified outcome

| Scenario | Expected observation |
| --- | --- |
| Fresh A and B | Lazy routes load successfully in each independently |
| Stale A → B, old assets missing | Real 404 and Rspack `ChunkLoadError`; Settings inaccessible |
| Local proposed classifier patch | Same missing chunk triggers recovery, then Settings B loads |
| Explicit immutable retention | New build returns 404, old build returns 200; Settings A loads without refreshing |

**Independent baseline:** 4/4 expected outcomes. **ReleaseGap:** 15/15 across
three full runs. All nine cross-release scenarios had observed transport with
zero unacknowledged harness errors. Fresh same-release controls intentionally
have no cross-release proof and correctly report unknown transport in core mode.
The stale application's failure is an expected negative control, not an app pass.

The local bundler loader applies the reporter-proposed `ChunkLoadError`
classification in-memory. It neither changes installed dependency sources
on disk nor claims this is an accepted or current upstream fix. During recovery,
Chromium can cancel redundant GET document navigations. The script checks the
actual browser end state, verifies a successful exact retry, then explicitly
acknowledges only eligible canceled requests; evidence retains both attempts.
See [result.json](evidence/verified/result.json) (one captured final run) and
[baseline-result.json](evidence/verified/baseline-result.json).

| Original stale failure | Reload recovery | Retained old chunk |
| --- | --- | --- |
| ![Stale route error](evidence/verified/stale-after.png) | ![Recovered release B settings](evidence/verified/fixed-after.png) | ![Retained release A settings](evidence/verified/retain-after.png) |

The screenshots are captured browser UI; the evidence is from local synthetic
fixtures. No production CDN, customer data, real app service, WebSocket, or
data persistence claim. Historical versions are test-only.

## Newer Router cross-check

The same mechanism also reproduced with the stable Router versions available
at the time of validation: **@tanstack/react-router 1.172.1 and
@tanstack/router-core 1.173.1**, still using the report's Rspack 1.7.3 and
Chromium. Two full ReleaseGap runs reproduced all 10 expected outcomes (six
cross-release observations; zero unacknowledged harness errors). The proposed
local classifier change and asset-retention controls behaved as expected.
See [open upstream PR #8277](https://github.com/TanStack/router/pull/8277) for
ongoing related work; this is not an assertion that an upstream fix was released.

The fixture is shared, not duplicated. A separate [package profile](current-profile/package.json)
is pinned with its own lockfile. After installing a compatible browser and
building ReleaseGap, run:

```sh
npm run test:current
```

The script uses a temporary checkout of the fixture and a separate dependency
installation; the historical pin is unchanged. Captured results:
[run 1](evidence/verified/current/run-1.json) and [run 2](evidence/verified/current/run-2.json).
This does not establish behavior with current Rspack, Safari, arbitrary
framework versions, or any production deployment.

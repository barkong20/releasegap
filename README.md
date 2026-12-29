<p align="center">
  <img src="docs/assets/hero.svg" alt="ReleaseGap — test the deploy, not just the build" width="880">
</p>

# ReleaseGap

Test what happens to an **already-open browser tab** when you deploy a new version of your app.

Two fresh builds can both pass CI while a customer who opened the previous release hits a missing chunk, loses a draft, or can no longer submit a form. ReleaseGap runs both versions behind one local browser origin. Switch the release mid-test, keep the same tab, and assert what the user actually experiences.

**Local · TypeScript · Playwright-compatible · Zero runtime dependencies · MIT**

[Interactive demo](https://barkong20.github.io/releasegap/) · [Alpha release](https://github.com/barkong20/releasegap/releases/tag/v0.1.0-alpha.0)

## Quickstart

Node.js 22.12+ and two independently built versions of your app.

Install the alpha release tarball once attached to the [GitHub release](https://github.com/barkong20/releasegap/releases/tag/v0.1.0-alpha.0):

```sh
npm install --save-dev https://github.com/barkong20/releasegap/releases/download/v0.1.0-alpha.0/releasegap-0.1.0-alpha.0.tgz
```

When the npm registry release is available, use `npm install --save-dev releasegap@0.1.0-alpha.0` instead. The alpha is for local test environments only.

```ts
import { test, expect } from '@playwright/test';
import { releaseGap } from 'releasegap';

test('save an existing draft across a release', async ({ page }) => {
  const run = await releaseGap.start({
    from: 'http://127.0.0.1:4101', // previous build
    to: 'http://127.0.0.1:4102',   // candidate build
  });

  try {
    await page.goto(run.origin);
    await page.getByRole('textbox', { name: 'Notes' }).fill('Draft');

    run.switchTo('to');

    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved')).toBeVisible();
    // Assert the persisted value and write count in your test store.

    await expect.poll(() => run.evidence().pending).toBe(0);
    run.assertHealthy();
  } finally {
    await run.close();
  }
});
```

That's the entire integration. You own the two app servers and the user-facing assertions. ReleaseGap owns the same-origin routing, transition and transport report. `assertHealthy()` proves enough transport was observed; it never turns a green HTTP response into a claim that the app passed.

No registry access yet? Clone this repository, run `npm ci && npm run build && npm pack`, then install the generated tarball into your test project.

## What it catches

| Test | Fresh release | Existing tab across deploy |
| --- | --- | --- |
| Lazy-loaded route | Loads | Missing old JavaScript chunk |
| In-progress form | Submits | A reload may discard draft state |
| Old-version action | Works | New backend may reject or mishandle it |
| Same-origin cookies and navigation | Works | Version transitions can expose integration assumptions |

The first alpha provides deterministic A/B switching, opt-in retained immutable assets, request evidence, and explicit inconclusive states. App-specific checks remain normal Playwright assertions.

## Evidence, not a mock

Two runnable browser regression cases are included. Each uses independently built artifacts and real Chromium; both include deliberately failing app controls.

| Case | Verified result |
| --- | --- |
| [TanStack Router / Rspack](https://github.com/barkong20/releasegap/blob/v0.1.0-alpha.0/examples/cases/tanstack-chunk-recovery/README.md) | Historical pinned-version [issue #7633](https://github.com/TanStack/router/issues/7633): actual `ChunkLoadError` after the switch; recovery and retention controls work. Also reproduced with Router 1.172.1/core 1.173.1, retaining Rspack 1.7.3. |
| [Vite / unsaved draft](https://github.com/barkong20/releasegap/blob/main/examples/cases/overlay-recovery/README.md) | Fictional reproduction inspired by [Rakazo #1532](https://github.com/elie222/rakazo/issues/1532): a missing chunk causes reload and lost draft; local one-shot recovery and retention preserve it. Maintained fixture uses patched Vite 7.3.8; all four controls reverified. |

[Actual browser proof](https://github.com/barkong20/releasegap/blob/v0.1.0-alpha.0/docs/assets/browser-proof.png) · [API reference](docs/api.md) · [Reproduce the cases](https://github.com/barkong20/releasegap/blob/main/examples/cases/README.md)

These cases do not establish production/CDN correctness, current upstream bug status, external adoption, or compatibility with every app. The Vite case reproduces the reported mechanism, not the upstream app.

## Retain old assets deliberately

Host or CDN mitigations are part of what you may want to compare. This optional policy tries the currently active release first, then the old release only after an explicit immutable path returns 404 or 410.

```ts
const run = await releaseGap.start({
  from: 'http://127.0.0.1:4101',
  to: 'http://127.0.0.1:4102',
  assets: { retain: [/^\/assets\/settings-[a-f0-9]{12}\.js$/] },
});
```

Retention only applies to bodyless GET/HEAD. Mutation requests are never deliberately replayed. Keep old release servers running and allowlist only actual content-addressed files, not APIs. A 200 SPA fallback is not an asset miss.

## Local development

```sh
npm ci --ignore-scripts
npm test
npx playwright install chromium
npm run test:browser
npm run test:package
```

The core suite has Node integration tests, real-browser tests and an offline package-install smoke test. [Contributing](CONTRIBUTING.md) explains how to provide a useful reproducible regression.

## Boundaries

ReleaseGap is trusted local test tooling, not a sandbox, production proxy or deployment service. It accepts only explicit loopback HTTP origins; no paid service, model API, account, data collection or upload is required. Default reports exclude raw URLs, queries, headers, bodies, cookies and credentials. The browser and app can independently make network requests; use an isolated fixture and synthetic data.

The alpha supports HTTP/1.1 and has verified Chromium browser coverage. WebSockets, TLS, production CDN, service worker behavior, live payment/call behavior and database migration guarantees are outside the validated scope. See [Security](SECURITY.md) and the [API reference](docs/api.md) for details.

MIT licensed. Developed with AI assistance, with test and evidence review; no assertion of human-only authorship. Technical feedback and real bug reproductions are welcome.

# Contributing

ReleaseGap is an early alpha looking for meaningful developer feedback.
The most useful contributions are reproducible deploy regressions, practical
integration examples, and improvements tested against independent real builds.

## Start locally

```sh
npm ci --ignore-scripts
npm test
npx playwright install chromium
npm run test:browser
npm run test:package
```

Start with a small issue for a proposed API change or new framework case. Include
the exact framework/version, the previous and candidate builds, the stale-tab
action and what the user should experience. Add a fresh-load control plus a
negative and corrected cross-release control.

Please keep runtime dependencies minimal, test artifacts synthetic, and
reports free of private code and personal data. No credentials or production
records should be used. A green test must reflect the behavior it claims to
prove. Failed or inconclusive outcomes should remain visible.

## Useful areas to investigate

- Actual historical regressions not yet covered by the two example cases.
- A verified app-specific assertion for exactly-once writes under deployment
  using isolated synthetic state.
- Reproducibility on supported Node versions and other operating systems.
- Safer evidence correlation that never stores raw request values.
- A measured comparison of integration complexity versus an ordinary local
  Playwright proxy.

If a framework already solves the problem, demonstrate and document that
rather than creating a redundant implementation. Please disclose substantial
AI assistance in contributions; review generated code, test it, and verify that
you have the right to contribute it. All contributions must have genuine
technical value. No artificial activity to create metrics.

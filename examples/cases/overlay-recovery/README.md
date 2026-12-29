# Case 02 · Reload loses unsaved work

[Reported mechanism: Rakazo #1532](https://github.com/elie222/rakazo/issues/1532) ·
[Related recovery change #1543](https://github.com/elie222/rakazo/pull/1543) ·
[Vite load-error handling](https://vite.dev/guide/build.html#load-error-handling)

An original, fictional Vite app with a read-only settings overlay and an unsaved
draft. **Mechanism reproduction, not a run of the Rakazo app**. Four distinct
Vite 7.3.8 production builds and a real missing hashed chunk reproduce
`vite:preloadError`; the negative path reloads the app, while the positive app
control implements one-shot recovery.

## Reproduce

From this directory, after running `npm ci && npm run build` in the ReleaseGap
repository root:

```sh
npm ci --ignore-scripts
npx playwright install chromium
npm run build
npm test
```

Use Node 22.12+ and an installed Playwright-compatible Chromium. To use your
own browser executable, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chromium`.
Your generated reports go to `evidence/runs/`. The verifier imports the root
checkout's compiled ReleaseGap entry; override with `RELEASEGAP_ENTRY` if needed.

## Verified outcome

| Scenario | Expected observation |
| --- | --- |
| Fresh B | Overlay opens, typed draft remains |
| Stale A → B, automatic reload | Actual old-chunk 404; reload loses both draft and overlay |
| Local one-shot recovery | Same 404; reload restores draft and requested read-only overlay |
| Explicit immutable retention | Missing chunk served by old release; both survive with no reload |

All four expected negative/positive application outcomes were independently
observed using actual Chromium and ReleaseGap, with zero harness errors in
the retained final evidence. The test also verifies the recovery action is
one-shot: a later manual refresh does not reopen the overlay. Intentionally
negative app cases are not counted as application passes.

[Browser report (Vite 7.3.8)](evidence/verified/vite-7.3.8/results.json)

| Draft before deployment | Lost after reload | Correct recovery |
| --- | --- | --- |
| ![Unsaved draft](evidence/verified/vite-7.3.8/stale-broken-before.png) | ![Draft lost](evidence/verified/vite-7.3.8/stale-broken-after.png) | ![Draft and overlay restored](evidence/verified/vite-7.3.8/stale-fixed-after.png) |

The screenshots and report use only fictional local data. Draft preservation
is an additional hypothetical app contract; this is not a claim about arbitrary
unsaved fields in the upstream report. Production CDN, service workers, real
transactions, original app behavior and storage failure modes were not tested.

The first alpha used Vite 7.2.2; [its original recorded evidence](evidence/verified/results.json) is retained unmodified for reproducibility. The fixture was upgraded to the patched Vite 7.3.8 line on main and all four outcomes were retested. The historical screenshots beside this original report remain separate from the current-version captures.

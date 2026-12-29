# Deployment regression cases

Each case is a separate locked test project. Run from the repository root:
`npm ci && npm run build`. Then enter a case directory and follow its README.

- [TanStack / Rspack lazy-route recovery](tanstack-chunk-recovery/README.md): reproduces a documented historical failure with the exact reported pinned library versions.
- [Vite draft and overlay recovery](overlay-recovery/README.md): independently reproduces the mechanism of a documented missing-chunk auto-reload using an original fictional app.

The checked-in `evidence/verified/` captures come from real local browser
runs with synthetic data. Generated evidence goes into ignored
`evidence/runs/`. No generated third-party bundles are committed. Failed app
controls are deliberately reproduced; a case script passing means all its
expected outcomes matched. Historical library versions are for test
reproduction only, not production use.

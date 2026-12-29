# Third-party software

ReleaseGap's runtime has no third-party npm dependencies. The package includes
its own TypeScript source and compiled output. Tests and example reproductions
install separately pinned development dependencies through their own lockfiles;
no dependency source, vendored binary, `node_modules`, or generated framework
bundle is intentionally distributed in this repository or package.

The reviewed lockfiles record permissive licenses:

- Core development dependencies: MIT, Apache-2.0.
- TanStack/Rspack reproduction: MIT, Apache-2.0, 0BSD and Unlicense.
- Vite overlay fixture: MIT, Apache-2.0, BSD-3-Clause and ISC.

Those packages remain governed by their respective licenses; refer to the
installed packages and registry metadata for their full terms and notices.
The MIT license here applies to ReleaseGap's original implementation and
original fixtures, not to third-party code. The reproduction documents link to
upstream issue reports and proposed fixes. The historical local classifier
loader implements a small reported behavior change for validation rather than
redistributing patched dependency sources.

The browser screenshots are original captures of fictional local test apps.
No production UI, user records or third-party product screenshots are included.

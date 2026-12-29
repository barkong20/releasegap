# Release checklist

## Initial alpha (maintainer controlled)

- Confirm repo ownership, intended public repository name and exact case of
  the repository URL in package.json; verify package-name availability.
- Confirm source/lockfiles and MIT license; omit private code, credentials,
  generated dependency bundles, local machine paths and all customer data.
- Run the core, package-install and both historical case tests. Review the
  prepublication pack manifest against intended files.
- Review the actual rendered README and the static docs/index.html preview.
- Commit the reviewed source to the intended repository using the maintainer's
  normal signing workflow. Verify the pushed commit, public audience and CI.
- Create tag v0.1.0-alpha.0 and the matching GitHub prerelease. Attach the
  releasegap-0.1.0-alpha.0.tgz packed from that exact source. Verify the actual
  download link and install it into a clean project.
- Publish to npm only as separately authorized and while authenticated under
  the owner-approved account. Use the alpha dist tag, not latest. Confirm
  the registry metadata, artifact and exact-version install before advertising
  registry availability. If npm authentication is unavailable, the GitHub
  tarball is a sufficient first release.
- Verify public Pages/website URL before sharing. Do not claim it is live if
  Pages setup is still pending.

## Future alpha releases

The release workflow is intentionally manual, not triggered by tag pushes or
ordinary commits. Configure GitHub's npm-release environment with an owner
approval gate, and configure npm trusted publishing for the exact repository,
workflow (release-alpha.yml) and environment. Follow
[npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) guidance
for first package registration/account requirements. The GitHub Actions runner
must use npm 11.5.1 or later and Node 22.14 or later. No long-lived credentials
are in the workflow. Trusted publishing from the public source provides
provenance when correctly configured; the initial local tarball does not claim
registry provenance. The workflow has not been dispatched in this checkout.

Require successful CI, signed tag and explicit maintainer review before
dispatching. Confirm package version and alpha dist tag. Never use the release
job to publish an unrelated branch. Update CHANGELOG accurately.

No automatic application for OSS programmes, third-party outreach, or registry
publication is triggered by these files.

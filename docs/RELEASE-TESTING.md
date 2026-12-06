# Release and upgrade tests

The supported installation path is native on Linux, macOS and Windows.

## Local contract checks

These checks do not modify a live installation or publish a release:

```bash
pnpm test:release
pnpm exec tsx --test tests/release-manifest.test.ts tests/github-releases.test.ts tests/installer-update.test.ts tests/installers.test.ts tests/installer-dirty-checkout.test.ts
pnpm exec tsc --noEmit --pretty false
```

The release contract checks the stable manifest, native installer dry runs,
rejection of removed installation options, SHA-256 checksums and version-pinned
installation instructions. Run shell syntax checks for both `install/*.sh`
and `public/install/*.sh`.

Fresh stable installers verify and stage a prebuilt package without a source checkout.
Stable updates preserve data and settings, stage a separate release and roll back on
failed health checks. Run `node --test tests/native-install.test.mjs tests/package-update.test.mjs`
for transport and activation regression tests.

## Native integration tests

Run real installations and upgrades only in isolated directories with separate
service names and ports. Never stop production Metis for a test.

- Verify the expected version through `/api/system/version`.
- Check web, worker and MCP health and an actual browser JavaScript asset.
- Write a sentinel into the data directory and workspace before upgrading; verify both afterward.
- Verify a failed build keeps the previous build slot and data intact.
- Exercise Windows and macOS on their actual operating systems before claiming coverage.

Existing container installations are not migrated automatically. Install natively
in a separate directory and migrate data in a planned maintenance operation.
Legacy uninstallation and runtime detection remain available to avoid damaging
existing installations.

## Publishing

Commit the package version and changelog first. From a clean, isolated checkout:

```bash
gh auth status
pnpm release vX.Y.Z
```

The release command runs contract checks and atomically pushes the commit and
annotated tag. The Native server packages workflow builds and smoke-tests the exact
tag on the five supported platform/architecture combinations. Only the publication
job assembles and uploads the complete draft (prebuilt packages, source archive for
developers, installers and checksums) and makes it public. Published tags and releases
are not replaced. Download the published assets and verify their checksums and build
identity; no container images are published.

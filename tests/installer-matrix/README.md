# Installer matrix

Docker-based test matrix for `install/linux.sh`. It answers "does the installer
behave sensibly on distro X?" with a repeatable run instead of an assumption.

Everything runs **without privileges**: no `--privileged`, no published ports,
no `docker.sock`, no host mounts except one read-only scratch directory. All
containers and images are named `metis-matrix-*` and carry the label
`metis-matrix=1`, so they can be cleaned up without touching anything else.

## Prerequisites

- Docker (any recent engine; cgroup v1 or v2), plus `bash`, `curl`, `python3` (3.8+, stdlib only).
- Network access to pull the official base images and, once per run, to fetch
  the latest release metadata from the GitHub API (see "API fixture").
- About 4 GiB RAM and 2 CPUs per running container (`--memory 4g --cpus 2`).

## Run it

```bash
# everything, against install/linux.sh of the current checkout
scripts/test-installer-matrix.sh --all          # or: pnpm test:installer-matrix

# one distro / one case, keep the container for debugging
scripts/test-installer-matrix.sh --distro debian-12 --case b-real-nosystemd --keep

# compare two installer versions (labels "before" and "after" select the expectation column)
scripts/test-installer-matrix.sh --all \
  --installer before=/path/to/old-linux.sh \
  --installer after=/path/to/new-linux.sh

# show what would run
scripts/test-installer-matrix.sh --list
```

Options: `--all`, `--distro NAME`, `--variant py|nopy|nobash`, `--case NAME`,
`--installer [LABEL=]PATH`, `--results DIR`, `--scratch DIR`, `--keep`,
`--skip-build`, `--rmi`, `--platform linux/arm64` (or env `METIS_MATRIX_PLATFORM`),
`--api-fixture FILE`, `--no-fixture`, `--list`, `--list-distros`.

`--platform` needs a QEMU/binfmt setup that registers the foreign architecture.
The runner never registers binfmt handlers itself; CI does it with
`docker/setup-qemu-action`. Without it, a foreign platform fails at build time.

Exit code: `0` all rows match their expectation, `1` unexpected result, `2` usage or
environment problem.

## What is tested

Each distro is built in up to three variants. Only the official base image plus
`curl ca-certificates sudo` is installed; there is **no node, git or pnpm** and
no `bubblewrap`:

| variant | meaning |
|---|---|
| `py` | with `python3` |
| `nopy` | without `python3` (not buildable on Rocky 9, where python3 is part of the base) |
| `nobash` | Alpine only: base image without bash, as shipped |

Cases (`expected.json` → `cases`):

| case | what it checks |
|---|---|
| `a-dry-user`, `a-dry-root` | `--dry-run --non-interactive` as a sudo user and as root exits 0 |
| `a-dry-report` | dry run prints the `Detected: distro=…; arch=…; package manager=…; systemd=…; missing packages=…` line |
| `b-real-nosystemd` | real run in a container without systemd: early concrete abort and **nothing changed** (checked with `docker diff`) |
| `c-offline` | `--network none`: concrete offline message |
| `d-lowdisk` | small tmpfs: concrete "not enough disk space" message, nothing changed |
| `e-port` | port 3100 already taken inside the container: concrete message |
| `f-nouser` | `env -u USER` dry run: no `unbound variable` |
| `f-static` | static check of the installer for unguarded `$USER` (pseudo distro `_static`) |
| `g-unsupported-libc` | Alpine/musl: a concrete `UNSUPPORTED_LIBC` message, nothing changed (see "Known limitation on Alpine") |
| `x-real-install` | real install; needs real systemd, therefore always `SKIPPED` here |

A containerised run without privileges cannot boot systemd as PID 1. Cases that
need it are reported as **SKIPPED with the reason**, never as passed. The real
systemd path is covered by the CI job `installer-real-systemd`.

## Known limitation on Alpine

The installer is a bash script (`#!/usr/bin/env bash`). The Alpine base image
ships without bash, and the runner invokes the installer through `bash`. In the
`nobash` variant the output is therefore `bash: not found` **before any installer
code runs**; the `UNSUPPORTED_LIBC` message cannot appear there. That row is
documented as `SKIPPED` for the `after` installer. The `UNSUPPORTED_LIBC` abort is
covered by the `py` variant (bash installed) and by `tests/installer-preflight.test.mjs`.
On Alpine, `UNSUPPORTED_LIBC` also comes before `SYSTEMD_MISSING`, so the
`b-real-nosystemd`, `c-offline`, `d-lowdisk` and `e-port` rows are `SKIPPED` there (the same
paths are covered on the glibc distros).

## Result statuses

- `OK` – the row matches the expectation for this installer label.
- `FEHLER` – deviation from the expectation. Subtypes: `UNERWARTET`, `TIMEOUT`,
  `bekannt: <ID>` (expected failure of a documented defect), `kein Ergebnis`,
  `Testumgebung: Build` (image could not be built; not an installer finding).
- `SKIPPED` – not executable in this environment, with reason.
- `OK (Erwartung veraltet: <ID>)` – a documented defect no longer reproduces; update `expected.json`.

`expected.json` rules are `{distro, variant, case, before?, after?}` with
`fnmatch` patterns; the last matching rule wins. Values: `pass`, `fail:<DEFECT-ID>`,
`skip:<reason>`. `defects` lists the known defect IDs with a description.
Labels other than `before` use the `after` column.

## Results

Written to `--results` (default `test-results/installer-matrix`, git-ignored):

- `summary.md` – table per installer label
- `results.json`, `junit.xml` – machine readable
- `<label>/<distro>/<variant>/<case>/` – `out.txt` (installer stdout+stderr), `post.txt`, `meta.txt`, `rc`, `diff0.txt`/`diff1.txt` (`docker diff`)
- `_build/<distro>/<variant>/build.log`

## API fixture

The installer resolves the latest release from the GitHub API. The unauthenticated
limit (60 requests/h/IP) would be exhausted by a full matrix, so the runner fetches
the release metadata **once**, shares it read-only, and a tiny `curl` shim
(`curl-shim.sh`) answers only `releases/latest` and `releases/tags/*` from it. Every
other URL goes to the real `/usr/bin/curl`. The repository slug is parsed from the
installer under test; nothing is hardcoded. The `c-offline` case never uses the
fixture. Use `--no-fixture` to hit the real API in every case.

## Safety

The runner only creates and removes objects named `metis-matrix-*`, never uses a
privileged container, and never mounts anything but its own scratch directory
(read-only). It does not register binfmt/QEMU handlers. `--rmi` removes the images
it built; pulled base images stay until you remove them yourself.

## CI

`.github/workflows/ci.yml` adds two jobs:

- `installer-matrix` – one job per distro (`fail-fast: false`), the same runner
  without `--privileged`. `linux/arm64` (QEMU) and Alpine runs are
  `continue-on-error`.
- `installer-real-systemd` – on `ubuntu-22.04` and `ubuntu-24.04` with real systemd:
  real install into a temp dir on non-default ports, `GET /api/system/version`,
  then uninstall of exactly what the job created. The release
  lookup happens once with the job token; the installer gets the answer through
  the same `curl-shim.sh`, so shared runners do not hit the anonymous API limit.

## Optional hook in `scripts/run-tests.mjs`

The matrix is not part of the default test groups. `METIS_RUN_INSTALLER_MATRIX=1`
adds `test:installer-matrix` to the run.

## Adding a distro

1. Add an entry to `distros` in `expected.json` (`image`, `family`, `pkgmgr`, …).
2. If the package family is new, add `Dockerfile.<family>`.
3. Run `scripts/test-installer-matrix.sh --distro NAME`, then add `expected` rules for
   real, documented defects (with an entry in `defects`).

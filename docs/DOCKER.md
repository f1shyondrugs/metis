# Metis in Docker

One container runs the web app, the worker and the MCP gateway. Data lives in one named volume.

The installer attached to a release as `metis-docker.sh` already names that release's image. The copy in the repository (`install/docker.sh`) has no default image: name one with `--image` (or `METIS_IMAGE`), see [Building an image](#building-an-image).

## Requirements

- Linux with Docker and the Docker Compose plugin (`docker compose`), already installed. The installer does not install them.
- A user who can reach the Docker daemon.
- `bash` and `curl`.
- About 8 GB free disk space for the first install (the image is about 800 MB to download and 3.2 GB unpacked).
- Memory: the container is limited to 4 GB by default.

## Install

One command, no arguments, with the installer of a release that has a container image:

```bash
/bin/bash -c "$(curl -fsSL <URL des Release-Assets metis-docker.sh>)"
```

It installs the image of exactly that release, pinned by digest. `--image` and `METIS_IMAGE` still take precedence.

With your own image, use the script from the repository:

```bash
/bin/bash -c "$(curl -fsSL <URL of install/docker.sh>)" metis-docker --image <registry>/<image>:<tag>
```

Or from a checkout: `bash install/docker.sh --image <registry>/<image>:<tag>`.

The installer checks Docker, the port and the disk space, writes `compose.yaml` and `.env` to `~/metis-docker`, pulls the image, starts it and waits until the health check passes. Its log is `~/metis-docker/install.log`.

| Option | Meaning |
| --- | --- |
| `--image <ref>` | Image to run. Remembered in `.env` for later runs. |
| `--dir <path>` | Install directory (default `~/metis-docker`). |
| `--port <port>` | Host port (default 3100). |
| `--bind <address>` | Listen address (default `127.0.0.1`). Anything else opens Metis to the network. |
| `--dry-run` | Show what was detected and what would happen. Changes nothing. |
| `--non-interactive` | Never print the setup token. |
| `--no-token-print` | Same for the token, on an interactive terminal. |

## First start

1. Open the URL the installer prints, by default `http://127.0.0.1:3100`.
2. Get the setup token. On an interactive terminal the installer shows it once; otherwise, or later:

   ```bash
   cd ~/metis-docker && docker compose exec metis metis-setup-token
   ```

3. Create the first account with that token. The token file is removed afterwards.

On a remote server the default loopback binding means you reach Metis through an SSH tunnel (`ssh -L 3100:127.0.0.1:3100 user@server`) or a reverse proxy with TLS on the same host. The container serves plain HTTP. Behind a proxy, add the public address to `~/metis-docker/.env` and run `docker compose up -d`:

```
METIS_PUBLIC_URL=https://metis.example.com
```

Other optional `.env` settings: `METIS_MEMORY_LIMIT` (default `4g`), `METIS_CPU_LIMIT` (default `0`, no limit), `METIS_STARTUP_TIMEOUT_SECONDS` (default 300).

## Update

In-app updates are disabled in the container. If your image reference is a moving tag:

```bash
cd ~/metis-docker && docker compose pull && docker compose up -d
```

If it names a fixed version, run the installer again with the new `--image`. An install that uses the release default updates by running the newer release's `metis-docker.sh`. Running the installer again is safe: it keeps `.env` and the volume. If `compose.yaml` changed, the old file is kept as `compose.yaml.previous`.

## Backup and restore

The volume (`metis_metis-data` by default) holds the database, files and the generated keys. **Anyone with the archive can read them, so store it like a password.**

Backup, run in the install directory:

```bash
umask 077
docker compose stop
docker compose run --rm --no-deps -T --entrypoint tar metis -C /data -czf - . > metis-data.tar.gz
docker compose start
```

Restore. **The first command deletes the current volume.**

```bash
docker compose down -v
docker compose run --rm --no-deps -T --entrypoint tar metis -C /data -xzf - < metis-data.tar.gz
docker compose up -d
```

## Errors

Every failure prints a timestamp, a code and the cause.

| Code | Meaning and fix |
| --- | --- |
| `USAGE` | Unknown option, invalid value, or `HOME` is not set. See `--help`. |
| `IMAGE_REQUIRED` | No image configured. Pass `--image` or set `METIS_IMAGE`. |
| `DOCKER_MISSING` | Install Docker first. |
| `COMPOSE_MISSING` | Install the Docker Compose plugin. |
| `DOCKER_UNAVAILABLE` | The daemon is not running or your user may not use it. |
| `PORT_IN_USE` | Choose another port with `--port`. |
| `LOW_DISK` | Free space where Docker stores its data. |
| `DIR_NOT_WRITABLE` | Choose another `--dir` or fix its permissions. |
| `DIR_IN_USE` | The directory has a `compose.yaml` of another project. Choose another `--dir`. |
| `IMAGE_PULL_FAILED` | Check the image reference, the network and `docker login`. |
| `UNHEALTHY` | The container did not become healthy. The output includes its state and last log lines; more with `docker compose logs`. |

## Security model

- No Docker socket, no privileged mode, no host directory mounts.
- Runs as uid 10001 with a read-only root filesystem, all capabilities dropped and `no-new-privileges`. It writes only to `/data` and temporary filesystems.
- The port is bound to `127.0.0.1` unless you pass `--bind`.
- Secrets are generated inside the container and stored in the volume, not in `.env`.
- Inside the container there is **no isolation between agent commands and the server**: they run as the same user and can reach `/data`. Give agent access only to people you trust with the whole instance.

## What does not work in the container

Use the [native installer](../install/linux.sh) if you need any of these:

- Access to the host shell or host files. Agents only see the container.
- Protected logins, SSH/sudo logins and reuse of saved vault credentials.
- Native isolation.
- Claude Code CLI sign-in.
- In-app updates.
- systemd and system services.

## Verifying an image

Release images are signed keyless with [cosign](https://docs.sigstore.dev/) by the
`Docker image` workflow of the source repository. The release also carries
`metis-docker-<tag>.digests.txt` (platform digest, platform, manifest digest) and its `.sha256`.

```bash
sha256sum --check metis-docker-<tag>.digests.txt.sha256

IMAGE=<registry>/<repository>
DIGEST=sha256:<manifest digest from the third column>
SOURCE_REPOSITORY_URL=<URL of the source repository>
OIDC_ISSUER=<issuer URL that the CI provider documents for its OIDC tokens>

cosign verify "$IMAGE@$DIGEST" \
  --certificate-identity-regexp "^${SOURCE_REPOSITORY_URL//./\\.}/\\.github/workflows/docker-image\\.yml@refs/tags/v" \
  --certificate-oidc-issuer "$OIDC_ISSUER"
```

Do not run an image whose verification fails. The image also carries an SBOM and build
provenance, which `docker buildx imagetools inspect "$IMAGE@$DIGEST" --format '{{json .SBOM}}'`
and `--format '{{json .Provenance}}'` print.

Maintainers, once before the first image release: set the repository variables `METIS_REGISTRY` and `METIS_IMAGE_REPOSITORY` (the workflow signs in with `GITHUB_TOKEN`, so only GitHub Container Registry works). After the first publish, make the package public in its settings; a private package cannot be pulled by the one-line install without a registry login.

Maintainers: after the workflow of a release has finished, `pnpm release <tag> --check-docker` downloads the published installer and digest list and checks them against the tag. It changes nothing.

## Building an image

`docker/Dockerfile` installs a Linux release package; it does not build Metis. The package must come from a revision that includes Docker support, older releases do not.

Put `docker/Dockerfile`, `docker/entrypoint.mjs`, `docker/healthcheck.mjs`, `docker/metis-setup-token` and the package into an empty directory, then:

```bash
docker build \
  --build-arg PACKAGE_FILE=metis-server-<tag>-linux-x64.tar.gz \
  --build-arg PACKAGE_SHA256=<sha256 of the package> \
  -t metis:local <that directory>
```

Then install with `--image metis:local`. A pull of a local-only image fails, and the installer continues with the local copy (`PULL_SKIPPED`).

## Test status

Tested on Linux x86_64 with a locally built image: build, start, health check, first account, restart with persisted data, installer run and rerun, backup and restore.

Not tested: arm64, Docker Desktop on Windows or macOS, pulling from a registry, running AI providers inside the container.

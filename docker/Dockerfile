# Installs a published Metis release package. No git clone and no build of Metis here.
# Build context: the files of this directory plus the release package.
#   PACKAGE_FILE    metis-server-<tag>-linux-<x64|arm64>.tar.gz, relative to the context
#   PACKAGE_SHA256  its SHA-256; the build stops if it does not match
ARG DEBIAN_IMAGE=debian:bookworm-slim

FROM ${DEBIAN_IMAGE} AS package
ARG PACKAGE_FILE=""
ARG PACKAGE_SHA256=""
RUN --mount=type=bind,target=/context set -eu; \
    fail() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) [metis-build] $1: $2" >&2; exit 1; }; \
    [ -n "$PACKAGE_FILE" ] || fail PACKAGE_FILE_MISSING "build argument PACKAGE_FILE is required"; \
    printf '%s' "$PACKAGE_SHA256" | grep -Eqx '[0-9a-fA-F]{64}' || fail PACKAGE_SHA256_INVALID "build argument PACKAGE_SHA256 must be 64 hex characters"; \
    archive="/context/$PACKAGE_FILE"; \
    [ -f "$archive" ] || fail PACKAGE_NOT_FOUND "$PACKAGE_FILE is not in the build context"; \
    expected="$(printf '%s' "$PACKAGE_SHA256" | tr 'A-F' 'a-f')"; \
    actual="$(sha256sum "$archive" | cut -d' ' -f1)"; \
    [ "$actual" = "$expected" ] || fail PACKAGE_CHECKSUM_MISMATCH "expected $expected, got $actual"; \
    mkdir /unpacked; \
    tar -xzf "$archive" -C /unpacked --no-same-owner || fail PACKAGE_EXTRACT_FAILED "tar could not unpack $PACKAGE_FILE"; \
    [ -x /unpacked/payload/.runtime/node ] && [ -f /unpacked/payload/server.mjs ] || fail PACKAGE_LAYOUT_INVALID "payload/.runtime/node or payload/server.mjs is missing"; \
    /unpacked/payload/.runtime/node --version || fail PACKAGE_ARCH_MISMATCH "the bundled Node does not run on this platform"; \
    mv /unpacked/payload /opt/metis; \
    chmod -R u+rwX,go+rX,go-w /opt/metis

FROM ${DEBIAN_IMAGE}
RUN set -eu; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates tini; \
    rm -rf /var/lib/apt/lists/*; \
    groupadd --gid 10001 metis; \
    useradd --uid 10001 --gid 10001 --home-dir /data/home --no-create-home --shell /bin/bash metis; \
    install -d -o 10001 -g 10001 -m 0700 /data /data/home /data/workspace

# Root-owned, so the running processes cannot change the program.
COPY --from=package /opt/metis /opt/metis
# Metis writes a few files below <root>/data and .next/cache; point both at writable places.
RUN set -eu; \
    rm -rf /opt/metis/data /opt/metis/.next/cache; \
    ln -s /data /opt/metis/data; \
    ln -s /tmp/next-cache /opt/metis/.next/cache; \
    ln -s /opt/metis/.runtime/node /usr/local/bin/node
COPY --chmod=0755 entrypoint.mjs healthcheck.mjs /opt/metis-docker/
COPY --chmod=0755 metis-setup-token /usr/local/bin/metis-setup-token

ENV METIS_RUNTIME=docker \
    NODE_ENV=production \
    LANG=C.UTF-8 \
    HOME=/data/home \
    AI_CHAT_ROOT=/opt/metis \
    CHAT_DATA_DIR=/data \
    AI_CHAT_MCP_STATE_DIR=/data/mcp-state \
    AGENT_CWD=/data/workspace \
    AI_CHAT_ALLOW_ROOT_AGENTS=false \
    AI_CHAT_HOST=0.0.0.0 \
    PORT=3100 \
    MCP_PORT=8787 \
    AI_CHAT_INTERNAL_ORIGIN=http://127.0.0.1:3100 \
    NEXT_DIST_DIR=.next \
    METIS_NODE_BIN=/opt/metis/.runtime/node

USER 10001:10001
WORKDIR /opt/metis
VOLUME /data
# Only the web app. The MCP gateway stays inside the container.
EXPOSE 3100
HEALTHCHECK --interval=15s --timeout=10s --start-period=180s --retries=3 \
    CMD ["node", "/opt/metis-docker/healthcheck.mjs"]
ENTRYPOINT ["/usr/bin/tini", "--", "node", "/opt/metis-docker/entrypoint.mjs"]

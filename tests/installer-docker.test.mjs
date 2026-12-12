import { createServer } from "node:net";
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const installer = path.join(root, "install/docker.sh");
const image = "registry.example.invalid/metis:1.0.0";
const token = "synthetic-setup-token-0123456789abcdef";
const logSecret = "abcdefghijklmnopqrstuvwxyz0123456789ABCD";

const dockerStub = `#!/bin/bash
printf '%s\\n' "$*" >>"$STUB_STATE/calls"
case "$1" in
  compose)
    shift
    if [[ "\${1:-}" == version ]]; then [[ -z "\${STUB_NO_COMPOSE:-}" ]] || exit 1; echo 5.4.0; exit 0; fi
    while [[ "\${1:-}" == --* || "\${1:-}" == -f ]]; do shift 2; done
    case "\${1:-}" in
      ps) if [[ "$*" == *-q* ]]; then [[ ! -f "$STUB_STATE/up" ]] || echo stubcontainer; else echo "metis Exit 1"; fi ;;
      pull) [[ -z "\${STUB_PULL_FAIL:-}" ]] || { echo "manifest unknown" >&2; exit 1; } ;;
      up) : >"$STUB_STATE/up" ;;
      logs) printf 'boot failed\\nSESSION_SECRET=%s\\n' '${logSecret}' ;;
      exec) echo '${token}' ;;
    esac ;;
  version) [[ -z "\${STUB_NO_DAEMON:-}" ]] || { echo "Cannot connect to the Docker daemon" >&2; exit 1; }; echo 29.7.2 ;;
  image) [[ -f "$STUB_STATE/image-present" ]] ;;
  info) echo "$STUB_STATE" ;;
  inspect) echo "\${STUB_HEALTH:-running/healthy}" ;;
esac
`;

function fixture(run) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "metis-docker-installer-"));
  const bin = path.join(directory, "bin");
  const state = path.join(directory, "state");
  const home = path.join(directory, "home");
  const target = path.join(directory, "install");
  for (const dir of [bin, state, home]) mkdirSync(dir);
  const stub = (name, script) => writeFileSync(path.join(bin, name), script, { mode: 0o755 });
  stub("docker", dockerStub);
  stub("curl", `#!/bin/bash\nprintf 'curl %s\\n' "$*" >>"$STUB_STATE/calls"\nexit 1\n`);
  stub("ss", `#!/bin/bash\n[[ -z "\${STUB_PORT_BUSY:-}" ]] || echo "LISTEN 0 128"\n`);
  // df reports KiB (-Pk); the recorded arguments show which directory was measured.
  stub("df", `#!/bin/bash\necho "df $*" >>"$STUB_STATE/calls"\nprintf 'Filesystem 1024-blocks Used Available\\n/dev/stub 0 0 %s\\n' "$(( \${STUB_FREE_MIB:-100000} * 1024 ))"\n`);
  const install = (args = [], env = {}, pathValue = `${bin}:/usr/bin:/bin`, script = installer) => {
    const result = spawnSync("/bin/bash", [script, "--dir", target, ...args], {
      encoding: "utf8",
      input: "",
      env: { PATH: pathValue, HOME: home, STUB_STATE: state, ...env },
      timeout: 60_000,
    });
    return { ...result, output: `${result.stdout}${result.stderr}` };
  };
  const read = (name) => readFileSync(path.join(target, name), "utf8");
  const calls = () => (existsSync(path.join(state, "calls")) ? readFileSync(path.join(state, "calls"), "utf8") : "");
  try {
    run({ directory, bin, state, target, stub, install, read, calls });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const assertFailure = (result, code) => {
  assert.equal(result.status, 1, result.output);
  assert.match(result.stderr, new RegExp(`Error: \\d{4}-\\d\\d-\\d\\dT[\\d:]+Z \\[metis-docker-install\\] ${code}: \\S`));
};

test("docker installer: a fresh install writes compose.yaml, non-secret settings and a healthy report", () => {
  fixture(({ target, install, read, calls }) => {
    const result = install(["--image", image]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.stdout, /Detected: docker=29\.7\.2; compose=5\.4\.0; os=Linux; arch=\S+; dir=\S+; port=3100/);
    assert.match(result.stdout, /HEALTHY /);
    assert.match(result.stdout, /Metis is running: http:\/\/127\.0\.0\.1:3100/);
    assert.match(result.stdout, /docker compose exec metis metis-setup-token/);
    assert.equal(read("compose.yaml"), readFileSync(path.join(root, "docker/compose.yaml"), "utf8"));
    const keys = read(".env").trim().split("\n").map((line) => line.split("=")[0]).sort();
    assert.deepEqual(keys, ["METIS_IMAGE", "METIS_IMAGE_SOURCE", "METIS_PORT"]);
    assert.equal(statSync(path.join(target, ".env")).mode & 0o077, 0);
    assert.match(calls(), / pull metis\n/);
    assert.match(calls(), / up -d metis\n/);
    assert.doesNotMatch(calls(), /^curl /m);
  });
});

test("docker installer: the embedded compose file is byte-identical to docker/compose.yaml", () => {
  const script = readFileSync(installer, "utf8");
  const embedded = script.split("<<'METIS_COMPOSE_EOF'\n")[1].split("\nMETIS_COMPOSE_EOF\n")[0];
  assert.equal(`${embedded}\n`, readFileSync(path.join(root, "docker/compose.yaml"), "utf8"));
});

test("installer copy: public/install/docker.sh is byte-identical to install/docker.sh", () => {
  assert.ok(readFileSync(path.join(root, "public/install/docker.sh")).equals(readFileSync(installer)));
});

test("docker installer: the repository ships no default image and requires --image or METIS_IMAGE", () => {
  assert.match(readFileSync(installer, "utf8"), /^DEFAULT_IMAGE=""$/m);
  fixture(({ target, install, read }) => {
    const missing = install();
    assertFailure(missing, "IMAGE_REQUIRED");
    assert.match(missing.stderr, /--image <ref> or set METIS_IMAGE/);
    assert.match(missing.stderr, /Nothing was changed\./);
    assert.equal(existsSync(target), false);
    const fromEnvironment = install([], { METIS_IMAGE: image });
    assert.equal(fromEnvironment.status, 0, fromEnvironment.output);
    assert.match(read(".env"), new RegExp(`^METIS_IMAGE=${image}$`, "m"));
  });
});

test("docker installer: a dry run prints the plan and changes nothing", () => {
  fixture(({ target, state, install, calls }) => {
    const result = install(["--image", image, "--dry-run"]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.stdout, /Detected: docker=/);
    assert.match(result.stdout, /Plan \(dry run, nothing is changed\)/);
    assert.equal(existsSync(target), false);
    assert.doesNotMatch(calls(), / (pull|up|exec)\b/);
    assert.deepEqual(readdirSync(state), ["calls"]);
  });
});

test("docker installer: missing Docker, Compose or daemon stop with their own code", () => {
  fixture(({ directory, target, install }) => {
    const bare = path.join(directory, "bare");
    mkdirSync(bare);
    for (const tool of ["date", "sed", "uname"]) symlinkSync(`/usr/bin/${tool}`, path.join(bare, tool));
    const noDocker = install(["--image", image], {}, bare);
    assertFailure(noDocker, "DOCKER_MISSING");
    assert.match(noDocker.stderr, /Nothing was changed\./);
    assertFailure(install(["--image", image], { STUB_NO_COMPOSE: "1" }), "COMPOSE_MISSING");
    assertFailure(install(["--image", image], { STUB_NO_DAEMON: "1" }), "DOCKER_UNAVAILABLE");
    assert.equal(existsSync(target), false);
  });
});

test("docker installer: a busy port and a full disk stop before any change", () => {
  fixture(({ target, state, install }) => {
    const busy = install(["--image", image], { STUB_PORT_BUSY: "1" });
    assertFailure(busy, "PORT_IN_USE");
    assert.match(busy.stderr, /Nothing was changed\./);
    const full = install(["--image", image], { STUB_FREE_MIB: "100" });
    assertFailure(full, "LOW_DISK");
    assert.match(full.stderr, /Nothing was changed\./);
    assert.equal(existsSync(target), false);
    // An image that is already local needs no room for a download.
    writeFileSync(path.join(state, "image-present"), "");
    const local = install(["--image", image], { STUB_FREE_MIB: "100" });
    assert.equal(local.status, 0, local.output);
  });
});

test("docker installer: on macOS it measures the home directory and probes the port without ss", async () => {
  // The probe is a real connection, so use a port this test owns; the kernel
  // accepts it even while spawnSync blocks the event loop.
  const server = createServer((socket) => socket.destroy());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = String(server.address().port);
  const close = () => new Promise((resolve) => server.close(resolve));
  try {
    fixture(({ stub, install, calls }) => {
      stub("uname", `#!/bin/bash\n[[ "\${1:-}" == -m ]] && echo arm64 || echo Darwin\n`);
      const busy = install(["--image", image, "--port", port, "--dry-run"]);
      assertFailure(busy, "PORT_IN_USE");
    });
    await close();
    fixture(({ stub, install, calls }) => {
      stub("uname", `#!/bin/bash\n[[ "\${1:-}" == -m ]] && echo arm64 || echo Darwin\n`);
      // ss is not a macOS tool, so a stray one on PATH must not decide about the port.
      const result = install(["--image", image, "--port", port, "--dry-run"], { STUB_PORT_BUSY: "1" });
      assert.equal(result.status, 0, result.output);
      assert.match(result.stdout, /os=Darwin; arch=arm64;/);
      assert.match(calls(), /^df -Pk \S*home\S*$/m);
      const full = install(["--image", image, "--port", port], { STUB_FREE_MIB: "100" });
      assertFailure(full, "LOW_DISK");
      assert.match(full.stderr, /100 MiB free in \S*home\S*,/);
    });
  } finally {
    if (server.listening) await close();
  }
});

test("docker installer: a failed pull reports IMAGE_PULL_FAILED without claiming nothing changed", () => {
  fixture(({ state, install, calls }) => {
    const result = install(["--image", image], { STUB_PULL_FAIL: "1" });
    assertFailure(result, "IMAGE_PULL_FAILED");
    assert.doesNotMatch(result.stderr, /Nothing was changed/);
    assert.match(result.stderr, /may have changed\. The data volume was not removed/);
    assert.doesNotMatch(calls(), / up -d /);
    writeFileSync(path.join(state, "image-present"), "");
    const local = install(["--image", image], { STUB_PULL_FAIL: "1" });
    assert.equal(local.status, 0, local.output);
    assert.match(local.stdout, /PULL_SKIPPED /);
  });
});

test("docker installer: an unhealthy container reports the state and redacted logs", () => {
  fixture(({ install, read }) => {
    const result = install(["--image", image], { STUB_HEALTH: "exited/" });
    assertFailure(result, "UNHEALTHY");
    assert.match(result.stderr, /container state is exited\//);
    assert.match(result.stderr, /boot failed/);
    assert.match(result.stderr, /SESSION_SECRET=\[redacted\]/);
    assert.ok(!result.output.includes(logSecret));
    assert.match(read("install.log"), /UNHEALTHY/);
    assert.ok(!read("install.log").includes(logSecret));
  });
});

test("docker installer: a container that never turns healthy names the wait and then times out", () => {
  fixture(({ install }) => {
    const result = install(["--image", image], { STUB_HEALTH: "running/starting", METIS_INSTALL_TIMEOUT_SECONDS: "1" });
    assertFailure(result, "UNHEALTHY");
    assert.match(result.stderr, /not healthy after/);
  });
});

test("docker installer: without a terminal the setup token is never read, printed or logged", () => {
  for (const [args, env] of [[[], {}], [["--non-interactive"], {}], [["--no-token-print"], {}], [[], { CI: "true" }]]) {
    fixture(({ target, install, read, calls }) => {
      const result = install(["--image", image, ...args], env);
      assert.equal(result.status, 0, result.output);
      assert.match(result.stdout, /The token is not printed here/);
      assert.match(result.stdout, /Setup token hint shown \(mode=command-only\)/);
      assert.doesNotMatch(calls(), / exec /);
      assert.ok(!result.output.includes(token));
      for (const name of readdirSync(target)) assert.ok(!read(name).includes(token), name);
    });
  }
});

const hasScript = spawnSync("script", ["--version"]).status === 0;

test("docker installer: on a terminal the token goes to the terminal only", { skip: !hasScript && "util-linux script is not available" }, () => {
  fixture(({ directory, bin, state, target, read }) => {
    const command = `/bin/bash '${installer}' --dir '${target}' --image '${image}'`;
    const typescript = path.join(directory, "typescript");
    const result = spawnSync("script", ["-qec", command, typescript], {
      encoding: "utf8",
      input: "",
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: directory, STUB_STATE: state, SHELL: "/bin/bash" },
      timeout: 60_000,
    });
    assert.equal(result.status, 0, result.stdout);
    assert.ok(readFileSync(typescript, "utf8").includes(token));
    assert.match(result.stdout, /mode=tty/);
    for (const name of readdirSync(target)) assert.ok(!read(name).includes(token), name);
  });
});

test("docker installer: a second run updates in place and keeps settings and the data volume", () => {
  fixture(({ target, install, read, calls }) => {
    assert.equal(install(["--image", image, "--port", "45123"]).status, 0);
    const settings = read(".env");
    // No trailing newline: the next run must not glue a setting onto this line.
    writeFileSync(path.join(target, ".env"), `${settings}METIS_MEMORY_LIMIT=6g`);
    // The running container holds the port, so a busy port is expected on update.
    const second = install([], { STUB_PORT_BUSY: "1" });
    assert.equal(second.status, 0, second.output);
    assert.match(second.stdout, /update=yes/);
    assert.equal(read(".env"), `${settings}METIS_MEMORY_LIMIT=6g\n`);
    assert.equal((calls().match(/ pull metis\n/g) || []).length, 2);
    assert.equal((calls().match(/ up -d metis\n/g) || []).length, 2);
    assert.doesNotMatch(calls(), / (down|rm)\b|volume/);
  });
});

test("docker installer: a changed compose.yaml is kept as a backup and foreign projects are refused", () => {
  fixture(({ target, install, read }) => {
    mkdirSync(target);
    writeFileSync(path.join(target, "compose.yaml"), "name: other\n");
    const foreign = install(["--image", image]);
    assertFailure(foreign, "DIR_IN_USE");
    assert.equal(read("compose.yaml"), "name: other\n");
    writeFileSync(path.join(target, "compose.yaml"), "name: metis\n# edited\n");
    assert.equal(install(["--image", image]).status, 0);
    assert.equal(read("compose.yaml.previous"), "name: metis\n# edited\n");
  });
});

const stampScript = path.join(root, "scripts/stamp-docker-installer.sh");
const stampedRef = `registry.example.invalid/acme/metis:v1.2.3@sha256:${"a".repeat(64)}`;
const stamp = (args) => {
  const result = spawnSync("/bin/bash", [stampScript, ...args], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" }, timeout: 60_000 });
  return { ...result, output: `${result.stdout}${result.stderr}` };
};

test("docker installer stamp: the release copy installs its own image without arguments", () => {
  fixture(({ directory, install, read }) => {
    const stamped = path.join(directory, "metis-docker.sh");
    const before = readFileSync(installer, "utf8");
    const result = stamp([stampedRef, installer, stamped]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.stderr, /^\d{4}-\d\d-\d\dT[\d:]+Z \[stamp-docker\] OK output=/m);
    assert.equal(readFileSync(installer, "utf8"), before);
    assert.equal(readFileSync(stamped, "utf8"), before.replace('DEFAULT_IMAGE=""', `DEFAULT_IMAGE="${stampedRef}"`));

    const bare = install([], {}, undefined, stamped);
    assert.equal(bare.status, 0, bare.output);
    assert.ok(read(".env").includes(`METIS_IMAGE=${stampedRef}\n`), read(".env"));
    assert.match(read(".env"), /^METIS_IMAGE_SOURCE=release$/m);

    for (const [args, env] of [[["--image", image], {}], [[], { METIS_IMAGE: image }]]) {
      const overridden = install(args, env, undefined, stamped);
      assert.equal(overridden.status, 0, overridden.output);
      assert.ok(read(".env").includes(`METIS_IMAGE=${image}\n`), read(".env"));
    }
  });
});

test("docker installer stamp: --dry-run writes nothing and unusable input is refused", () => {
  fixture(({ directory }) => {
    const out = path.join(directory, "metis-docker.sh");
    const dry = stamp(["--dry-run", stampedRef, installer, out]);
    assert.equal(dry.status, 0, dry.output);
    assert.match(dry.stderr, /DRY_RUN/);
    assert.equal(existsSync(out), false);

    const digest = `@sha256:${"a".repeat(64)}`;
    for (const ref of [
      "registry.example.invalid/acme/metis:v1.2.3",
      `registry.example.invalid/acme/metis${digest}`,
      `metis:v1.2.3${digest}`,
      `registry.example.invalid/acme/metis:v1"$(id)${digest}`,
      `registry.example.invalid/acme/metis:v1.2.3@sha256:${"a".repeat(63)}`,
    ]) {
      const refused = stamp([ref, installer, out]);
      assert.equal(refused.status, 1, ref);
      assert.match(refused.stderr, /IMAGE_REF_INVALID/);
      assert.equal(existsSync(out), false);
    }

    assert.match(stamp([stampedRef, path.join(directory, "missing.sh"), out]).stderr, /INPUT_MISSING/);
    assert.match(stamp([stampedRef, installer, installer]).stderr, /OUTPUT_IS_INPUT/);
    assert.equal(stamp([stampedRef, installer, out]).status, 0);
    assert.match(stamp([stampedRef, out, path.join(directory, "again.sh")]).stderr, /PLACEHOLDER_MISSING/);
  });
});

test("docker installer stamp: the Windows release copy carries the same image", () => {
  fixture(({ directory }) => {
    const source = path.join(root, "install/docker.ps1");
    const out = path.join(directory, "metis-docker.ps1");
    const before = readFileSync(source, "utf8");
    const result = stamp([stampedRef, source, out]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.stderr, /\[stamp-docker\] OK output=/);
    assert.equal(readFileSync(source, "utf8"), before);
    assert.equal(readFileSync(out, "utf8"), before.replace("$DefaultImage = ''", () => `$DefaultImage = '${stampedRef}'`));

    const again = path.join(directory, "again.ps1");
    assert.match(stamp([stampedRef, out, again]).stderr, /PLACEHOLDER_MISSING/);
    const refused = stamp([`registry.example.invalid/acme/metis:v1'$(x)@sha256:${"a".repeat(64)}`, source, again]);
    assert.match(refused.stderr, /IMAGE_REF_INVALID/);
    assert.equal(existsSync(again), false);
  });
});

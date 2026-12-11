"""Operator-only provisioner. Invoke with /usr/bin/python3 -I from trusted media."""
import argparse
import base64
import fcntl
import hashlib
import json
import os
import platform
import pwd
import re
import shutil
import shlex
import stat
import subprocess
import tarfile
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

VERSION = "2.1.337"  # reviewed baseline with pinned hashes; sync-cli never installs an older one
PINS = {
    "x64": "Wce/AADPVSsX4txVsbtajQ8dHgqUZo5JP6DskT91BUHEMsnzlO4oodZMXpc8skllMfIdj6s3sd6ClGQ6ebnOAg==",
    "arm64": "qsDicYqT3y0KDVh2mIJ0fqRDC/We1cHG9dPAEcL4lf0VqnETKIQT1BBePi0VzP75EbcROI0sZckPNVsDKIn2Mg==",
}
RUN = Path("/run")
BASE = Path("/usr/local/lib/metis-claude-native")
UNITS = Path("/etc/systemd/system")
HERE = Path(__file__).absolute()
FILES = ("bridge.py", "runtime.py", "claude")
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "HOME": "/root", "LC_ALL": "C"}


SYSTEMD_MISSING_MESSAGE = (
    "Error: SYSTEMD_MISSING: /usr/bin/systemctl is not available, so Claude preparation cannot read the Metis "
    "systemd units. This host does not run systemd (container, WSL or another init system). Run --prepare-claude "
    "or the installer on a systemd host.")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def trusted(path):
    require(path.is_absolute() and ".." not in path.parts, "Expected absolute trusted path")
    for item in [*reversed(path.parents), path]:
        s = item.lstat()
        require(s.st_uid == 0 and not s.st_mode & 0o022 and not stat.S_ISLNK(s.st_mode),
                f"Untrusted owner, permissions or symlink: {item}")
    return path


def command(*args):
    return subprocess.check_output(args, cwd="/", env=ENV, text=True).strip()


def digest(path, algorithm="sha256"):
    h = hashlib.new(algorithm)
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h


VERSION_RE = re.compile(r"(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})")
MANAGED_RE = re.compile(r"/[A-Za-z0-9_./-]{1,400}/agent-runtimes/claude")


def parse_version(value):
    match = VERSION_RE.fullmatch(value or "")
    require(match, "Invalid Claude CLI version")
    return tuple(int(part) for part in match.groups())


def cli_version(args):
    version = getattr(args, "cli_version", None) or VERSION
    require(parse_version(version) >= parse_version(VERSION), "Refusing a Claude CLI older than the reviewed baseline")
    return version


def registry_base(args):
    registry = args.registry
    if not registry:
        bundled = HERE.with_name("claude-native-registry.txt")
        if bundled.exists():
            registry = trusted(bundled).read_text().strip()
        elif Path("/usr/bin/npm").exists():
            registry = command("/usr/bin/npm", "config", "get", "registry", "--userconfig=/dev/null")
    url = urlsplit(registry or "")
    require(url.scheme == "https" and url.hostname and not (url.username or url.password or url.query or url.fragment),
            "Provide --artifact or a trusted HTTPS npm --registry")
    return registry.rstrip("/")


def expected_integrity(args, arch, version):
    """The reviewed baseline is pinned; a newer version must match the registry's published SHA512."""
    if version == VERSION:
        return base64.b64decode(PINS[arch])
    name = "claude-code-linux-" + arch
    raw = command("/usr/bin/curl", "--disable", "--fail", "--silent", "--show-error", "--location",
                  "--proto", "=https", "--proto-redir", "=https", "--max-time", "60",
                  "--max-filesize", str(1024 * 1024), registry_base(args) + "/@anthropic-ai/" + name + "/" + version)
    meta = json.loads(raw)
    require(meta.get("name") == "@anthropic-ai/" + name and meta.get("version") == version, "Unexpected registry metadata")
    integrity = (meta.get("dist") or {}).get("integrity", "")
    require(isinstance(integrity, str) and integrity.startswith("sha512-"), "Registry publishes no SHA512 integrity")
    value = base64.b64decode(integrity[len("sha512-"):], validate=True)
    require(len(value) == 64, "Invalid registry integrity")
    return value


def managed_cli_version(directory):
    """Claude Code version of the managed Agent SDK runtime that OAuth chats use.

    The directory is application-owned; only a validated version string is read
    from it, and the CLI bytes are still verified against the registry."""
    require(MANAGED_RE.fullmatch(directory or "") and ".." not in Path(directory).parts, "Invalid managed runtime path")
    base = Path(directory)
    def small_json(path, limit):
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as f:
            require(stat.S_ISREG(os.fstat(f.fileno()).st_mode), "Expected a regular file")
            data = f.read(limit + 1)
        require(len(data) <= limit, "Managed runtime file is too large")
        return json.loads(data)
    active = small_json(base / "active.json", 4096)
    release = active.get("release")
    require(isinstance(release, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}", release), "Invalid managed release")
    package = base / release / "node_modules/@anthropic-ai/claude-agent-sdk/package.json"
    require(os.path.realpath(package).startswith(os.path.realpath(base) + "/"), "Managed runtime escapes its directory")
    version = small_json(package, 256 * 1024).get("claudeCodeVersion")
    parse_version(version)
    return version


def binary(archive, dest, arch, version=VERSION, integrity=None):
    expected = integrity if integrity is not None else base64.b64decode(PINS[arch])
    require(digest(archive, "sha512").digest() == expected, "Claude CLI SHA512 mismatch")
    with tarfile.open(archive, "r:gz") as t:
        members = {m.name: m for m in t}
        pkg = members["package/package.json"]
        require(pkg.isfile() and pkg.size <= 1024 * 1024, "Invalid package manifest")
        meta = json.load(t.extractfile(pkg))
        require(meta["name"] == "@anthropic-ai/claude-code-linux-" + arch and meta["version"] == version,
                "Unexpected Claude package identity")
        exe = members["package/claude"]
        require(exe.isfile() and 0 < exe.size <= 768 * 1024**2, "Invalid Claude executable")
        with t.extractfile(exe) as src, dest.open("xb") as out:
            shutil.copyfileobj(src, out)


def fetch(stage, args, arch):
    version = cli_version(args)
    integrity = expected_integrity(args, arch, version)
    target = stage / "package.tgz"
    if args.artifact:
        # Copy first: never verify one pathname and subsequently extract different bytes.
        with os.fdopen(os.open(args.artifact, os.O_RDONLY | os.O_NONBLOCK), "rb") as src, target.open("xb") as out:
            require(stat.S_ISREG(os.fstat(src.fileno()).st_mode) and os.fstat(src.fileno()).st_size <= 256 * 1024**2,
                    "Expected a regular platform tarball")
            remaining = os.fstat(src.fileno()).st_size
            while remaining:
                chunk = src.read(min(1024 * 1024, remaining))
                require(chunk, "Truncated platform tarball")
                out.write(chunk)
                remaining -= len(chunk)
            require(not src.read(1), "Platform tarball changed during staging")
    else:
        name = "claude-code-linux-" + arch
        asset = registry_base(args) + "/@anthropic-ai/" + name + "/-/" + name + "-" + version + ".tgz"
        command("/usr/bin/curl", "--disable", "--fail", "--silent", "--show-error", "--location",
                "--proto", "=https", "--proto-redir", "=https", "--max-time", "600",
                "--max-filesize", str(256 * 1024**2), "--output", str(target), asset)
    binary(target, stage / "claude", arch, version, integrity)
    target.unlink()


def write_atomic(path, data, mode):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        try:
            f.write(data)
            os.fchmod(f.fileno(), mode)
            f.flush()
            os.replace(f.name, path)
        finally:
            Path(f.name).unlink(missing_ok=True)


def gateway_source(path):
    if not path:
        return None
    path = Path(path)
    require(path.name == "active-endpoint.json" and re.fullmatch(r"/[A-Za-z0-9_./ -]+", str(path)),
            "Invalid gateway credential path")
    s = trusted(path).stat()
    require(stat.S_ISREG(s.st_mode) and s.st_size <= 2048, "Invalid gateway pointer")
    obj = json.loads(path.read_bytes())
    match = re.fullmatch(r"http://127\.0\.0\.1:([1-9][0-9]{0,4})/?", obj.get("url", ""))
    require(set(obj) == {"version", "url"} and type(obj.get("version")) is int and obj["version"] == 1 and match and int(match[1]) <= 65535,
            "Expected versioned loopback gateway endpoint")
    return str(path)


def units(service, peer, account, home, mcp_port, gateway_file=None, managed=None):
    stem = "metis-claude-" + service
    cred = f'LoadCredential="gateway:{gateway_file}"\n' if gateway_file else ""
    # PID 1 snapshots this one operator-owned document per accepted connection.
    # No state directory/credential store is mounted into the runtime.
    gateway_setup = ("import json,re; f=open(os.environ['CREDENTIALS_DIRECTORY']+'/gateway','rb'); "
                     "raw=f.read(2049); f.close(); assert len(raw)<=2048; g=json.loads(raw); "
                     "u=g['url'].rstrip('/'); m=re.fullmatch(r'http://127[.]0[.]0[.]1:([1-9][0-9]{0,4})',u); "
                     "assert set(g)=={'version','url'} and type(g['version']) is int and g['version']==1 and m and int(m[1])<=65535; "
                     "os.environ['METIS_CLAUDE_MCP_URL']=u+'/mcp'; ") if gateway_file else ""
    return {
        stem + ".socket": f"""[Unit]
Description=Metis native Claude socket ({service})
[Socket]
ListenStream=/run/{stem}/control.sock
SocketUser={peer}
SocketMode=0600
DirectoryMode=0755
Accept=yes
MaxConnections=16
RemoveOnStop=yes
[Install]
WantedBy=sockets.target
""",
        stem + "@.service": f"""[Unit]
Description=Metis native Claude connection ({service})
[Service]
User={account}
StateDirectory={stem}
StateDirectoryMode=0700
Environment=HOME=/var/lib/{stem}
Environment=METIS_CLAUDE_PEER_UID={peer}
Environment=METIS_CLAUDE_MCP_URL=http://127.0.0.1:{mcp_port}/mcp
{cred}# Resolve current once, before the runtime computes its sibling CLI path.
ExecStart=/usr/bin/python3 -I -B -c "import os; {gateway_setup}p=os.path.realpath('{home}/current/runtime.py'); os.execv('/usr/bin/python3', ['python3','-I','-B',p])"
StandardInput=socket
StandardOutput=socket
StandardError=journal
KillMode=control-group
UMask=0077
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
# No ProtectKernelTunables: its /proc overmounts (kallsyms/kcore) make Linux 6.x
# refuse the fresh procfs that bubblewrap mounts for the PID namespace. The
# account is unprivileged with NoNewPrivileges, so sysctls stay read-only anyway.
ProtectControlGroups=yes
RestrictSUIDSGID=yes
TasksMax=128
MemoryMax=2G
CPUQuota=200%
LimitNOFILE=4096
RuntimeMaxSec=4h
TimeoutStopSec=15
""",
    } | (sync_units(service, home) if managed else {})


def sync_units(service, home):
    """Root timer: keep the prepared CLI on the managed runtime's Claude Code version."""
    stem = "metis-claude-" + service
    return {
        stem + "-cli-sync.service": f"""[Unit]
Description=Align Metis native Claude CLI with the managed Claude runtime ({service})
[Service]
Type=oneshot
ExecStart=/usr/bin/python3 -I -B {home}/operator.py sync-cli --service {service}
TimeoutStartSec=15min
Nice=10
""",
        stem + "-cli-sync.timer": f"""[Unit]
Description=Align Metis native Claude CLI with the managed Claude runtime ({service})
[Timer]
OnBootSec=5min
OnUnitActiveSec=15min
RandomizedDelaySec=60
[Install]
WantedBy=timers.target
""",
    }


APPARMOR_MARKER = "# Managed by Metis: allow user namespaces for /usr/bin/bwrap only."
APPARMOR_PROFILE = Path("/etc/apparmor.d/metis-bwrap")
APPARMOR_SYSCTL = Path("/proc/sys/kernel/apparmor_restrict_unprivileged_userns")
APPARMOR_PARSER = Path("/sbin/apparmor_parser")


def userns_probe():
    # Same primitive the Claude sandbox needs, as an unprivileged account.
    try:
        r = subprocess.run(["/usr/bin/bwrap", "--unshare-user", "--ro-bind", "/", "/", "/bin/true"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=10, env=ENV, cwd="/",
                           user=65534, group=65534, extra_groups=[])
        return r.returncode == 0, r.stderr.decode(errors="replace").strip()[-300:]
    except (OSError, subprocess.TimeoutExpired) as error:
        return False, str(error)


def ensure_userns():
    # Ubuntu 23.10+ restricts unprivileged user namespaces through AppArmor.
    # Grant them to the distribution bwrap binary only; never relax the global sysctl.
    ok, detail = userns_probe()
    if ok:
        return
    restricted, parser = APPARMOR_SYSCTL, APPARMOR_PARSER
    if not (restricted.exists() and restricted.read_text().strip() == "1" and parser.exists()):
        raise RuntimeError("bubblewrap cannot create a user namespace: " + detail)
    if APPARMOR_PROFILE.exists():
        require(APPARMOR_PROFILE.read_text().startswith(APPARMOR_MARKER),
                "Refusing to replace foreign AppArmor profile " + str(APPARMOR_PROFILE))
    abi = "abi <abi/4.0>,\n" if Path("/etc/apparmor.d/abi/4.0").exists() else ""
    write_atomic(APPARMOR_PROFILE, (APPARMOR_MARKER + "\n" + abi + "include <tunables/global>\n\n"
                 "profile metis-bwrap /usr/bin/bwrap flags=(unconfined) {\n  userns,\n"
                 "  include if exists <local/metis-bwrap>\n}\n").encode(), 0o644)
    command(str(parser), "-r", str(APPARMOR_PROFILE))
    ok, detail = userns_probe()
    require(ok, "bubblewrap still cannot create a user namespace after loading "
            + str(APPARMOR_PROFILE) + ": " + detail)


def sandbox_journal(service):
    try:
        return subprocess.run(["/usr/bin/journalctl", "--no-pager", "-o", "cat", "-n", "12", "--since", "-5min",
                               "-u", "metis-claude-" + service + "@*.service"], stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, timeout=3, env=ENV, cwd="/", text=True).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return ""


def health(home, service, peer, *, attempts=3, timeout=8):
    # All three stdio descriptors must be pipes; fd 3 is a distinct, closed-after-write
    # metadata channel. Drop root/groups so the probe exercises the actual socket ACL.
    bridge = home / "bridge.py"
    target = trusted(bridge.resolve(strict=True))
    require(target == (home / "current").resolve() / "bridge.py" and target.parent.parent == home,
            "Unexpected installed bridge")
    uid = os.geteuid()
    require(uid in (0, peer), "Health check requires the registered peer")
    creds = dict(user=peer, group=pwd.getpwuid(peer).pw_gid, extra_groups=[]) if uid == 0 else {}
    detail = ""
    for attempt in range(attempts):
        r, w = os.pipe()
        try:
            with os.fdopen(w, "wb") as fd:
                fd.write(b'{"v":1,"op":"health"}')
            cmd = ["/usr/bin/python3", "-I", "-B", "-c",
                   "import os,sys; os.dup2(int(sys.argv[1]),3,inheritable=True); os.set_inheritable(3,True); "
                   "os.execv('/usr/bin/python3',['python3','-I','-B',*sys.argv[2:]])",
                   str(r), str(bridge), str(RUN / ("metis-claude-" + service) / "control.sock")]
            result = subprocess.run(cmd, input=b"", stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                    pass_fds=(r,), timeout=timeout, env={}, cwd="/", **creds)
            if result.returncode == 0 and len(result.stdout) < 1024:
                reply = json.loads(result.stdout)
                if type(reply) is dict and list(reply) == ["ready"] and reply["ready"] is True:
                    return
            detail = result.stderr.decode(errors="replace").strip()[-400:]
        except (ValueError, subprocess.TimeoutExpired) as error:
            detail = type(error).__name__
        finally:
            os.close(r)
        if attempt + 1 < attempts:
            time.sleep(0.25)
    journal = sandbox_journal(service)
    raise RuntimeError("Installed Claude sandbox failed HEALTH as registered peer"
                       + ("\nBridge: " + detail if detail else "")
                       + ("\nSandbox journal:\n" + journal if journal else ""))


def switch(home, key):
    link = home / "current"
    if key is None:
        link.unlink(missing_ok=True)
        return
    with tempfile.TemporaryDirectory(dir=home) as tmp:
        nxt = Path(tmp) / "current"
        nxt.symlink_to(key)
        nxt.replace(link)


def prune(home, prefix, keep):
    # The pointer has already switched under the installer lock. New launches
    # cannot select retired generations. Include queued/in-transition instances.
    for attempt in range(3):
        if not command("/usr/bin/systemctl", "list-units", "--all", "--no-legend",
                       "--state=activating,active,reloading,deactivating", prefix + "@*.service"):
            break
        if attempt == 2:
            return
        time.sleep(0.1)  # let the completed HEALTH instance leave its cgroup
    for old in home.glob("gen-*"):
        if (old.name in keep or not re.fullmatch("gen-[a-f0-9]{64}", old.name)
                or not trusted(old).is_dir() or {p.name for p in old.iterdir()} != set(FILES)):
            continue
        for n in FILES:
            trusted(old / n).unlink()
        old.rmdir()


def generation(home, source, args, arch):
    with tempfile.TemporaryDirectory(dir=home) as tmp:
        stage = Path(tmp)
        for name in FILES[:2]:
            data = trusted(source / name).read_bytes()
            compile(data, name, "exec")
            (stage / name).write_bytes(data)
        fetch(stage, args, arch)
        hashes = [digest(stage / name).hexdigest() for name in FILES]
        key = "gen-" + hashlib.sha256("".join(hashes).encode()).hexdigest()
        dest = home / key
        if not dest.exists():
            # A busy installation may defer pruning until the next maintenance
            # window. Identical verified CLIs still occupy only one binary inode.
            previous = home / "current" / "claude"
            if previous.exists():
                old = trusted(previous.resolve())
                if old.parent.parent == home and digest(old).hexdigest() == hashes[-1]:
                    (stage / "claude").unlink()
                    os.link(old, stage / "claude")
            for name in FILES:
                (stage / name).chmod(0o555 if name == "claude" else 0o444)
            stage.chmod(0o755)
            stage.rename(dest)
        else:
            require(all(digest(trusted(dest / n)).hexdigest() == h for n, h in zip(FILES, hashes)),
                    "Existing generation differs")
        return key


def check_registration(args):
    """Read-only fast path; usable by the installer peer without root."""
    service = args.service
    require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}", service), "Invalid service name")
    home = BASE / service
    record = json.loads(trusted(home / "owner.json").read_text())
    root = args.install_dir.resolve(strict=True)
    require(not record.get("removed") and record["install"] == str(root) and record["service"] == service
            and record.get("gatewayFile") == (str(args.gateway_file) if args.gateway_file else None)
            and record.get("mcpPort") == args.mcp_port and record["peer"] == args.peer_uid
            and os.readlink(home / "current") == record["generation"], "Registered target differs")
    for suffix in (".service", "-worker.service"):
        unit = service + suffix
        wd = command("/usr/bin/systemctl", "show", "-p", "WorkingDirectory", "--value", unit)
        who = command("/usr/bin/systemctl", "show", "-p", "User", "--value", unit) or "root"
        uid = int(who) if who.isdigit() else pwd.getpwnam(who).pw_uid
        require(wd and Path(wd).resolve() == root and uid == args.peer_uid, "Effective application target differs")
    prefix = "metis-claude-" + service
    account = "mc-" + hashlib.sha256(service.encode()).hexdigest()[:20]
    require(pwd.getpwnam(account).pw_uid == record["uid"], "Runtime identity differs")
    for name, body in units(service, args.peer_uid, account, home, args.mcp_port, record.get("gatewayFile"),
                            record.get("managedRuntime")).items():
        require(trusted(UNITS / name).read_bytes() == body.encode(), "Native unit differs")
    instance = prefix + "@probe.service"
    effective = dict(s.split("=", 1) for s in shlex.split(command("/usr/bin/systemctl","show","-p",
                          "Environment","--value",instance)) if "=" in s)
    require(effective.get("METIS_CLAUDE_PEER_UID") == str(args.peer_uid)
            and effective.get("METIS_CLAUDE_MCP_URL") == f"http://127.0.0.1:{args.mcp_port}/mcp"
            and command("/usr/bin/systemctl","show","-p","User","--value",instance) == account,
            "Effective runtime peer, gateway or service identity differs")
    for unit, name in [(prefix + ".socket", prefix + ".socket"), (instance, prefix + "@.service")]:
        require(command("/usr/bin/systemctl","show","-p","FragmentPath","--value",unit) == str(UNITS / name)
                and command("/usr/bin/systemctl","show","-p","NeedDaemonReload","--value",unit) == "no"
                and not command("/usr/bin/systemctl","show","-p","DropInPaths","--value",unit),
                "Native systemd configuration is stale or overridden")
    require(command("/usr/bin/systemctl","is-active",prefix + ".socket") == "active" and
            command("/usr/bin/systemctl","show","-p","UnitFileState","--value",prefix + ".socket") == "enabled",
            "Native socket is not active and persistently enabled")
    s = (RUN / prefix / "control.sock").lstat()
    require(stat.S_ISSOCK(s.st_mode) and stat.S_IMODE(s.st_mode) == 0o600 and s.st_uid == args.peer_uid,
            "Effective socket ownership differs")
    health(home, service, args.peer_uid)


def provision(args):
    trusted(HERE)
    service = args.service
    require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}", service), "Invalid service name")
    require(os.geteuid() == 0, "Operator root access required")
    arch = {"x86_64": "x64", "aarch64": "arm64"}[platform.machine()]
    require(args.install_dir.is_absolute(), "Expected absolute installation root")
    root = str(args.install_dir.resolve())
    require(root != "/", "Invalid installation directory")
    peer = args.peer_uid
    account = "mc-" + hashlib.sha256(service.encode()).hexdigest()[:20]
    prefix = "metis-claude-" + service
    home = BASE / service
    marker = home / "owner.json"
    trusted(BASE.parent)
    if args.action == "remove" and not home.exists():
        return
    BASE.mkdir(mode=0o755, exist_ok=True)
    trusted(BASE)
    with (BASE / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        record = None
        if home.exists():
            trusted(home)
            record = json.loads(trusted(marker).read_text())
            require(record["install"] == root and record["service"] == service, "Different installation owns this service")
        elif args.action == "remove":
            return
        if args.action == "provision":
            for suffix in (".service", "-worker.service"):
                unit = service + suffix
                try:
                    state = subprocess.run(["/usr/bin/systemctl", "show", "--all", "-p", "LoadState",
                                            "--value", unit], capture_output=True, text=True, env=ENV)
                except FileNotFoundError:
                    raise SystemExit(SYSTEMD_MISSING_MESSAGE) from None
                if state.stdout.strip() == "not-found":
                    continue  # installer registers host units after preflight
                if state.returncode != 0 or state.stdout.strip() != "loaded":
                    raise SystemExit("Error: UPDATE_FAILED: Cannot resolve the systemd unit " + unit
                                     + ". Claude preparation reads the installed Metis units through systemd, which is "
                                     "not usable on this host (no running systemd, e.g. a container or WSL). Run "
                                     "--prepare-claude or the installer on a systemd host.")
                explicit = {"METIS_CLAUDE_CLI_SIGN_IN_URL", "METIS_CLAUDE_CLI_ENROLL_SOCKET", "METIS_CLAUDE_CODE_CLI"}
                settings = shlex.split(command("/usr/bin/systemctl", "show", "-p", "Environment", "--value", unit))
                if any(k in explicit and v.strip() for k, _, v in (s.partition("=") for s in settings)):
                    print("Leaving explicitly configured Claude setup unchanged.")
                    return
                wd = command("/usr/bin/systemctl", "show", "-p", "WorkingDirectory", "--value", unit)
                who = command("/usr/bin/systemctl", "show", "-p", "User", "--value", unit) or "root"
                uid = int(who) if who.isdigit() else pwd.getpwnam(who).pw_uid
                require(wd and str(Path(wd).resolve()) == root and uid == peer, "Existing unit/peer mismatch: " + unit)
        if args.action == "remove":
            peer = record["peer"]
            if record.get("removed"):
                return
        else:
            require(peer is not None, "Specify web/worker --peer-uid")
            pwd.getpwuid(peer)
            if record:
                require(record["peer"] == peer, "Registered peer UID differs")
        require(0 < args.mcp_port <= 65535, "Invalid MCP port")
        managed = getattr(args, "managed_runtime", None) or (record or {}).get("managedRuntime")
        if managed and not (MANAGED_RE.fullmatch(managed) and ".." not in Path(managed).parts):
            print("Ignoring an unsupported managed runtime path; the Claude CLI keeps its installed version.")
            managed = None
        synced = (record or {}).get("cliVersion")
        if (args.action == "provision" and not getattr(args, "cli_version", None) and not args.artifact and synced
                and VERSION_RE.fullmatch(synced) and parse_version(synced) > parse_version(VERSION)):
            args.cli_version = synced  # a newer synced CLI survives ordinary re-provisioning
        names = [prefix + ".socket", prefix + "@.service", prefix + "-cli-sync.service", prefix + "-cli-sync.timer"]
        # Remember the registry for later unattended CLI alignment (no fixed host in code).
        registry = (record or {}).get("registry")
        try:
            registry = registry_base(args) if (args.registry or not args.artifact) else registry
        except ValueError:
            pass
        trusted(UNITS)
        paths = command("/usr/bin/systemd-analyze", "unit-paths").splitlines()
        for name in names:
            file = UNITS / name
            for directory in map(Path, paths):
                if directory == UNITS:
                    continue
                require(not os.path.lexists(directory / name), "External unit: " + name)
            for directory in map(Path, paths):
                require(not (directory / (name + ".d")).exists(), "Custom unit drop-in: " + name)
            if os.path.lexists(file):
                require(record and record.get("units", {}).get(name) == digest(trusted(file)).hexdigest(),
                        "External or modified unit: " + name)
        if args.action == "remove":
            if command("/usr/bin/systemctl", "list-units", "--no-legend", "--state=active,activating",
                       prefix + "@*.service"):
                raise ValueError("Active Claude connections; retry uninstall when idle")
            subprocess.run(["/usr/bin/systemctl", "disable", "--now", prefix + "-cli-sync.timer"],
                           capture_output=True, env=ENV)
            command("/usr/bin/systemctl", "disable", "--now", prefix + ".socket")
            if command("/usr/bin/systemctl", "list-units", "--no-legend", "--state=active,activating,deactivating",
                       prefix + "@*.service"):
                command("/usr/bin/systemctl", "enable", "--now", prefix + ".socket")
                raise ValueError("A connection arrived during uninstall; retry when idle")
            for name in names:
                (UNITS / name).unlink(missing_ok=True)
            command("/usr/bin/systemctl", "daemon-reload")
            # Only remove files we created, never unknown operator files or credentials.
            for link in (*FILES, "current"):
                if (home / link).is_symlink():
                    (home / link).unlink()
            for old in home.glob("gen-*"):
                if not re.fullmatch("gen-[a-f0-9]{64}", old.name) or not trusted(old).is_dir():
                    continue
                for item in FILES:
                    (old / item).unlink(missing_ok=True)
                if not any(old.iterdir()):
                    old.rmdir()
            (home / "operator.py").unlink(missing_ok=True)
            # Credentials outlive uninstall. Reserve their binding so another install
            # cannot claim the retained uid/state merely by recycling the service name.
            record.update(units={}, removed=True)
            write_atomic(marker, json.dumps(record).encode(), 0o644)
            return
        require(os.access("/usr/bin/bwrap", os.X_OK), "Install distribution bubblewrap before provisioning")
        ensure_userns()
        gateway = gateway_source(args.gateway_file)
        source = args.helpers or HERE.parent.parent / "services/claude-native"
        owned = record is not None
        if not owned:
            home.mkdir(mode=0o755)
        try:
            key = generation(home, source, args, arch)
            try:
                entry = pwd.getpwnam(account)
                require(record and record.get("uid") == entry.pw_uid, "Refusing an unregistered or replaced service identity")
            except KeyError:
                require(not record, "Registered service identity is missing; operator recovery required")
                require(not os.path.lexists(Path("/var/lib") / prefix), "Refusing unregistered service state")
                command("/usr/sbin/useradd", "--system", "--user-group", "--no-create-home",
                        "--home-dir", "/var/lib/" + prefix, "--comment", "Metis Claude " + service,
                        "--shell", "/usr/sbin/nologin", account)
                entry = pwd.getpwnam(account)
            require(entry.pw_uid not in (0, peer) and entry.pw_gecos == "Metis Claude " + service
                    and entry.pw_dir == "/var/lib/" + prefix and entry.pw_shell == "/usr/sbin/nologin",
                    "Service identity collision")
            state = Path("/var/lib") / prefix
            if os.path.lexists(state):
                s = state.lstat()
                require(stat.S_ISDIR(s.st_mode) and s.st_uid == entry.pw_uid and not s.st_mode & 0o077,
                        "Refusing foreign or insecure state directory")
            socketdir = RUN / prefix
            if os.path.lexists(socketdir):
                require(trusted(socketdir).is_dir(), "Unsafe socket directory")
                sock = socketdir / "control.sock"
                if os.path.lexists(sock):
                    ss = sock.lstat()
                    require(record and stat.S_ISSOCK(ss.st_mode) and ss.st_uid == peer and
                            stat.S_IMODE(ss.st_mode) == 0o600, "Refusing foreign control socket")
            rendered = units(service, peer, account, home, args.mcp_port, gateway, managed)
            for name in FILES:
                link = home / name
                require(not os.path.lexists(link) or (link.is_symlink() and os.readlink(link) == "current/" + name),
                        "Refusing foreign payload entry: " + name)
            sockunit = prefix + ".socket"
            previous = os.readlink(home / "current") if (home / "current").is_symlink() else None
            require(previous is None or re.fullmatch("gen-[a-f0-9]{64}", previous), "Invalid current generation")
            rollback = previous if previous != key else (record or {}).get("rollback")
            newrecord = dict(service=service, install=root, peer=peer, uid=entry.pw_uid, mcpPort=args.mcp_port,
                             generation=key, rollback=rollback, gatewayFile=gateway,
                             cliVersion=cli_version(args), **({"managedRuntime": managed} if managed else {}),
                             **({"registry": registry} if registry else {}),
                             units={n: hashlib.sha256(v.encode()).hexdigest() for n, v in rendered.items()})
            snapshot = {p: (p.read_bytes(), stat.S_IMODE(p.stat().st_mode)) if p.exists() else None
                        for p in (marker, home / "operator.py", *(UNITS / n for n in names))}
            had_units = snapshot[UNITS / sockunit] is not None
            active = had_units and command("/usr/bin/systemctl","show","-p","ActiveState","--value",sockunit) == "active"
            enabled = had_units and command("/usr/bin/systemctl","show","-p","UnitFileState","--value",sockunit) == "enabled"
            added_links = []
            touched_socket = False
            touched_timer = False
            timer_was_enabled = subprocess.run(
                ["/usr/bin/systemctl", "is-enabled", "--quiet", prefix + "-cli-sync.timer"], env=ENV,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
            owned = True
            try:
                for name in FILES:
                    link = home / name
                    if not link.is_symlink():
                        link.symlink_to("current/" + name)
                        added_links.append(link)
                switch(home, key)
                for name, value in rendered.items():
                    write_atomic(UNITS / name, value.encode(), 0o644)
                command("/usr/bin/systemctl", "daemon-reload")
                touched_socket = True
                command("/usr/bin/systemctl", "enable", "--now", sockunit)
                health(home, service, peer)
                timer = prefix + "-cli-sync.timer"
                if timer in rendered:
                    touched_timer = True
                    command("/usr/bin/systemctl", "enable", "--now", timer)
                write_atomic(home / "operator.py", HERE.read_bytes(), 0o444)
                write_atomic(marker, json.dumps(newrecord).encode(), 0o644)
            except Exception as failure:
                errors = []
                def restore(fn, *argv, **kwargs):
                    try:
                        fn(*argv, **kwargs)
                    except Exception as err:
                        errors.append(str(err))
                restore(switch, home, previous)
                if touched_timer and not timer_was_enabled:
                    restore(command, "/usr/bin/systemctl", "disable", "--now", prefix + "-cli-sync.timer")
                if touched_socket:
                    if not enabled:
                        restore(command, "/usr/bin/systemctl", "disable", sockunit)
                    if not active:
                        restore(command, "/usr/bin/systemctl", "stop", sockunit)
                for path, saved in snapshot.items():
                    if saved is None:
                        restore(path.unlink, missing_ok=True)
                    else:
                        restore(write_atomic, path, *saved)
                for link in added_links:
                    restore(link.unlink, missing_ok=True)
                if not record:
                    # State may already exist; do not delete it or recycle its uid.
                    restore(write_atomic, marker, json.dumps(dict(service=service, install=root, peer=peer,
                            uid=entry.pw_uid, removed=True, units={})).encode(), 0o644)
                restore(command, "/usr/bin/systemctl", "daemon-reload")
                if active:
                    restore(command, "/usr/bin/systemctl", "start", sockunit)
                if enabled:
                    restore(command, "/usr/bin/systemctl", "enable", sockunit)
                if active and previous:
                    restore(health, home, service, peer)
                if errors:
                    raise RuntimeError("Claude rollback needs operator recovery: " + "; ".join(errors)) from failure
                prune(home, prefix, {previous, (record or {}).get("rollback")})
                raise
            prune(home, prefix, {key, rollback})
        finally:
            if not owned:
                shutil.rmtree(home)


def sync_cli(args):
    """Install the managed runtime's Claude Code version if it differs (root timer)."""
    require(os.geteuid() == 0, "Operator root access required")
    service = args.service
    require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}", service), "Invalid service name")
    home = BASE / service
    record = json.loads(trusted(home / "owner.json").read_text())
    if record.get("removed") or not record.get("managedRuntime"):
        print("No managed Claude runtime is registered; nothing to align.")
        return
    try:
        target = managed_cli_version(record["managedRuntime"])
    except (OSError, ValueError, KeyError) as error:
        print("Managed Claude runtime is not readable yet:", error)
        return
    current = record.get("cliVersion") or VERSION
    if target == current:
        print("Claude CLI already matches the managed runtime:", target)
        return
    if parse_version(target) < parse_version(VERSION):
        print("Managed runtime", target, "is older than the reviewed baseline", VERSION, "- keeping", current)
        return
    generation_dir = home / os.readlink(home / "current")
    require(re.fullmatch("gen-[a-f0-9]{64}", generation_dir.name), "Invalid current generation")
    provision(argparse.Namespace(
        action="provision", service=service, install_dir=Path(record["install"]), peer_uid=record["peer"],
        helpers=generation_dir, artifact=None, registry=args.registry or record.get("registry"),
        gateway_file=Path(record["gatewayFile"]) if record.get("gatewayFile") else None,
        mcp_port=record["mcpPort"], dry_run=False, cli_version=target, managed_runtime=record["managedRuntime"]))
    print("Claude CLI aligned with the managed runtime:", current, "->", target)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action", choices=["provision", "remove", "check", "sync-cli"])
    p.add_argument("--service", required=True)
    p.add_argument("--install-dir", type=Path)
    p.add_argument("--cli-version", help="Claude Code version; newer than the baseline is verified against the registry")
    p.add_argument("--managed-runtime", help="<data dir>/agent-runtimes/claude; the CLI follows its Claude Code version")
    p.add_argument("--peer-uid", type=int)
    p.add_argument("--helpers", type=Path)
    p.add_argument("--artifact", type=Path)
    p.add_argument("--registry")
    p.add_argument("--gateway-file", type=Path, help="Trusted active-endpoint.json; snapshotted per connection")
    p.add_argument("--mcp-port", type=int, default=8787)
    p.add_argument("--dry-run", action="store_true")
    args = p.parse_args()
    if not args.dry_run:
        os.umask(0o022)
        if args.action == "sync-cli":
            sync_cli(args)
        else:
            require(args.install_dir is not None, "--install-dir is required")
            if args.action == "check":
                check_registration(args)
            else:
                provision(args)

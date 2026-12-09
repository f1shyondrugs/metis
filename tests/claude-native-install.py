"""Synthetic-only integration: stub system users/units, never call systemctl or useradd."""
import base64
import hashlib
import importlib.util
import io
import json
import os
import subprocess
import sys
import tarfile
import tempfile
import types
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("provisioner", ROOT / "scripts/claude-native-install.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class NativeInstall(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.units = self.root / "units"
        self.units.mkdir()
        self.base = self.root / "lib"
        self.helpers = self.root / "helpers"
        self.helpers.mkdir()
        for name in m.FILES[:2]:
            (self.helpers / name).write_text("generation=1\n")
        self.args = types.SimpleNamespace(action="provision", service="fixture-alpha", install_dir=self.root / "app",
                    peer_uid=8123, helpers=self.helpers, registry=None, artifact=self.root / "artifact.tgz", mcp_port=9876, gateway_file=None)
        self.calls = []
        self.active = ""
        self.users = {}
        def command(*a):
            self.calls.append(a)
            if a[0].endswith("systemd-analyze"): return str(self.units)
            if a[0].endswith("useradd"):
                self.users[a[-1]] = types.SimpleNamespace(pw_dir=a[a.index("--home-dir")+1],
                    pw_gecos=a[a.index("--comment")+1],pw_shell="/usr/sbin/nologin",pw_uid=8111)
            if "list-units" in a: return self.active
            return ""
        for key,value in dict(BASE=self.base,UNITS=self.units,command=command,trusted=lambda p:p).items():
            stack.enter_context(patch.object(m,key,value))
        stack.enter_context(patch.object(m.os,"access",return_value=True))
        stack.enter_context(patch.object(m.os,"geteuid",return_value=0))
        stack.enter_context(patch.object(m.platform,"machine",return_value="x86_64"))
        stack.enter_context(patch.object(m.pwd,"getpwuid",return_value=object()))
        stack.enter_context(patch.object(m.pwd,"getpwnam",side_effect=self.users.__getitem__))
        stack.enter_context(patch.object(m.subprocess,"run",return_value=types.SimpleNamespace(stdout="not-found",returncode=4)))
        self.probe=stack.enter_context(patch.object(m,"health"))
        self.userns=stack.enter_context(patch.object(m,"ensure_userns"))
        self.package()
        stack.enter_context(patch.dict(m.PINS,{"x64":self.pin()}))

    def package(self, name="@anthropic-ai/claude-code-linux-x64"):
        with tarfile.open(self.args.artifact,"w:gz") as t:
            for n,data in [("package/claude",b"never executed"),("package/package.json",
                 json.dumps({"name":name,"version":m.VERSION}).encode())]:
                h=tarfile.TarInfo(n)
                h.size=len(data)
                t.addfile(h,io.BytesIO(data))

    def pin(self):
        return base64.b64encode(hashlib.sha512(self.args.artifact.read_bytes()).digest()).decode()

    def test_registration_update_and_removal(self):
        a=self.args
        m.provision(a)
        home=self.base/a.service
        old=(home/"current").resolve()
        socket=self.units/("metis-claude-"+a.service+".socket")
        unit=self.units/("metis-claude-"+a.service+"@.service")
        self.assertIn("os.path.realpath("+repr(str(home/"current/runtime.py"))+")",unit.read_text())
        self.assertIn("Environment=METIS_CLAUDE_PEER_UID=8123",unit.read_text())
        self.assertIn("StateDirectoryMode=0700",unit.read_text())
        self.assertIn("SocketMode=0600",socket.read_text())
        self.assertIn("Accept=yes",socket.read_text())
        self.assertEqual((home/"claude").stat().st_mode & 0o777,0o555)
        m.provision(a)
        self.assertEqual(old,(home/"current").resolve())
        (self.helpers/"runtime.py").write_text("generation=2")
        m.provision(a)
        self.assertNotEqual(old,(home/"current").resolve())
        self.assertEqual((old/"runtime.py").read_text(),"generation=1\n")
        self.assertFalse(any("restart" in c or "stop" in c for c in self.calls))
        self.assertTrue(all(c[-1].endswith(".socket") for c in self.calls if "enable" in c))
        a.service="fixture-beta"; a.install_dir=self.root/"app2"
        m.provision(a)
        a.action="remove"; a.service="fixture-alpha"
        with self.assertRaisesRegex(ValueError,"Different installation"): m.provision(a)
        a.install_dir=self.root/"app"
        self.active="in flight"
        with self.assertRaisesRegex(ValueError,"Active Claude"): m.provision(a)
        self.active=""
        (home/"operator-notes").write_text("preserve")
        m.provision(a)
        self.assertFalse(socket.exists())
        self.assertFalse(unit.exists())
        self.assertTrue((home/"operator-notes").exists())
        self.assertTrue((self.base/"fixture-beta"/"bridge.py").is_file())
        a.action="provision"; a.install_dir=self.root/"different"
        with self.assertRaisesRegex(ValueError,"Different installation"): m.provision(a)
        a.install_dir=self.root/"app"
        m.provision(a)
        self.assertTrue((home/"bridge.py").is_file())

    def test_settings_check_requires_effective_target_peer_gateway_and_health(self):
        import socket
        a=self.args
        a.install_dir.mkdir()
        m.provision(a)
        prefix="metis-claude-"+a.service
        d=self.root/prefix;d.mkdir()
        account="mc-"+hashlib.sha256(a.service.encode()).hexdigest()[:20]
        values={"peer":a.peer_uid,"gateway":9876,"directory":str(a.install_dir)}
        def show(*args):
            prop=args[args.index("-p")+1] if "-p" in args else None
            unit=args[-1]
            if "is-active" in args:return "active"
            if prop=="User":return account if "@" in unit else str(values["peer"])
            if prop=="WorkingDirectory":return values["directory"]
            if prop=="Environment":return f"METIS_CLAUDE_PEER_UID={a.peer_uid} METIS_CLAUDE_MCP_URL=http://127.0.0.1:{values['gateway']}/mcp"
            if prop=="FragmentPath":return str(self.units/unit.replace("@probe","@"))
            if prop=="NeedDaemonReload":return "no"
            if prop=="UnitFileState":return values.get("enablement","enabled")
            return ""
        with socket.socket(socket.AF_UNIX) as sock:
            address=d/"control.sock";sock.bind(str(address));address.chmod(0o600)
            with patch.object(m,"RUN",self.root),patch.object(m,"command",side_effect=show):
                # Isolate host ownership without touching OS users or chown.
                saved=Path.lstat
                def lstat(path):
                    s=saved(path)
                    return types.SimpleNamespace(st_mode=s.st_mode,st_uid=a.peer_uid) if path==address else s
                with patch.object(Path,"lstat",lstat):
                    m.check_registration(a)
                    self.probe.assert_called_with(self.base/a.service,a.service,a.peer_uid)
                    values["enablement"]="disabled"
                    with self.assertRaisesRegex(ValueError,"persistently enabled"): m.check_registration(a)
                    values["enablement"]="enabled"
                    for key,wrong in [("gateway",9999),("peer",8124),("directory","/other")]:
                        old=values[key];values[key]=wrong
                        with self.assertRaises(ValueError):m.check_registration(a)
                        values[key]=old
                    self.probe.side_effect=RuntimeError("unhealthy")
                    with self.assertRaises(RuntimeError):m.check_registration(a)

    def test_bad_integrity_or_alias_never_registers(self):
        self.args.artifact.write_bytes(b"modified")
        with self.assertRaisesRegex(ValueError,"SHA512"): m.provision(self.args)
        self.package("unverified-alias")
        with patch.dict(m.PINS,{"x64":self.pin()}),self.assertRaisesRegex(ValueError,"identity"): m.provision(self.args)
        self.assertEqual(list(self.units.iterdir()),[])
        self.assertFalse(self.users)
        self.assertFalse((self.base/self.args.service).exists())

    def test_rollback_restores_registration_unit_bytes_and_active_socket(self):
        a=self.args
        m.provision(a)
        h=self.base/a.service
        (h/"private-note").write_text("keep")
        files=[h/"owner.json",h/"operator.py",*self.units.iterdir()]
        old=[f.read_bytes() for f in files]
        key=os.readlink(h/"current")
        self.probe.side_effect=[RuntimeError("unhealthy"),None]
        oldcmd=m.command
        def systemctl(*args):
            if "ActiveState" in args:return "active"
            if "UnitFileState" in args:return "enabled"
            return oldcmd(*args)
        (self.helpers/"runtime.py").write_text("generation=2")
        a.mcp_port+=1;self.calls.clear()
        with patch.object(m,"command",side_effect=systemctl),self.assertRaisesRegex(RuntimeError,"unhealthy"):
            m.provision(a)
        self.assertEqual(os.readlink(h/"current"),key)
        self.assertEqual(old,[f.read_bytes() for f in files])
        self.assertTrue((h/"private-note").exists())
        self.assertFalse(any("stop" in c or "restart" in c or "disable" in c for c in self.calls))
        self.assertIn(("/usr/bin/systemctl","start","metis-claude-fixture-alpha.socket"),self.calls)

    def test_failed_first_socket_start_leaves_no_payload_or_unit(self):
        oldcmd=m.command
        def fail(*args):
            if "--now" in args and "enable" in args:raise RuntimeError("start failed")
            return oldcmd(*args)
        with patch.object(m,"command",side_effect=fail),self.assertRaisesRegex(RuntimeError,"start failed"):
            m.provision(self.args)
        h=self.base/self.args.service
        self.assertEqual(list(self.units.iterdir()),[])
        self.assertEqual([p.name for p in h.iterdir()],["owner.json"])
        self.assertTrue(json.loads((h/"owner.json").read_bytes())["removed"])
        m.provision(self.args) # UID reservation is recoverable

    def test_gc_preserves_inflight_and_shares_large_binary(self):
        h=self.base/self.args.service
        keys=[]
        for i in range(4):
            self.active="in flight" if i>=2 else ""
            (self.helpers/"runtime.py").write_text(f"generation={i}")
            m.provision(self.args);keys.append((h/"current").resolve())
        self.assertTrue(all(k.exists() for k in keys))
        self.assertEqual(len({(k/"claude").stat().st_ino for k in keys}),1)
        self.active=""
        m.provision(self.args)
        self.assertEqual(set(h.glob("gen-*")),set(keys[-2:]))

    def test_gateway_snapshot_pins_each_new_connection(self):
        import shlex
        ptr=self.root/"active-endpoint.json"
        ptr.write_text('{"version":1,"url":"http://127.0.0.1:8899"}')
        with patch.object(m,"trusted",side_effect=lambda p:p):
            gateway=m.gateway_source(ptr)
        unit=m.units("fixture",8123,"mc-x",self.root,9876,gateway)["metis-claude-fixture@.service"]
        self.assertIn('LoadCredential="gateway:'+str(ptr)+'"\n',unit)
        argv=shlex.split(next(s.removeprefix("ExecStart=") for s in unit.splitlines() if s.startswith("ExecStart=")))
        (self.root/"current").mkdir()
        (self.root/"current/runtime.py").write_text("import os; print(os.environ['METIS_CLAUDE_MCP_URL'])")
        cred=self.root/"gateway"
        # setUp mocks subprocess.run, so use Popen to execute the actual generated launcher.
        for port in (8899,8901):
            cred.write_text(json.dumps({"version":1,"url":f"http://127.0.0.1:{port}"}))
            with subprocess.Popen(argv,env={"CREDENTIALS_DIRECTORY":str(self.root)},stdout=subprocess.PIPE) as proc:
                self.assertEqual(proc.communicate()[0].strip(),f"http://127.0.0.1:{port}/mcp".encode())
                self.assertEqual(proc.returncode,0)
        cred.write_text('{"version":1,"url":"http://example.invalid:8000"}')
        with subprocess.Popen(argv,env={"CREDENTIALS_DIRECTORY":str(self.root)},stderr=subprocess.PIPE) as proc:
            proc.communicate();self.assertNotEqual(proc.returncode,0)

    def test_external_unit_not_adopted(self):
        (self.units/"metis-claude-fixture-alpha.socket").write_text("external")
        with self.assertRaisesRegex(ValueError,"External or modified"): m.provision(self.args)
        self.assertFalse(self.users)

    def test_modified_managed_unit_not_removed(self):
        m.provision(self.args)
        (self.units/"metis-claude-fixture-alpha.socket").write_text("custom")
        self.args.action="remove"
        with self.assertRaisesRegex(ValueError,"modified unit"): m.provision(self.args)
        self.assertFalse(any("disable" in c for c in self.calls))


class CliSync(NativeInstall):
    """The prepared CLI follows the managed runtime's Claude Code version."""
    NEW = "9.9.1"

    def managed(self, version):
        directory = self.root / "data" / "agent-runtimes" / "claude"
        package = directory / "rel-1" / "node_modules/@anthropic-ai/claude-agent-sdk"
        package.mkdir(parents=True, exist_ok=True)
        (package / "package.json").write_text(json.dumps({"version": "0.3.999", "claudeCodeVersion": version}))
        (directory / "active.json").write_text(json.dumps({"version": "0.3.999", "release": "rel-1", "tracking": "latest"}))
        return directory

    def newer_package(self, version):
        with tarfile.open(self.args.artifact, "w:gz") as t:
            for n, data in [("package/claude", b"newer, never executed"), ("package/package.json",
                 json.dumps({"name": "@anthropic-ai/claude-code-linux-x64", "version": version}).encode())]:
                h = tarfile.TarInfo(n); h.size = len(data); t.addfile(h, io.BytesIO(data))
        integrity = "sha512-" + base64.b64encode(hashlib.sha512(self.args.artifact.read_bytes()).digest()).decode()
        original = m.command
        artifact = self.args.artifact
        def command(*a):
            if a[0].endswith("curl"):
                url = a[-1]
                if "--output" in a:
                    Path(a[a.index("--output") + 1]).write_bytes(artifact.read_bytes())
                    return ""
                self.calls.append(("metadata", url))
                return json.dumps({"name": "@anthropic-ai/claude-code-linux-x64", "version": version,
                                   "dist": {"integrity": integrity}})
            return original(*a)
        patcher = patch.object(m, "command", command)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.args.registry = "https://registry.example.test"

    def test_managed_version_is_read_and_validated(self):
        directory = self.managed(self.NEW)
        self.assertEqual(m.managed_cli_version(str(directory)), self.NEW)
        (directory / "active.json").write_text(json.dumps({"release": "../escape"}))
        with self.assertRaises(ValueError): m.managed_cli_version(str(directory))
        with self.assertRaises(ValueError): m.managed_cli_version("/tmp/elsewhere")
        self.managed("not-a-version")
        with self.assertRaises(ValueError): m.managed_cli_version(str(directory))

    def test_newer_cli_is_verified_against_the_registry_and_timer_installed(self):
        a = self.args
        directory = self.managed(self.NEW)
        self.newer_package(self.NEW)
        a.cli_version = self.NEW; a.managed_runtime = str(directory)
        m.provision(a)
        home = self.base / a.service
        record = json.loads((home / "owner.json").read_text())
        self.assertEqual(record["cliVersion"], self.NEW)
        self.assertEqual(record["managedRuntime"], str(directory))
        self.assertEqual(record["registry"], "https://registry.example.test", "the unattended timer reuses this registry")
        self.assertEqual((home / "claude").read_bytes(), b"newer, never executed")
        self.assertIn(("metadata", "https://registry.example.test/@anthropic-ai/claude-code-linux-x64/" + self.NEW), self.calls)
        timer = self.units / ("metis-claude-" + a.service + "-cli-sync.timer")
        service = self.units / ("metis-claude-" + a.service + "-cli-sync.service")
        self.assertIn("OnUnitActiveSec=15min", timer.read_text())
        self.assertIn(str(home / "operator.py") + " sync-cli --service " + a.service, service.read_text())
        self.assertTrue(any("enable" in c and c[-1].endswith("-cli-sync.timer") for c in self.calls))
        # Ordinary re-provisioning (e.g. a release update) keeps the synced CLI.
        a.cli_version = None; a.managed_runtime = None; a.artifact = None
        m.provision(a)
        self.assertEqual(json.loads((home / "owner.json").read_text())["cliVersion"], self.NEW)
        self.assertEqual(json.loads((home / "owner.json").read_text())["managedRuntime"], str(directory))

    def test_tampered_bytes_and_downgrades_are_refused(self):
        a = self.args
        self.newer_package(self.NEW)
        a.artifact.write_bytes(a.artifact.read_bytes() + b"tampered")
        a.cli_version = self.NEW
        with self.assertRaisesRegex(ValueError, "SHA512"): m.provision(a)
        a.cli_version = "1.0.0"
        with self.assertRaisesRegex(ValueError, "older than the reviewed baseline"): m.provision(a)

    def test_sync_cli_follows_the_managed_runtime_and_is_idempotent(self):
        a = self.args
        directory = self.managed(m.VERSION)
        a.managed_runtime = str(directory)
        m.provision(a)
        home = self.base / a.service
        calls = []
        with patch.object(m, "provision", side_effect=lambda ns: calls.append(ns)):
            m.sync_cli(types.SimpleNamespace(service=a.service, registry=None))
            self.assertEqual(calls, [], "same version: nothing to do")
            self.managed(self.NEW)
            m.sync_cli(types.SimpleNamespace(service=a.service, registry=None))
            self.assertEqual(calls[-1].cli_version, self.NEW)
            self.assertEqual(calls[-1].helpers, home / os.readlink(home / "current"))
            self.assertEqual(calls[-1].peer_uid, 8123)
            self.managed("1.0.0")
            m.sync_cli(types.SimpleNamespace(service=a.service, registry=None))
            self.assertEqual(len(calls), 1, "never below the reviewed baseline")


class Probe(unittest.TestCase):
    def test_fixed_installed_bridge_health_over_unix_socket(self):
        import array, shutil, socket, stat, struct, threading
        with tempfile.TemporaryDirectory() as d:
            h=Path(d);gen=h/"gen-test";gen.mkdir()
            shutil.copyfile(ROOT/"services/claude-native/bridge.py",gen/"bridge.py")
            (h/"current").symlink_to(gen.name)
            (h/"bridge.py").symlink_to("current/bridge.py")
            sd=h/"metis-claude-fixture";sd.mkdir()
            result=[]
            with socket.socket(socket.AF_UNIX) as server:
                server.bind(str(sd/"control.sock"));server.listen(1);server.settimeout(4)
                def receive():
                    with server.accept()[0] as c:
                        c.settimeout(3)
                        head,anc,*_=c.recvmsg(4,socket.CMSG_SPACE(12))
                        meta=json.loads(c.recv(struct.unpack("!I",head)[0],socket.MSG_WAITALL))
                        fds=array.array("i");fds.frombytes(anc[0][2])
                        try:
                            result.append((meta,len(fds),all(stat.S_ISFIFO(os.fstat(i).st_mode) for i in fds)))
                            os.write(fds[1],b'{"ready":true}'); c.sendall(bytes([0]))
                        finally:
                            for i in fds:os.close(i)
                t=threading.Thread(target=receive,daemon=True);t.start()
                with patch.object(m,"RUN",h),patch.object(m,"trusted",side_effect=lambda p:p):
                    m.health(h,"fixture",os.getuid(),attempts=1,timeout=4)
                t.join(timeout=4)
                self.assertEqual(result,[({"v":1,"op":"health"},3,True)])

    def test_real_pipe_fd3_contract_retry_timeout_and_exit_code(self):
        import time
        with tempfile.TemporaryDirectory() as d:
            h=Path(d);gen=h/"gen-test";gen.mkdir()
            (h/"current").symlink_to(gen.name)
            (h/"bridge.py").symlink_to("current/bridge.py")
            bridge=gen/"bridge.py"
            pre="""import os,stat,sys,json,time
assert all(stat.S_ISFIFO(os.fstat(i).st_mode) for i in range(4))
assert json.load(os.fdopen(3))=={'v':1,'op':'health'}
assert sys.stdin.read()==''
"""
            with patch.object(m,"trusted",side_effect=lambda p:p),patch.object(m,"sandbox_journal",return_value=""):
                bridge.write_text(pre+"print(json.dumps({'ready':True}))")
                m.health(h,"fixture",os.getuid(),attempts=1)
                for tail in ["print(json.dumps({'ready':1}))","print(json.dumps({'ready':True}));sys.exit(1)","time.sleep(10)"]:
                    bridge.write_text(pre+tail)
                    start=time.monotonic()
                    with self.assertRaisesRegex(RuntimeError,"HEALTH"):
                        m.health(h,"fixture",os.getuid(),attempts=2,timeout=0.15)
                    self.assertLess(time.monotonic()-start,3)

    def test_failed_health_reports_bridge_stderr_and_sandbox_journal(self):
        with tempfile.TemporaryDirectory() as d:
            h=Path(d);gen=h/"gen-test";gen.mkdir()
            (h/"current").symlink_to(gen.name)
            (h/"bridge.py").symlink_to("current/bridge.py")
            (gen/"bridge.py").write_text("import sys;sys.stderr.write('sandbox exited 1');sys.exit(1)")
            journal="bwrap: Can't mount proc on /newroot/proc: Operation not permitted"
            with patch.object(m,"trusted",side_effect=lambda p:p),patch.object(m,"sandbox_journal",return_value=journal):
                with self.assertRaises(RuntimeError) as caught:
                    m.health(h,"fixture",os.getuid(),attempts=1)
            self.assertIn("sandbox exited 1",str(caught.exception))
            self.assertIn("Can't mount proc",str(caught.exception))


class UserNamespaces(unittest.TestCase):
    def setUp(self):
        self.dir=tempfile.TemporaryDirectory();root=Path(self.dir.name)
        self.profile=root/"metis-bwrap";self.sysctl=root/"restrict";self.parser=root/"apparmor_parser"
        self.sysctl.write_text("1\n");self.parser.write_text("")
        self.loaded=[]
        for key,value in {"APPARMOR_PROFILE":self.profile,"APPARMOR_SYSCTL":self.sysctl,"APPARMOR_PARSER":self.parser}.items():
            p=patch.object(m,key,value);p.start();self.addCleanup(p.stop)
        p=patch.object(m,"command",side_effect=lambda *a:self.loaded.append(a) or "");p.start();self.addCleanup(p.stop)
        self.addCleanup(self.dir.cleanup)

    def test_working_userns_changes_nothing(self):
        with patch.object(m,"userns_probe",return_value=(True,"")):
            m.ensure_userns()
        self.assertFalse(self.profile.exists());self.assertEqual(self.loaded,[])

    def test_apparmor_restriction_gets_bwrap_only_profile(self):
        with patch.object(m,"userns_probe",side_effect=[(False,"setting up uid map: Permission denied"),(True,"")]):
            m.ensure_userns()
        text=self.profile.read_text()
        self.assertTrue(text.startswith(m.APPARMOR_MARKER))
        self.assertIn("profile metis-bwrap /usr/bin/bwrap flags=(unconfined)",text)
        self.assertIn("userns,",text)
        self.assertEqual(self.loaded,[(str(self.parser),"-r",str(self.profile))])
        self.assertEqual(self.sysctl.read_text(),"1\n")  # global restriction untouched

    def test_foreign_profile_and_unexplained_failure_are_refused(self):
        self.profile.write_text("profile something-else {}\n")
        with patch.object(m,"userns_probe",return_value=(False,"denied")),self.assertRaisesRegex(ValueError,"foreign AppArmor"):
            m.ensure_userns()
        self.sysctl.write_text("0\n")
        with patch.object(m,"userns_probe",return_value=(False,"denied")),self.assertRaisesRegex(RuntimeError,"user namespace: denied"):
            m.ensure_userns()


if __name__=="__main__":
    unittest.main()

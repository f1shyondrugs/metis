"""Native launch boundary test. No browser, account creation or public network."""
import importlib.util
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import unittest

SOURCE = Path(__file__).resolve().parents[1] / "services/ordinary-browser/launch.py"


class NativeBoundary(unittest.TestCase):
    @unittest.skipUnless(os.getuid() == 0 and shutil.which("bwrap"), "native Linux root/bwrap required")
    def test_namespace_and_pipe(self):
        with tempfile.TemporaryDirectory(prefix="ordinary-fixture-") as base, tempfile.TemporaryDirectory(prefix="metis-ordinary-") as tmp:
            root, stage = Path(base), Path(tmp)
            os.umask(0o022)
            root.chmod(0o755)
            for name in ("in", "out", "mirror"):
                (stage / name).mkdir()
            (stage / "in/selected").write_text("selected")
            (root / "not-mounted").write_text("private")
            shutil.copyfile(SOURCE, root / "launch.py")
            (root / "chromium").mkdir()
            exe = root / "chromium/chrome"
            exe.write_text("""#!/usr/bin/python3 -I
import os,socket,sys
assert os.geteuid() and os.getuid()==os.geteuid() and not os.getgroups()
assert 'CapEff:\\t0000000000000000' in open('/proc/self/status').read()
assert 'NoNewPrivs:\\t1' in open('/proc/self/status').read()
assert os.listdir('/sys')==[] if os.path.isdir('/sys') else True
assert not os.path.exists(sys.argv[-2])
stage=sys.argv[-1]
assert open(stage+'/in/selected').read()=='selected'
assert not os.access(stage+'/in/selected',os.W_OK)
open(stage+'/out/result','w').write('download')
assert os.read(3,4)==b'PING'
with socket.create_connection(('127.0.0.1',8123),timeout=2) as s:
 s.sendall(b'tunnel'); assert s.recv(8)==b'ACK'
assert not os.path.exists('/run/dbus/system_bus_socket')
assert all(line.split()[0]=='lo' for line in open('/proc/net/route').readlines()[1:])
os.write(4,b'PONG')
""")
            exe.chmod(0o755)
            with socket.socket(socket.AF_UNIX) as proxy:
                address = str(stage / "egress")
                proxy.bind(address)
                proxy.listen()
                proxy.settimeout(8)
                def respond():
                    try:
                        with proxy.accept()[0] as c:
                            if c.recv(6)==b'tunnel': c.sendall(b'ACK')
                    except TimeoutError:
                        pass
                responder=threading.Thread(target=respond,daemon=True)
                responder.start()
                # Root-only fixture injects the account and immutable bundle;
                # production lookup never accepts either from a request.
                child = """import os,sys,runpy
from types import SimpleNamespace
m=runpy.run_path(sys.argv[1]); fn=m['launch']; g=fn.__globals__
g['BASE']=sys.argv[2];g['RUNTIME']=sys.argv[2]+'/chromium'
g['pwd'].getpwnam=lambda _:SimpleNamespace(pw_uid=65534,pw_gid=65534,pw_shell='/bin/false')
g['pwd'].getpwall=lambda:[];g['grp'].getgrgid=lambda _:SimpleNamespace(gr_name=g['ACCOUNT'],gr_mem=[])
os.dup2(0,3);os.dup2(1,4)
fn(['--remote-debugging-pipe',sys.argv[2]+'/not-mounted',sys.argv[3]])
"""
                proc=subprocess.run([sys.executable,"-I","-c",child,str(SOURCE),base,tmp],
                    input=b"PING",capture_output=True,timeout=12,
                    env={"METIS_ORDINARY_SOCKET":address,"METIS_UPLOAD_MIRROR":"/legacy/file-uploads"})
                self.assertEqual(proc.returncode,0,proc.stderr.decode())
                self.assertEqual(proc.stdout,b"PONG")
                self.assertEqual((stage/"out/result").read_text(),"download")

    @unittest.skipUnless(os.getuid() == 0 and shutil.which("setpriv"), "requires native root launcher")
    def test_workspace_transfer_runs_as_mapped_uid(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            root.chmod(0o711)
            wrapper = root/"transfer.py"
            shutil.copyfile(SOURCE, wrapper)
            wrapper.chmod(0o444)
            workspace = root/"workspace"
            workspace.mkdir()
            os.chown(workspace,65534,65534)
            original = root/"root-only"
            original.write_text("fixture")
            original.chmod(0o600)
            def transfer(direction, path, data=b""):
                return subprocess.run(["setpriv","--reuid=65534","--regid=65534","--clear-groups","--no-new-privs",
                    "/usr/bin/python3","-I",str(wrapper),"transfer",direction,str(path)],input=data,capture_output=True,timeout=4)
            self.assertNotEqual(transfer("read",original).returncode,0)
            target = workspace/"download"
            written = transfer("write",target,b"selected")
            self.assertEqual(written.returncode,0,written.stderr.decode())
            self.assertEqual(target.stat().st_uid,65534)
            self.assertEqual(transfer("read",target).stdout,b"selected")
            self.assertNotEqual(transfer("write",target,b"replacement").returncode,0)
            (workspace/"alias").symlink_to(target)
            self.assertNotEqual(transfer("read",workspace/"alias").returncode,0)

    def test_refuses_sandbox_disabling_flag(self):
        fn=__import__("runpy").run_path(str(SOURCE))["launch"]
        with self.assertRaises(ValueError):
            fn(["--remote-debugging-pipe","--no-sandbox"])


if __name__=="__main__":
    unittest.main()

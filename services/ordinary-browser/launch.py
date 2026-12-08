#!/usr/bin/python3 -I
"""Playwright executablePath on the native root deployment. Never setuid."""
import asyncio
import os
import pwd
import grp
import re
import socket
import shutil
import stat
import sys

BASE = "/opt/metis-ordinary-browser"
RUNTIME = BASE + "/chromium"
ACCOUNT = "metis-ordinary-browser"


async def forward(reader, writer):
    try:
        other_r, other_w = await asyncio.open_unix_connection("/run/egress")
        async def pump(src, dst):
            while chunk := await src.read(65536):
                dst.write(chunk)
                await dst.drain()
            dst.write_eof()
        try:
            await asyncio.gather(pump(reader, other_w), pump(other_r, writer))
        finally:
            other_w.close()
    except (OSError, RuntimeError):
        pass
    finally:
        writer.close()


async def relay(listener):
    async with await asyncio.start_server(forward, sock=listener) as server:
        await server.serve_forever()


def inside(args):
    if os.getuid() == 0 or os.getgroups() or os.geteuid() != os.getuid():
        raise ValueError("unexpected identity")
    # Bind before fork, so Chromium cannot race relay startup. The relay has
    # neither Playwright pipe, nor any other inherited control descriptors.
    listener = socket.socket()
    listener.bind(("127.0.0.1", 8123))
    listener.listen(64)
    if os.fork() == 0:
        os.dup2(listener.fileno(), 0)
        os.closerange(1, os.sysconf("SC_OPEN_MAX"))
        asyncio.run(relay(socket.socket(fileno=0)))
        os._exit(0)
    listener.close()
    os.makedirs("/tmp/home", mode=0o700, exist_ok=True)
    # Playwright creates its own host-side temporary directory for lifecycle
    # accounting; never use or mount that profile inside the private browser.
    args = ["--user-data-dir=/tmp/profile" if a.startswith("--user-data-dir=") else a for a in args]
    os.execv("/browser/chrome", ["/browser/chrome", *args])


def launch(args):
    if os.geteuid() != 0 or "--remote-debugging-pipe" not in args or any(
        a.startswith(("--remote-debugging-port", "--no-sandbox", "--disable-setuid-sandbox",
                      "--disable-namespace-sandbox", "--disable-seccomp-filter-sandbox")) for a in args
    ):
        raise ValueError("invalid native launch")
    user = pwd.getpwnam(ACCOUNT)
    if not user.pw_uid or not user.pw_gid or user.pw_shell not in ("/usr/sbin/nologin", "/sbin/nologin", "/bin/false"):
        raise ValueError("dedicated non-login user required")
    group = grp.getgrgid(user.pw_gid)
    if group.gr_name != ACCOUNT or group.gr_mem or any(
        p.pw_name != ACCOUNT and (p.pw_uid == user.pw_uid or p.pw_gid == user.pw_gid) for p in pwd.getpwall()
    ):
        raise ValueError("exclusive ordinary-browser uid and primary group required")
    def inaccessible(error):
        raise error
    for folder, dirs, names in os.walk(RUNTIME, followlinks=False, onerror=inaccessible):
        for item in [folder, *(os.path.join(folder, n) for n in dirs + names)]:
            st = os.lstat(item)
            if st.st_uid or st.st_mode & 0o022 or not (stat.S_ISDIR(st.st_mode) or stat.S_ISREG(st.st_mode)):
                raise ValueError("browser bundle must be root-owned, non-writable, without links")
    s = os.environ["METIS_ORDINARY_SOCKET"]
    if not re.fullmatch(r"/tmp/metis-ordinary-[a-zA-Z0-9_-]+/egress", s):
        raise ValueError("invalid launch socket")
    parent = os.lstat(os.path.dirname(s))
    if parent.st_uid or not stat.S_ISDIR(parent.st_mode) or parent.st_mode & 0o077:
        raise ValueError("unsafe launch directory")
    fd = os.open(s, os.O_PATH | os.O_NOFOLLOW)
    if not stat.S_ISSOCK(os.fstat(fd).st_mode):
        raise ValueError("missing launch socket")
    if os.fstat(fd).st_uid != 0:
        raise ValueError("unexpected egress owner")
    os.close(fd)
    os.chown(s, user.pw_uid, user.pw_gid)
    root = os.path.dirname(s)
    os.chown(root, 0, user.pw_gid)
    os.chmod(root, 0o710)
    os.chown(root + "/out", user.pw_uid, user.pw_gid)
    os.chmod(root + "/out", 0o700)
    mirror = os.environ["METIS_UPLOAD_MIRROR"]
    if not os.path.isabs(mirror) or os.path.normpath(mirror) != mirror or not mirror.endswith("/file-uploads"):
        raise ValueError("invalid upload mirror")
    b = ["/usr/bin/bwrap", "--unshare-all", "--die-with-parent", "--cap-drop", "ALL",
         "--ro-bind", "/usr/bin", "/usr/bin", "--ro-bind", "/usr/lib", "/usr/lib",
         "--ro-bind-try", "/usr/lib64", "/usr/lib64", "--ro-bind-try", "/usr/share/fonts", "/usr/share/fonts",
         "--ro-bind-try", "/usr/share/fontconfig", "/usr/share/fontconfig", "--symlink", "usr/bin", "/bin",
         "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
         "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--tmpfs", "/run",
         "--ro-bind", s, "/run/egress", "--ro-bind", root + "/in", root + "/in",
         "--ro-bind", root + "/mirror", mirror, "--bind", root + "/out", root + "/out", "--ro-bind", RUNTIME, "/browser",
         "--ro-bind", BASE + "/launch.py", "/runner.py",
         "--ro-bind", "/etc/ssl/certs", "/etc/ssl/certs", "--ro-bind-try", "/etc/fonts", "/etc/fonts",
         "--chdir", "/tmp", "--clearenv", "--setenv", "HOME", "/tmp/home",
         "--setenv", "PATH", "/usr/bin:/bin", "--", "/usr/bin/python3", "-I", "/runner.py", "inside", *args]
    os.chdir("/")
    os.execve("/usr/bin/setpriv", ["setpriv", "--reuid", str(user.pw_uid), "--regid", str(user.pw_gid),
              "--clear-groups", "--no-new-privs", "--inh-caps=-all", "--ambient-caps=-all", *b], {"PATH":"/usr/bin:/bin"})


def copy_workspace(direction, file):
    # This branch runs AFTER setpriv, under the mapped workspace user, never
    # under the web server or Chromium identity. Do not follow any component.
    if not os.getuid() or os.getgroups() or direction not in ("read", "write"):
        raise ValueError("mapped non-root workspace user required")
    parts = file.split("/")
    if parts.pop(0) or not parts or any(p in ("", ".", "..") for p in parts):
        raise ValueError("invalid workspace path")
    directory = os.open("/", os.O_DIRECTORY)
    try:
        for part in parts[:-1]:
            child = os.open(part, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
            os.close(directory)
            directory = child
        flags = os.O_RDONLY if direction == "read" else os.O_WRONLY | os.O_EXCL | os.O_CREAT
        fd = os.open(parts[-1], flags | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=directory)
        with os.fdopen(fd, "rb" if direction == "read" else "wb") as stream:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise ValueError("expected regular file")
            if direction == "read":
                shutil.copyfileobj(stream, sys.stdout.buffer)
            else:
                shutil.copyfileobj(sys.stdin.buffer, stream)
    finally:
        os.close(directory)


if __name__ == "__main__":
    if sys.argv[1:2] == ["transfer"]:
        copy_workspace(*sys.argv[2:])
    elif sys.argv[1:2] == ["inside"]:
        inside(sys.argv[2:])
    else:
        launch(sys.argv[1:])

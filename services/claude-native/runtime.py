"""Per-connection broker. No listener, shell, caller environment or logging."""
import datetime
import base64
import contextlib
import ctypes
import fcntl
import hashlib
import json
import os
from pathlib import Path
import pty
import re
import resource
import select
import platform
import signal
import socket
import stat
import struct
import subprocess
import sys
import tempfile
import termios
import threading
import time

LIMIT = 1 << 20
FAIL = 125
ID = r'[a-zA-Z0-9_@-][a-zA-Z0-9_.@-]{0,191}'


def require(ok):
    if not ok:
        raise ValueError('invalid request')


def unique(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs))
    return result


def decode(raw):
    return json.loads(raw, object_pairs_hook=unique)


def readn(sock, size):
    buf = bytearray()
    while len(buf) < size:
        chunk = sock.recv(size - len(buf))
        require(chunk)
        buf.extend(chunk)
    return bytes(buf)


def request(sock):
    uid = os.environ['METIS_CLAUDE_PEER_UID']
    require(re.fullmatch(r'[0-9]+', uid) and os.getuid() != 0)
    _, peer, _ = struct.unpack('3i', sock.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
    require(peer in (0, int(uid)))
    data, aux, flags, _ = sock.recvmsg(4, socket.CMSG_SPACE(12), socket.MSG_CMSG_CLOEXEC)
    require(not flags & socket.MSG_CTRUNC and len(aux) == 1)
    level, kind, raw = aux[0]
    require(level == socket.SOL_SOCKET and kind == socket.SCM_RIGHTS and len(raw) == 12)
    fds = struct.unpack('3i', raw)
    for fd in fds:
        mode = os.fstat(fd).st_mode
        require(stat.S_ISFIFO(mode) or stat.S_ISSOCK(mode))
    size, = struct.unpack('!I', data + readn(sock, 4 - len(data)))
    require(0 < size <= LIMIT)
    meta = decode(readn(sock, size))
    require(type(meta['v']) is int and meta['v'] == 1)
    op = meta['op']
    fields = {'v', 'op'}
    if op != 'health':
        require(op in ('status', 'login', 'run', 'models', 'usage'))
        for key in ('owner', 'connection'):
            require(re.fullmatch(ID, meta[key]))
            fields.add(key)
    if op == 'run':
        fields.add('args')
    require(set(meta) == fields)
    return meta, fds


def gateway(raw, owner):
    obj = decode(raw)
    require(set(obj) == {'mcpServers'} and set(obj['mcpServers']) == {'gateway'})
    g = obj['mcpServers']['gateway']
    require(set(g) in ({'url', 'type', 'headers'}, {'url', 'type', 'headers', 'timeout'}))
    url = os.getenv('METIS_CLAUDE_MCP_URL', 'http://127.0.0.1:8787/mcp')
    require(re.fullmatch(r'http://127\.0\.0\.1:[0-9]{1,5}/mcp', url) and g['url'] == url)
    require(g['type'] == 'http' and set(g['headers']) == {'Authorization'})
    if 'timeout' in g:
        require(type(g['timeout']) is int and 0 < g['timeout'] <= 2**31-1)
    m = re.fullmatch(r'Bearer metis-v1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})',
                     g['headers']['Authorization'])
    require(m)
    claims = decode(base64.urlsafe_b64decode(m[1] + '==='))
    # Only the gateway holds the HMAC key. Never send this envelope elsewhere.
    require(claims['userId'] == owner and claims['trustedInternal'] is True
            and claims['v'] == 1 and claims['exp'] > time.time() * 1000)
    require(type(claims.get('chatId')) is str and re.fullmatch(ID, claims['chatId']))
    return json.dumps(obj).encode(), claims['chatId']


def sdk(args, owner):
    require(type(args) is list and 0 < len(args) < 100 and
            all(type(a) is str and '\0' not in a for a in args))
    fixed = {'--tools': '', '--setting-sources': '', '--input-format': 'stream-json',
             '--output-format': 'stream-json', '--permission-prompt-tool': 'stdio'}
    flags = {'--verbose', '--include-partial-messages', '--strict-mcp-config',
             '--allow-dangerously-skip-permissions', '--print'}
    seen, out, config, fast, compact_window = set(), [], None, False, None
    it = iter(args)
    for flag in it:
        name, sep, attached = flag.partition('=')
        # New SDKs encode some options as --name=value. Both spellings enter
        # the same allowlist, duplicate check and per-option validation.
        flag, val = name, attached if sep else None
        require(flag not in seen)
        seen.add(flag)
        if flag in flags:
            require(val is None)
            out.append(flag)
            continue
        if val is None:
            val = next(it)
        if flag in fixed:
            require(val == fixed[flag])
        elif flag == '--mcp-config':
            config, chat = gateway(val, owner)
            val = '/config/mcp.json'
        elif flag == '--model':
            require(len(val) <= 192 and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:-]*(?:\[1m\])?', val))
        elif flag == '--effort':
            require(val in ('low', 'medium', 'high', 'xhigh', 'max'))
        elif flag == '--settings':
            # Only Fast Mode (explicit opt-in) and Metis' auto-compact window.
            require(len(val) <= 96)
            requested = decode(val)
            require(isinstance(requested, dict) and requested and set(requested) <= {'fastMode', 'autoCompactWindow'})
            if 'fastMode' in requested:
                require(requested['fastMode'] is True)
                fast = True
            if 'autoCompactWindow' in requested:
                window = requested['autoCompactWindow']
                require(type(window) is int and 100000 <= window <= 2000000)
                compact_window = window
            continue
        elif flag == '--resume':
            require(re.fullmatch(r'[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}', val))
        elif flag == '--permission-mode':
            require(val in ('default', 'bypassPermissions', 'dontAsk', 'acceptEdits', 'plan'))
        elif flag in ('--system-prompt', '--append-system-prompt'):
            require(not val.startswith('-'))
        else:
            raise ValueError()
        out.extend([flag, val])
    require(config and {'--tools','--setting-sources','--strict-mcp-config',
                        '--output-format','--input-format'} <= seen)
    require(not fast or '--model' in seen)
    if '--print' not in seen:
        out.append('--print')
    settings = {'disableAllHooks': True}
    if fast:
        settings['fastMode'] = True
    if compact_window is not None:
        settings['autoCompactWindow'] = compact_window
    return out + ['--settings', json.dumps(settings, separators=(',', ':')), '--disable-slash-commands'], config, chat, fast


def private(path):
    s = path.lstat()
    require(stat.S_ISDIR(s.st_mode) and s.st_uid == os.getuid() and not s.st_mode & 0o077)


def trusted(path):
    for p in (path, *path.parents):
        s = p.lstat()
        require(s.st_uid == 0 and not s.st_mode & 0o022 and
                (stat.S_ISREG(s.st_mode) if p == path else stat.S_ISDIR(s.st_mode)))


def scan(path):
    # Inspect metadata only. The official CLI may atomically rotate its own
    # state while a different chat holds a shared connection lease.
    total = count = 0
    for root, dirs, files in os.walk(path, onerror=lambda e: raise_error(e)):
        for name in dirs + files:
            try:
                s = (Path(root)/name).lstat()
            except FileNotFoundError:
                continue
            require(s.st_uid == os.getuid() and not s.st_mode & 0o022 and (stat.S_ISDIR(s.st_mode) or
                    (stat.S_ISREG(s.st_mode) and s.st_nlink == 1)))
            count += 1
            total += s.st_size
            require(count <= 20000 and total <= 512 << 20)


def raise_error(e):
    if not isinstance(e, FileNotFoundError):
        raise e


@contextlib.contextmanager
def profile(meta, chat=None):
    root = Path(os.environ['STATE_DIRECTORY'])
    require(root.is_absolute() and root.resolve() == root)
    private(root)
    if meta['op'] == 'health':
        with tempfile.TemporaryDirectory(dir=root) as scratch:
            yield Path(scratch), None
        return
    key = hashlib.sha256(json.dumps([meta['owner'], meta['connection']]).encode()).hexdigest()
    base = root/key
    base.mkdir(mode=0o700, exist_ok=True)
    private(base)
    fd = os.open(base, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        # Do not replace credentials during a turn. Ordinary status / SDK calls
        # share the CLI-owned account state; distinct chats never share transcripts.
        lease = fcntl.LOCK_EX if meta['op'] == 'login' else fcntl.LOCK_SH
        fcntl.flock(fd, lease | fcntl.LOCK_NB)
        current = base/'saved'
        current.mkdir(mode=0o700, exist_ok=True)
        private(current)
        scan(current)
        if chat is None:
            yield current, None
        else:
            lane = base/('chat-' + hashlib.sha256(chat.encode()).hexdigest())
            lane.mkdir(mode=0o700, exist_ok=True)
            private(lane)
            lane_fd = os.open(lane, os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                fcntl.flock(lane_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                projects = lane/'projects'
                projects.mkdir(mode=0o700, exist_ok=True)
                private(projects)
                scan(projects)
                yield current, projects
            finally:
                os.close(lane_fd)
    finally:
        os.close(fd)


# Kept local: this two-script installation has no dependency on another service.
def client_network_filter():
    """Allow outbound API/MCP clients, never expose an SDK control listener."""
    machine = platform.machine().lower()
    if machine in {"x86_64", "amd64"}:
        arch, denied = 0xC000003E, [50, 43, 288, 425, 426, 427]
    elif machine in {"aarch64", "arm64"}:
        arch, denied = 0xC00000B7, [201, 202, 242, 425, 426, 427]
    else:
        raise ValueError()
    denied.append(49 if arch == 0xC000003E else 200)  # bind (also UDP)
    # Deny io_uring as well: async socket operations must not bypass the
    # listen/accept filter. Standard API clients use ordinary socket syscalls.
    instructions = [(0x20, 0, 0, 4), (0x15, 1, 0, arch),
                    (0x06, 0, 0, 0x80000000), (0x20, 0, 0, 0)]
    if arch == 0xC000003E:
        # x32 uses the same audit arch with different syscall numbers.
        instructions += [(0x45, 0, 1, 0x40000000), (0x06, 0, 0, 0x00050001)]
    for syscall in denied:
        instructions += [(0x15, 0, 1, syscall), (0x06, 0, 0, 0x00050001)]
    instructions += [(0x06, 0, 0, 0x7FFF0000)]
    fd = os.memfd_create("metis-native-client-filter", 0)
    os.write(fd, b"".join(struct.pack("HBBI", *item) for item in instructions))
    os.lseek(fd, 0, os.SEEK_SET)
    return fd


def sandbox(work, projects, config, stack, op, fast=False):
    cli = Path(__file__).absolute().with_name('claude')
    trusted(cli)
    argv = ['/usr/bin/bwrap','--unshare-all','--unshare-user','--share-net',
            '--die-with-parent','--new-session','--cap-drop','ALL','--clearenv',
            '--proc','/proc','--dev','/dev','--tmpfs','/tmp','--tmpfs','/home',
            '--dir','/home/private','--tmpfs','/work','--ro-bind' if op == 'models' else '--bind',str(work),'/profile',
            '--ro-bind',str(cli),'/bin/claude','--chdir','/work']
    for path in ('/lib','/lib64','/etc/ssl/certs','/etc/resolv.conf','/etc/hosts','/etc/nsswitch.conf'):
        if os.path.exists(path):
            argv.extend(['--ro-bind',os.path.realpath(path),path])
    settings = {'HOME':'/home/private','CLAUDE_CONFIG_DIR':'/profile','PATH':'/bin',
                'LANG':'C.UTF-8','TERM':'xterm','DISABLE_AUTOUPDATER':'1',
                'DISABLE_TELEMETRY':'1','DISABLE_ERROR_REPORTING':'1','DISABLE_FEEDBACK_SURVEY':'1'}
    # The umbrella flag also skips the CLI's actual entitlement check.
    # Allow the official checks for metadata and explicitly opted-in Fast
    # Mode, never the SKIP_FAST_MODE_* overrides.
    if op not in ('models', 'usage') and not fast:
        settings['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'] = '1'
    if op == 'run':
        # Chat runs are driven by the official Agent SDK (query()). --clearenv
        # drops the identification the SDK sets for its child; restore exactly
        # those values. Otherwise the CLI reports itself as sdk-cli, which
        # changes the system prompt prefix (cc_entrypoint) and prevents prompt
        # cache reuse with Metis' OAuth connection on the same account.
        settings.update({'CLAUDE_CODE_ENTRYPOINT': 'sdk-ts',
                         'CLAUDE_AGENT_SDK_CLIENT_APP': 'metis-ai',
                         'CLAUDE_CODE_SDK_READS_SESSION_STATE': '1'})
    for key, value in settings.items():
        argv.extend(['--setenv',key,value])
    if projects is not None:
        argv.extend(['--bind',str(projects),'/profile/projects'])
    fds = []
    # Only the immutable auth subcommand (no caller arguments) may listen
    # for its official loopback OAuth callback.
    if op != 'login':
        fd = client_network_filter()
        stack.callback(os.close, fd)
        argv.extend(['--seccomp', str(fd)])
        fds.append(fd)
    masks = Path(stack.enter_context(tempfile.TemporaryDirectory(dir=work.parent)))
    empty = masks/'empty'
    empty.mkdir()
    for name in ('plugins','hooks','agents','skills','commands','rules','output-styles',
                 'workflows','themes','agent-memory','agent-memory-local'):
        argv.extend(['--ro-bind',str(empty),'/profile/'+name])
    for name, body in [('settings.json','{}'),('settings.local.json','{}'),('.mcp.json','{}'),
                       ('CLAUDE.md',''),('CLAUDE.local.md','')]:
        blank = masks/name
        blank.write_text(body)
        argv.extend(['--ro-bind',str(blank),'/profile/'+name])
    if config:
        fd = os.memfd_create('config')
        stack.callback(os.close, fd)
        os.write(fd, config)
        os.lseek(fd, 0, 0)
        argv.extend(['--ro-bind-data',str(fd),'/config/mcp.json'])
        fds.append(fd)
    return argv + ['--remount-ro','/','--','/bin/claude'], fds


def limits():
    require(ctypes.CDLL(None).prctl(38, 1, 0, 0, 0) == 0)  # NO_NEW_PRIVS
    for k, v in [('CORE',0),('NOFILE',256),('FSIZE',64<<20),('CPU',1800),('NPROC',256)]:
        kind = getattr(resource,'RLIMIT_'+k)
        hard = resource.getrlimit(kind)[1]
        size = min(v, hard) if hard >= 0 else v
        resource.setrlimit(kind,(size,size))


def emit(fd, data):
    while data:
        data = data[os.write(fd,data):]


def relay(src, dst):
    try:
        while chunk := os.read(src,8192):
            emit(dst,chunk)
    except OSError:
        pass


def usage_limits(response):
    # The control reply also contains session/account usage, local behavior
    # metadata and estimates. None is needed for the plan quota display.
    if response.get('rate_limits_available') is not True:
        return {'usageStatus': 'not_reported'}
    raw = response.get('rate_limits')
    if not isinstance(raw, dict):
        return {'usageStatus': 'empty'}

    def window(value):
        if not isinstance(value, dict):
            return None
        used = value.get('utilization')
        if type(used) not in (int, float) or not 0 <= used <= 100:
            used = None
        reset = value.get('resets_at')
        if (not isinstance(reset, str) or len(reset) > 48 or
                not re.fullmatch(r'[0-9:T.Z+\-]+', reset)):
            reset = None
        return {'utilization': used, 'resets_at': reset} if used is not None or reset is not None else None

    clean = {}
    for key in ('five_hour','seven_day','seven_day_oauth_apps','seven_day_opus','seven_day_sonnet'):
        item = window(raw.get(key))
        if item is not None:
            clean[key] = item
    items = raw.get('model_scoped')
    if isinstance(items, list):
        models = []
        for value in items[:64]:
            projected = window(value)
            label = value.get('display_name') if projected is not None else None
            if isinstance(label, str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9 ._()+/-]{0,63}', label):
                models.append(dict(projected, display_name=label))
        if models:
            clean['model_scoped'] = models
    return clean or {'usageStatus': 'empty'}


def control_reply(payload, request_id):
    replies = [msg['response'] for msg in map(decode, payload.splitlines())
               if msg.get('type') == 'control_response' and
               msg.get('response', {}).get('request_id') == request_id]
    require(len(replies) == 1)
    return replies[0]


def serve(sock):
    def cancel(*_):
        raise RuntimeError('lease ended')
    signal.signal(signal.SIGALRM, cancel)
    signal.signal(signal.SIGTERM, cancel)
    signal.alarm(10)
    meta, (inp,out,err) = request(sock)
    op = meta['op']
    signal.alarm({'health':30,'status':45,'models':20,'usage':20,'login':600,'run':3600}[op])
    # EOF, protocol data or a dead bridge invalidates this lease immediately.
    # bwrap PR_SET_PDEATHSIG kills the PID namespace init on broker death.
    def watch():
        select.select([sock],[],[])
        os.kill(os.getpid(), signal.SIGTERM)
    threading.Thread(target=watch,daemon=True).start()
    config, chat, fast = None, None, False
    if op == 'run':
        args, config, chat, fast = sdk(meta['args'],meta['owner'])
    else:
        metadata_args = ['--safe-mode','--setting-sources','','--tools','','--strict-mcp-config',
                         '--no-session-persistence','--print','--verbose','--input-format','stream-json',
                         '--output-format','stream-json']
        args = {'health':['--version'],'status':['--safe-mode','--setting-sources','','auth','status'],
                # Non-persistent, prompt-free availability probe. The user’s
                # chat speed is independent of this disposable process.
                'models':metadata_args + ['--settings', '{"disableAllHooks":true,"fastMode":true}'],
                'usage':metadata_args,
                'login':['--safe-mode','--setting-sources','','auth','login','--claudeai']}[op]
    with profile(meta, chat) as (work, projects), contextlib.ExitStack() as stack:
        argv, fds = sandbox(work,projects,config,stack,op,fast)
        stdio = [inp,out,err]
        if op in ('health','status'):
            stdio = [subprocess.DEVNULL,subprocess.PIPE,subprocess.DEVNULL]
        if op in ('models', 'usage'):
            # No caller stdin, arguments, prompts, MCP configuration or chat lane.
            source = stack.enter_context(tempfile.TemporaryFile())
            source.write(b'{"type":"control_request","request_id":"metadata","request":{"subtype":"initialize"}}\n')
            if op == 'usage':
                source.write(b'{"type":"control_request","request_id":"usage","request":{"subtype":"get_usage","skip_behaviors":true}}\n')
            source.seek(0)
            stdio = [source, subprocess.PIPE, subprocess.DEVNULL]
        if op == 'login':
            master, slave = pty.openpty()
            stack.callback(os.close,master)
            attrs = termios.tcgetattr(slave)
            attrs[3] &= ~(termios.ECHO | termios.ECHONL)
            termios.tcsetattr(slave,termios.TCSANOW,attrs)
            fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',24,80,0,0))
            stdio = [slave]*3
        proc = subprocess.Popen(argv+args,stdin=stdio[0],stdout=stdio[1],stderr=stdio[2],
                                env={},cwd='/',pass_fds=fds)
        try:
            if op == 'login':
                os.close(slave)
                threading.Thread(target=relay,args=(inp,master),daemon=True).start()
                relay(master,out)
            if op in ('models', 'usage'):
                payload = proc.stdout.read(LIMIT + 1)
                require(len(payload) <= LIMIT)
                reply = control_reply(payload, 'metadata')
                require(reply['subtype'] == 'success')
            if op == 'usage':
                reply = control_reply(payload, 'usage')
                limits = (usage_limits(reply['response']) if reply['subtype'] == 'success'
                          else {'usageStatus': 'cli_no_response'})
            if op == 'models':
                metadata = reply['response']
                rows = metadata['models']
                # A supported model is not account authorization. Require
                # an affirmative response from this authenticated CLI.
                eligible = (metadata.get('fast_mode_state') == 'on'
                            and 'fast_mode_disabled_reason' not in metadata)
                require(isinstance(rows, list) and len(rows) <= 500)
                # The initialize frame also contains private account and environment data.
                fields = ('value','displayName','resolvedModel','description')
                require(all(isinstance(row, dict) and 'value' in row and 'displayName' in row
                            and all(isinstance(row[k], str) for k in fields if k in row) for row in rows))
                models = []
                for row in rows:
                    model = {k: row[k] for k in fields if k in row}
                    if row.get('supportsFastMode') is True and eligible:
                        model['metisFastModeEligible'] = True
                    if type(row.get('supportsEffort')) is bool:
                        model['supportsEffort'] = row['supportsEffort']
                    levels = row.get('supportedEffortLevels')
                    if isinstance(levels, list) and len(levels) <= 16:
                        model['supportedEffortLevels'] = [
                            level for level in levels if level in ('low','medium','high','xhigh','max')
                        ]
                    models.append(model)
            if op in ('health','status'):
                raw = proc.stdout.read(65537)
                require(len(raw) <= 65536)
            rc = proc.wait()
        finally:
            proc.kill()
            proc.wait()
        if op in ('models', 'usage'):
            require(rc == 0)
            emit(out, json.dumps(models if op == 'models' else limits).encode()+b'\n')
        if op == 'health':
            require(rc == 0 and re.search(rb'\d+\.\d+\.\d+',raw))
            emit(out,b'{"ready":true}\n')
        if op == 'status':
            obj = decode(raw)
            require(type(obj['loggedIn']) is bool and (not rc or not obj['loggedIn']))
            clean = {'loggedIn':obj['loggedIn']}
            if 'configDirectory' in obj:
                require(obj['configDirectory'] == '/profile')
                clean['configDirectory'] = obj['configDirectory']
            for key in ('authMethod','apiProvider','loginExpiresAt'):
                value = obj.get(key)
                if key == 'loginExpiresAt' and value is not None:
                    if type(value) in (float, int):
                        require(0 <= value < 2**53)
                    else:
                        require(isinstance(value, str) and len(value) < 64 and
                                datetime.datetime.fromisoformat(value.replace('Z','+00:00')).tzinfo is not None)
                    clean[key] = value
                elif isinstance(value,str) and re.fullmatch(r'[A-Za-z0-9.:_+TZ-]{1,80}',value):
                    clean[key] = value
            emit(out,json.dumps(clean).encode()+b'\n')
            rc = 0
        return rc if rc >= 0 else 128-rc


if __name__ == '__main__':
    os.umask(0o077)
    try:
        sock = socket.socket(fileno=0)
        limits()
        result = serve(sock)
    except Exception:
        result = FAIL
    try:
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        signal.alarm(0)
        os.write(1,bytes([result]))
    finally:
        os._exit(0)

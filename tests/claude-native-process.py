"""Root stages an immutable installation; every broker runs as nobody, without caps.
Optional CLAUDE_NATIVE_SMOKE_BINARY: absolute path to the official ELF for offline smoke.
"""
import base64
import hashlib
import hmac
import http.server
import threading
import json
import os
from pathlib import Path
import select
import shutil
import socket
import subprocess as sp
import tempfile
import time
import unittest

SRC = Path(__file__).resolve().parents[1]/'services/claude-native'
PY = '/usr/bin/python3'
FIXTURE = r'''
#include <unistd.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <errno.h>
int main(int n,char **v){
 char cwd[512]; getcwd(cwd,sizeof cwd);
 if(geteuid()==0 || strcmp(cwd,"/work") || strcmp(getenv("CLAUDE_CONFIG_DIR"),"/profile")
    || strcmp(getenv("HOME"),"/home/private") || access("/etc/passwd",F_OK)==0
    || access("/bin/sh",F_OK)==0 || getenv("STATE_DIRECTORY"))return 81;
 int login = n>=3 && !strcmp(v[n-1],"--claudeai");
 int s = socket(AF_INET,SOCK_STREAM,0);
 struct sockaddr_in addr={.sin_family=AF_INET,.sin_addr.s_addr=htonl(INADDR_LOOPBACK)};
 if(s<0)return 88;
 if(login){if(bind(s,(void*)&addr,sizeof addr)||listen(s,1))return 89;}
 else if(listen(s,1)==0 || errno!=EPERM || bind(s,(void*)&addr,sizeof addr)==0 || errno!=EPERM)return 90;
 close(s);
 if(n==2 && !strcmp(v[1],"--version")){puts("1.2.3");return 0;}
 if(n>8 && !strcmp(v[1],"--safe-mode") && !strcmp(v[4],"--tools")){
   char line[256];
   if(getenv("CLAUDE_CODE_ENTRYPOINT"))return 87;
   if(!fgets(line,sizeof line,stdin) || strcmp(line,"{\"type\":\"control_request\",\"request_id\":\"metadata\",\"request\":{\"subtype\":\"initialize\"}}\n"))return 86;
   puts("{\"type\":\"control_response\",\"response\":{\"request_id\":\"metadata\",\"subtype\":\"success\",\"response\":{\"account\":\"private\",\"fast_mode_state\":\"on\",\"models\":[{\"value\":\"fixture\",\"displayName\":\"Fixture\",\"resolvedModel\":\"fixture-wire\",\"private\":\"secret\",\"supportsFastMode\":true,\"supportsEffort\":true,\"supportedEffortLevels\":[\"high\",\"unsupported\"]}]}}}");
   if(fgets(line,sizeof line,stdin)){
     if(strcmp(line,"{\"type\":\"control_request\",\"request_id\":\"usage\",\"request\":{\"subtype\":\"get_usage\",\"skip_behaviors\":true}}\n") || getchar()!=EOF)return 86;
     puts("{\"type\":\"control_response\",\"response\":{\"request_id\":\"usage\",\"subtype\":\"success\",\"response\":{\"session\":{\"private\":\"secret\"},\"rate_limits_available\":true,\"rate_limits\":{\"five_hour\":{\"utilization\":31,\"resets_at\":\"2027-01-02T03:04:05Z\",\"private\":\"secret\"},\"seven_day\":{\"utilization\":999},\"extra_usage\":{\"used_credits\":7}}}}}");
   }
   return 0;
 }
 if(n==6 && !strcmp(v[5],"status")){
   int yes=!access("/profile/projects/sdk/session.jsonl",F_OK);
   if(!access("/profile/mismatch",F_OK)){puts("{\"loggedIn\":true,\"configDirectory\":\"/other\"}");return 0;}
   if(!access("/profile/badexpiry",F_OK)){puts("{\"loggedIn\":true,\"loginExpiresAt\":\"never\"}");return 0;}
   printf("{\"loggedIn\":%s,\"email\":\"redact\",\"authMethod\":\"claudeai\",\"loginExpiresAt\":1700000000000%s}",yes?"true":"false",yes?",\"configDirectory\":\"/profile\"":"");
   return !yes;
 }
 if(n==7 && !strcmp(v[6],"--claudeai")){
   if(!isatty(0)||!isatty(1))return 82;
   char line[64]; if(!fgets(line,sizeof line,stdin))return 83;
   mkdir("/profile/projects",0700);mkdir("/profile/projects/sdk",0700);
   close(creat("/profile/projects/sdk/session.jsonl",0600));puts("accepted");return 0;
 }
 if(access("/config/mcp.json",R_OK) || !access("/profile/plugins/injected",F_OK)
     || open("/profile/settings.json",O_WRONLY)>=0 || creat("/profile/plugins/alter",0600)>=0)return 84;
 /* Chat runs keep the Agent SDK identification that --clearenv would drop. */
 if(!getenv("CLAUDE_CODE_ENTRYPOINT") || strcmp(getenv("CLAUDE_CODE_ENTRYPOINT"),"sdk-ts")
    || !getenv("CLAUDE_AGENT_SDK_CLIENT_APP") || strcmp(getenv("CLAUDE_AGENT_SDK_CLIENT_APP"),"metis-ai"))return 85;
 char buf[64];int k;
 while((k=read(0,buf,sizeof buf))>0){
 if(k==4 && !memcmp(buf,"hold",4)){if(!fork())setsid();write(1,"!",1);for(;;)pause();}
 write(1,buf,k);}
 write(2,"err",3);return 17;
}
'''


class Process(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.getuid():
            raise unittest.SkipTest('root staging required; service runs unprivileged')
        cls.tmp = tempfile.TemporaryDirectory(dir='/opt',prefix='claude-process-test-')
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.root = Path(cls.tmp.name)
        cls.root.chmod(0o755)
        for f in ('runtime.py','bridge.py'):
            shutil.copyfile(SRC/f,cls.root/f)
            (cls.root/f).chmod(0o644)
        sp.run(['cc','-x','c','-','-o',cls.root/'claude'],input=FIXTURE.encode(),check=True)
        (cls.root/'claude').chmod(0o755)
        cls.state = cls.root/'state'
        cls.state.mkdir(mode=0o700)
        os.chown(cls.state,65534,65534)

    def invoke(self, op, args=None, owner='alice', connection='one', data=b'', hold=False, uid='0'):
        metadata = {'v':1,'op':op}
        if op != 'health':
            metadata.update(owner=owner,connection=connection)
        if args is not None:
            metadata['args'] = args
        with socket.socket(socket.AF_UNIX) as listener:
            path = str(self.root/'control')
            Path(path).unlink(missing_ok=True)
            listener.bind(path)
            listener.listen()
            # bash only in test harness to create an exact fd 3 without preexec hooks
            with tempfile.TemporaryFile() as f:
                f.write(json.dumps(metadata).encode())
                f.seek(0)
                bridge = sp.Popen(['/bin/bash','-c','exec 3<&"$1"; shift; exec "$@"','_',
                                   str(f.fileno()),PY,'-I','-B',self.root/'bridge.py',path],
                                   pass_fds=(f.fileno(),),stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.PIPE)
            listener.settimeout(4)
            conn,_ = listener.accept()
            with conn:
                broker = sp.Popen([PY,'-I','-B',self.root/'runtime.py'],stdin=conn,stdout=conn,
                                  stderr=sp.PIPE,user=65534,group=65534,extra_groups=[],
                                  env={'STATE_DIRECTORY':str(self.state),'METIS_CLAUDE_PEER_UID':uid})
        try:
            if hold == 'official-login':
                # Never print, persist or return the prompt; do not enter credentials.
                buf = bytearray()
                deadline = time.monotonic()+15
                while b'https://' not in buf and len(buf)<65536:
                    ready = select.select([bridge.stdout],[],[],max(0,deadline-time.monotonic()))[0]
                    if not ready:
                        break
                    chunk = os.read(bridge.stdout.fileno(),4096)
                    if not chunk:
                        break
                    buf.extend(chunk)
                self.assertTrue(b'https://' in buf, 'no official login prompt')
                # Only test the socket metadata of the disposable service UID.
                addresses = []
                for table in ('tcp','tcp6'):
                    for row in Path('/proc/net',table).read_text().splitlines()[1:]:
                        fields = row.split()
                        if fields[3] == '0A' and fields[7] == '65534':
                            addresses.append(fields[1].split(':')[0])
                self.assertTrue(addresses and all(a in ('0100007F',
                    '00000000000000000000000001000000') for a in addresses),
                    'expected only a loopback callback')
                bridge.terminate()
            elif hold:
                bridge.stdin.write(b'hold')
                bridge.stdin.flush()
                self.assertTrue(select.select([bridge.stdout],[],[],5)[0])
                self.assertEqual(bridge.stdout.read(1),b'!')
                if callable(hold):
                    hold()
                bridge.terminate()
            output,err = bridge.communicate(data,timeout=35)
            self.assertEqual(broker.communicate(timeout=5)[1],b'')
            return bridge.returncode,output,err
        finally:
            for p in (bridge,broker):
                p.kill()
                p.wait()

    def args(self, chat='qa-chat'):
        claims = {'chatId':chat,'userId':'alice','exp':time.time()*1000+60000,'v':1,'trustedInternal':True}
        payload = base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip('=')
        g = {'type':'http','url':'http://127.0.0.1:8787/mcp','headers':
             {'Authorization':'Bearer metis-v1.'+payload+'.'+'A'*43}}
        return ['--output-format','stream-json','--input-format','stream-json','--tools','',
                '--setting-sources=','--strict-mcp-config','--mcp-config',
                json.dumps({'mcpServers':{'gateway':g}})]

    def test_health(self):
        self.assertEqual(self.invoke('health'),(0,b'{"ready":true}\n',b''))
        self.assertEqual(self.invoke('health',uid='invalid')[0],125)

    def test_models(self):
        self.assertEqual(self.invoke('status')[0],0)
        rc,out,err = self.invoke('models', data=b'ignored user input')
        self.assertEqual((rc,err),(0,b''))
        self.assertEqual(json.loads(out),[{'value':'fixture','displayName':'Fixture','resolvedModel':'fixture-wire',
                                           'supportsEffort':True,'supportedEffortLevels':['high'],
                                           'metisFastModeEligible':True}])
        self.assertEqual(self.invoke('models',args=['--print'])[0],125)

    def test_quota_query_never_uses_caller_input(self):
        rc,out,err = self.invoke('usage', data=b'ignored user input')
        self.assertEqual((rc,err),(0,b''))
        self.assertEqual(json.loads(out),{'five_hour':{'utilization':31,'resets_at':'2027-01-02T03:04:05Z'}})
        self.assertEqual(self.invoke('usage',args=['--print'])[0],125)

    def test_profile_and_pty(self):
        for who,conn in [('bob','one'),('alice','two')]:
            rc,out,_ = self.invoke('status',owner=who,connection=conn)
            self.assertEqual(rc,0)
            self.assertFalse(json.loads(out)['loggedIn'])
        rc,out,err = self.invoke('login',data=b'private-input\n')
        self.assertEqual((rc,out.strip(),err),(0,b'accepted',b''))
        for who,conn,expected in [('alice','one',True),('bob','one',False),('alice','two',False)]:
            rc,out,_ = self.invoke('status',owner=who,connection=conn)
            self.assertEqual(rc,0)
            result = dict(loggedIn=expected,authMethod='claudeai',loginExpiresAt=1700000000000)
            if expected:
                result['configDirectory'] = '/profile'
            self.assertEqual(json.loads(out),result)

    def test_stream_and_policy(self):
        a = self.args()
        a += ['--resume=12345678-1234-abcd-4567-123456789abc','--permission-prompt-tool','stdio']
        self.assertEqual(self.invoke('run',a,data=b'\xff\x00'),(17,b'\xff\x00',b'err'))
        for invalid in [a+['--settings','{}'],a+['--tools','Bash'], [s.replace('8787','1234') for s in a],
                        [s.replace('metis-v1','invalid') for s in a]]:
            self.assertEqual(self.invoke('run',invalid),(125,b'',b''))
        self.assertEqual(self.invoke('run',a,owner='bob')[0],125)
        self.assertEqual(self.invoke('status',connection='../bad')[0],125)

    def test_modern_sdk_argument_spelling(self):
        a = self.args()
        a[4:6] = ['--tools=']
        a += ['--model=opus','--permission-prompt-tool=stdio','--permission-mode=default','--effort=xhigh']
        self.assertEqual(self.invoke('run', a, data=b'input'), (17,b'input',b'err'))
        for invalid in [a+['--effort=low'], a+['--await-initialize'], a+['--strict-mcp-config='],
                        [v.replace('xhigh','unknown') for v in a], [v.replace('--tools=','--tools=Bash') for v in a]]:
            self.assertEqual(self.invoke('run',invalid),(125,b'',b''))

    def test_fast_setting_is_narrow_and_requires_a_model(self):
        a = self.args()+['--model','opus']
        self.assertEqual(self.invoke('run', a+['--settings={"fastMode":true}'], data=b'input'), (17,b'input',b'err'))
        for more in ['{"fastMode":false}', '{"fastMode":1}', '{"fastMode":true,"disableAllHooks":false}']:
            self.assertEqual(self.invoke('run', a+['--settings', more])[0],125)
        self.assertEqual(self.invoke('run', self.args()+['--settings','{"fastMode":true}'])[0],125)

    def test_auto_compact_window_setting_is_narrow(self):
        a = self.args()+['--model','opus']
        self.assertEqual(self.invoke('run', a+['--settings','{"autoCompactWindow":800000}'], data=b'input'), (17,b'input',b'err'))
        self.assertEqual(self.invoke('run', a+['--settings','{"fastMode":true,"autoCompactWindow":160000}'], data=b'input'), (17,b'input',b'err'))
        for bad in ['{"autoCompactWindow":99999}', '{"autoCompactWindow":2000001}', '{"autoCompactWindow":"800000"}',
                    '{"autoCompactWindow":800000.5}', '{"autoCompactWindow":true}', '{}', '{"autoCompactWindow":800000,"x":1}']:
            self.assertEqual(self.invoke('run', a+['--settings', bad])[0],125)

    def test_model_argv_suffix(self):
        for model in ('alias','alias[1m]'):
            self.assertEqual(self.invoke('run',self.args()+['--model',model])[0],17)
        for model in ('alias[2m]','alias[1m][1m]','alias[1m]extra','--option','alias [1m]'):
            self.assertEqual(self.invoke('run',self.args()+['--model',model])[0],125)

    def test_reject_linked_state(self):
        owner = 'link-test'
        self.assertEqual(self.invoke('status',owner=owner)[0],0)
        key = hashlib.sha256(json.dumps([owner,'one']).encode()).hexdigest()
        saved = self.state/key/'saved'
        secret = self.root/'sentinel'
        secret.write_bytes(b'untouched')
        os.chown(secret,65534,65534)
        for create in (lambda p:p.symlink_to(secret),lambda p:os.link(secret,p)):
            entry = saved/'.credentials.json'
            create(entry)
            self.assertEqual(self.invoke('status',owner=owner),(125,b'',b''))
            self.assertEqual(secret.read_bytes(),b'untouched')
            entry.unlink()

    def test_status_evidence(self):
        owner = 'status-test'
        self.assertEqual(self.invoke('status',owner=owner)[0],0)
        base = self.state/hashlib.sha256(json.dumps([owner,'one']).encode()).hexdigest()/'saved'
        for name in ('mismatch','badexpiry'):
            marker = base/name
            marker.touch()
            os.chown(marker,65534,65534)
            self.assertEqual(self.invoke('status',owner=owner),(125,b'',b''))
            marker.unlink()

    def test_profile_is_opaque(self):
        self.assertEqual(self.invoke('status')[0],0)
        base = self.state/hashlib.sha256(json.dumps(['alice','one']).encode()).hexdigest()/'saved'
        for name in ('.credentials.json','.claude.json','plugins/injected'):
            marker = base/name
            marker.write_bytes(b'not JSON')
            os.chown(marker,65534,65534)
            marker.chmod(0)
            before = marker.stat()
            self.assertEqual(self.invoke('run',self.args()),(17,b'',b'err'))
            after = marker.stat()
            self.assertEqual((before.st_ino,before.st_mtime_ns),(after.st_ino,after.st_mtime_ns))

    def test_distinct_chats_can_overlap_and_status_still_works(self):
        def overlap():
            self.assertEqual(self.invoke('status')[0],0)
            self.assertEqual(self.invoke('run',self.args('second'), data=b'second')[0],17)
            self.assertEqual(self.invoke('run',self.args('first'), data=b'same')[0],125)
            self.assertEqual(self.invoke('login', data=b'replace\\n')[0],125)
        self.invoke('run',self.args('first'),hold=overlap)
        key = hashlib.sha256(json.dumps(['alice','one']).encode()).hexdigest()
        dirs = list((self.state/key).glob('chat-*/projects'))
        self.assertGreaterEqual(len(dirs),2)
        self.assertNotEqual(dirs[0].stat().st_ino, dirs[1].stat().st_ino)

    def test_cancel(self):
        self.invoke('run',self.args(),hold=True)
        # Descendants hold the SDK stdout pipe. communicate() reaching EOF above
        # proves even the setsid descendant lost its copy on disconnect.

    def official_sdk(self):
        # The real SDK generates argv and exchanges control frames over Node pipes.
        # A local mock gateway means no production URL or HMAC key is used.
        config = json.loads(self.args()[-1])['mcpServers']['gateway']
        prefix = config['headers']['Authorization'].rsplit('.',1)[0]
        sig = hmac.digest(os.urandom(32), prefix.split('.')[1].encode(), 'sha256')
        ticket = prefix+'.'+base64.urlsafe_b64encode(sig).decode().rstrip('=')
        methods = []
        class Gateway(http.server.BaseHTTPRequestHandler):
            def log_message(self,*_):
                pass
            def do_GET(self):
                self.send_error(405)
            def do_POST(self):
                if self.headers.get('Authorization') != ticket or self.path != '/mcp':
                    self.send_error(403)
                    return
                msg = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                method = msg['method']
                methods.append(method)
                if 'id' not in msg:
                    self.send_response(202)
                    self.end_headers()
                    return
                value = {'initialize':{'protocolVersion':msg.get('params',{}).get('protocolVersion'),
                         'serverInfo':{'name':'scratch','version':'1'},'capabilities':{'tools':{}}},
                         'tools/list':{'tools':[]}}.get(method,{})
                body = json.dumps({'jsonrpc':'2.0','id':msg['id'],'result':value}).encode()
                self.send_response(200)
                self.send_header('Content-Type','application/json')
                self.send_header('Content-Length',str(len(body)))
                self.end_headers()
                self.wfile.write(body)
        with http.server.ThreadingHTTPServer(('127.0.0.1',0),Gateway) as httpd:
            threading.Thread(target=httpd.serve_forever,daemon=True).start()
            try:
                url = 'http://127.0.0.1:%d/mcp'%httpd.server_port
                self.sdk_handshake(url,ticket,'stream')
                self.sdk_handshake(url,ticket,'signed-out')
                self.assertIn('initialize',methods)
                self.assertIn('tools/list',methods)
            finally:
                httpd.shutdown()

    def sdk_handshake(self,url,ticket,mode):
        script = """
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const [bridge,socket,url,mode] = process.argv.slice(1);
const sdk = process.env.CLAUDE_NATIVE_SMOKE_SDK
  ? pathToFileURL(process.env.CLAUDE_NATIVE_SMOKE_SDK).href : '@anthropic-ai/claude-agent-sdk';
const {query} = await import(sdk);
let ticket=''; for await(const b of process.stdin)ticket+=b;
const q=query({prompt:mode==='stream'?(async function*(){await new Promise(()=>{});})():'Reply with OK.',options:{
  model:'sonnet',tools:[],settingSources:[],strictMcpConfig:true,permissionMode:'default',
  mcpServersDelivery:'argv',effort:'high',
  canUseTool:async()=>({behavior:'deny'}),includePartialMessages:true,systemPrompt:'fixture',
  mcpServers:{gateway:{type:'http',url,headers:{Authorization:ticket}}},
  spawnClaudeCodeProcess:o=>{
    const child=spawn('/usr/bin/python3',['-I','-B',bridge,socket],{stdio:['pipe','pipe','pipe','pipe'],env:{}});
    child.stdio[3].end(JSON.stringify({v:1,op:'run',owner:'alice',connection:'sdk',args:o.args}));
    return child;
  }
}});
try {
  const result=await q.initializationResult(); if(!result || !Array.isArray(result.commands))throw Error();
  if(mode==='stream')for(let i=0;i<30;i++){
    const servers=await q.mcpServerStatus();
    if(servers.some(s=>s.name==='gateway' && s.status==='connected'))break;
    if(i===29)throw Error();
    await new Promise(resolve=>setTimeout(resolve,150));
  }
  if(mode==='signed-out'){
    let denied=false;
    try { for await(const message of q){
      if(message.type==='assistant' && message.error==='authentication_failed')denied=true;
      if(message.type==='result' && message.is_error &&
         /log.?in|authenticat|not logged|sign.?in|api key/i.test(String(message.result)))denied=true;
    }
    } catch { if(!denied)throw Error(); }
    if(!denied)throw Error();
  }
  process.stdout.write('INITIALIZED');
} catch { process.exitCode=2; } finally { q.close(); }
"""
        with socket.socket(socket.AF_UNIX) as listener:
            path = str(self.root/('sdk-control-'+mode))
            listener.bind(path)
            listener.listen()
            listener.settimeout(8)
            node = sp.Popen(['node','--input-type=module','-e',script,str(self.root/'bridge.py'),path,url,mode],
                            cwd=SRC.parents[1],stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.DEVNULL)
            try:
                node.stdin.write(ticket.encode())
                node.stdin.close()
                with listener.accept()[0] as conn:
                    broker = sp.Popen([PY,'-I','-B',self.root/'runtime.py'],stdin=conn,stdout=conn,
                                      stderr=sp.DEVNULL,user=65534,group=65534,extra_groups=[],
                                      env={'STATE_DIRECTORY':str(self.state),'METIS_CLAUDE_PEER_UID':'0',
                                           'METIS_CLAUDE_MCP_URL':url})
                try:
                    self.assertEqual(node.wait(timeout=20),0)
                    self.assertEqual(node.stdout.read(),b'INITIALIZED')
                    broker.wait(timeout=5)
                finally:
                    broker.kill()
                    broker.wait()
            finally:
                node.kill()
                node.wait()
                node.stdout.close()

    def test_official_model_metadata(self):
        binary = os.getenv('CLAUDE_NATIVE_SMOKE_BINARY')
        if not binary:
            self.skipTest('no official binary specified')
        cli = self.root/'claude'
        backup = self.root/'fixture'
        cli.rename(backup)
        try:
            shutil.copyfile(binary, cli)
            cli.chmod(0o755)
            # The normal status preflight also initializes sandbox mask targets.
            self.invoke('status', owner='metadata-smoke')
            rc,out,err = self.invoke('models', owner='metadata-smoke')
            self.assertEqual((rc,err),(0,b''))
            rows = json.loads(out)
            self.assertTrue(rows and all(isinstance(row.get('value'), str) and
                row.get('displayName') and set(row) <= {'value','displayName','description','resolvedModel',
                    'supportsEffort','supportedEffortLevels','metisFastModeEligible'} for row in rows))
            self.assertTrue(any(row.get('supportedEffortLevels') for row in rows))
            self.assertFalse(any(row.get('metisFastModeEligible') for row in rows), 'signed-out CLI must not advertise eligibility')
            rc,out,err = self.invoke('usage', owner='metadata-smoke')
            self.assertEqual((rc,err),(0,b''))
            self.assertEqual(json.loads(out),{'usageStatus':'not_reported'}, 'an unsigned account has no subscription quota')
        finally:
            backup.replace(cli)

    def test_z_official(self):
        binary = os.getenv('CLAUDE_NATIVE_SMOKE_BINARY')
        if not binary:
            self.skipTest('no official binary specified')
        target = self.root/'claude'
        target.rename(self.root/'fixture')
        try:
            shutil.copyfile(binary,target)
            target.chmod(0o755)
            self.assertEqual(self.invoke('health')[0],0)
            rc,out,_ = self.invoke('status',owner='smoke')
            self.assertEqual(rc,0)
            self.assertFalse(json.loads(out)['loggedIn'])
            self.invoke('login',owner='smoke-login',hold='official-login')
            self.official_sdk()
            self.assertEqual(self.invoke('status',owner='alice',connection='sdk')[0],0)
        finally:
            (self.root/'fixture').replace(target)


if __name__ == '__main__':
    unittest.main()

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const installer = readFileSync(new URL('../public/install/linux.sh', import.meta.url), 'utf8');
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'metis-bwrap-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin'), app = join(dir, 'app'), script = join(dir, 'linux.sh');
  mkdirSync(bin); mkdirSync(app);
  // Redirect fixed host facts only in the temporary copy. No host PATH fallback.
  writeFileSync(script, installer.replaceAll('/usr/bin/bwrap', '$HOME/bwrap').replace('(( EUID == 0 ))', '(( TEST_UID == 0 ))'));
  const mock = (name, body) => writeFileSync(join(bin, name), '#!/bin/bash\n' + body + '\n', { mode: 0o755 });
  for (const name of ['env','grep','realpath','awk','sed','head','dirname','cat','chmod','mktemp','tee','rm','date','uname','ls','mkdir'])
    symlinkSync('/usr/bin/' + name, join(bin, name));
  const log = join(dir, 'log'); writeFileSync(log, '');
  const calls = () => readFileSync(log, 'utf8').trim();
  mock('apt-cache', '[[ ${FAKE_INDEX:-present} == present ]]');
  mock('ss', 'exit 0'); // No listeners; never probe host ports.
  mock('id', 'echo "$TEST_UID"');
  mock('sudo', 'echo sudo >> "$HOME/log"; exec "$@"');
  mock('curl', `case "\${!#}" in
    */commits/*) echo '"sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"' ;;
    */tags/*) echo '{"name":"SHA256SUMS"}' ;;
    # The stable path checks the release checksum before it installs packages.
    *.sha256) name="\${!#}"; name="\${name##*/}"; echo "${'a'.repeat(64)}  \${name%.sha256}" ;;
    *) exit 92 ;; esac`);
  mock('systemctl', `case "$1" in
    cat) [[ -n "$REGISTERED" ]] ;; is-active) echo active ;; show) echo "$REGISTERED" ;;
    *) echo "unexpected systemctl $*" >> "$HOME/log"; exit 91 ;; esac`);
  const run = (args, env = {}) => spawnSync('/bin/bash', [script, ...args], {
    encoding: 'utf8', timeout: 5000,
    env: { HOME: dir, PATH: bin, TEST_UID: '0', METIS_AI_INSTALL_DIR: app, ...env },
  });
  return { dir, app, mock, calls, run };
}
const internal = ['--ensure-bubblewrap'];
for (const [manager, args] of Object.entries({
  'apt-get':'install -y --no-install-recommends --no-remove bubblewrap',
  dnf:'install -y bubblewrap', yum:'install -y bubblewrap', pacman:'-S --needed --noconfirm bubblewrap',
})) test(manager + ': fixed install, executable postcondition and idempotence', t => {
  const { dir, mock, calls, run } = fixture(t);
  writeFileSync(join(dir,'bwrap'), '', { mode: 0o644 });
  mock(manager, 'echo "$*" >> "$HOME/log"; chmod +x "$HOME/bwrap"');
  assert.equal(run(internal).status, 0);
  assert.equal(run(internal, { TEST_UID: '1000' }).status, 0);
  assert.equal(calls(), args);
});
test('empty apt metadata is refreshed before install, not on subsequent runs', t => {
  const { dir, mock, calls, run } = fixture(t);
  mock('apt-get', 'echo "$1" >> "$HOME/log"; if [[ $1 == install ]]; then [[ $NEEDRESTART_MODE == l ]] || exit 4; echo binary > "$HOME/bwrap"; chmod +x "$HOME/bwrap"; fi');
  assert.equal(run(internal, { FAKE_INDEX:'empty' }).status, 0);
  assert.equal(run(internal, { FAKE_INDEX:'empty' }).status, 0);
  assert.equal(calls(), 'update\ninstall');
});
test('internal failures never elevate or continue installation', t => {
  const { mock, calls, run } = fixture(t);
  for (const env of [{ TEST_UID:'1000' }, {}]) {
    const r = run(internal, env);
    assert.notEqual(r.status, 0); assert.match(r.stderr, /Install the bubblewrap package as root/);
  }
  mock('apt-get', 'exit 0'); // Manager success without an executable is failure.
  assert.notEqual(run(internal).status, 0);
  assert.equal(calls(), '');
});
const stable = ['--non-interactive','--version','v1.0.32'];
const source = ['--non-interactive','--commit','aaaaaaa'];
for (const mode of ['stable','source','replace','migration']) test(mode + ': missing dependency blocks work before service changes', t => {
  const { app, mock, run, calls } = fixture(t);
  const registered = mode === 'replace' || mode === 'migration';
  if (mode === 'migration') writeFileSync(join(app,'.metis-ai-install.json'), '{}');
  mock('apt-get', 'echo package >> "$HOME/log"; exit 1');
  const args = mode === 'replace' ? [...source,'--replace-existing'] : mode === 'source' ? source : stable;
  const r = run(args, { TEST_UID:'1000', REGISTERED: registered ? app : '' });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /Install the bubblewrap package as root/);
  assert.equal(calls(), 'sudo\npackage');
});
test('help, uninstall, dry run and rejected targets leave packages untouched', t => {
  const { dir, app, mock, run, calls } = fixture(t);
  mock('apt-get', 'echo unexpected >> "$HOME/log"; exit 90');
  writeFileSync(join(dir,'uninstall.sh'), 'echo uninstall-double');
  assert.equal(run(['--help']).status, 0);
  assert.match(run(['uninstall','--help']).stdout, /uninstall-double/);
  assert.equal(run([...stable,'--dry-run']).status, 0);
  assert.match(run([...internal,'extra']).stderr, /Unknown option/);
  writeFileSync(join(app,'.metis-ai-install.json'), '{}');
  assert.match(run([...stable,'--install-dir',dir], { REGISTERED:app }).stderr, /not the selected/);
  writeFileSync(join(app,'.metis-release.json'), '{}');
  assert.match(run(stable).stderr, /already installed/);
  assert.equal(calls(), '');
});

// A login service put in place again while the old one is still leaving: launchctl refuses it for a moment.
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const mac = process.platform === 'darwin'
test('a service put in place again waits for the old one to be gone, and a refusal of a first one is said at once', { skip: !mac }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'shuimu-service-')), bin = join(home, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'launchctl'), `#!/bin/sh
echo "$1" >> "${home}/calls"
case $1 in
  print) [ -f "${home}/loaded" ] && cat "${home}/loaded" ;;
  bootout) rm -f "${home}/loaded" ;;
  bootstrap) [ "$(grep -c bootstrap "${home}/calls")" -gt 3 ] || { echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; } ;;
esac
`)
  chmodSync(join(bin, 'launchctl'), 0o755)
  Object.assign(process.env, { HOME: home, SHUIMU_HOME: join(home, '.shuimu'), PATH: `${bin}:${process.env.PATH}` })
  try {
    const { loadService, removeStandbyServices } = await import('../src/standby.js')
    assert.throws(() => loadService('com.shuimu.devices.test', ['/bin/true'], {}), /could not load the service/)
    const calls = () => readFileSync(join(home, 'calls'), 'utf8').trim().split('\n')
    assert.equal(calls().filter(c => c === 'bootstrap').length, 1)
    writeFileSync(join(home, 'loaded'), '')
    loadService('com.shuimu.devices.test', ['/bin/true', 'newer'], {})
    assert.equal(calls().filter(c => c === 'bootstrap').length, 4)
    // one of the same name that another home folder put in place is not stopped from here
    const file = join(home, 'Library', 'LaunchAgents', 'com.shuimu.devices.test.plist'), stops = () => calls().filter(c => c === 'bootout').length, before = stops()
    writeFileSync(join(home, 'loaded'), '\tpath = /Users/someone/Library/LaunchAgents/com.shuimu.devices.test.plist\n')
    await removeStandbyServices(['com.shuimu.devices.test'])
    assert.equal(stops(), before)
    assert.ok(!existsSync(file), 'its own file goes')
    writeFileSync(join(home, 'loaded'), `\tpath = ${file}\n`)
    await removeStandbyServices(['com.shuimu.devices.test'])
    assert.equal(stops(), before + 1)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('an update has the idle listeners of an earlier version start again, and leaves alone the one that is answering', { skip: !mac }, async t => {
  const { stdout } = await new Promise(async done => {
    // the paths are read as the modules load: in a process of its own, with a home of its own
    const { execFile } = await import('node:child_process')
    const home = mkdtempSync(join(tmpdir(), 'shuimu-renew-')), bin = join(home, 'bin'), agents = join(home, 'Library', 'LaunchAgents'), states = join(home, '.shuimu', 'run', 'standby')
    t.after(() => rmSync(home, { recursive: true, force: true }))
    for (const d of [bin, agents, states]) mkdirSync(d, { recursive: true })
    writeFileSync(join(bin, 'launchctl'), `#!/bin/sh
echo "$@" >> "${home}/calls"
l="$2"; [ "$1" = kickstart ] && exit 0
printf '\\tstate = running\\n\\tpid = %s\\n' "$(cat "${home}/pid-\${l##*.}")"
`)
    chmodSync(join(bin, 'launchctl'), 0o755)
    const code = `
      const sb = await import(${JSON.stringify(new URL('../src/standby.js', import.meta.url).href)}), { LAUNCHER } = await import(${JSON.stringify(new URL('../src/clients.js', import.meta.url).href)})
      const { ENTRY, VERSION } = await import(${JSON.stringify(new URL('../src/home.js', import.meta.url).href)}), fs = await import('node:fs'), { dirname, join } = await import('node:path')
      const listener = (letter, pid, state) => {
        const label = 'com.shuimu.standby.' + letter.repeat(24)
        fs.writeFileSync(${JSON.stringify(agents)} + '/' + label + '.plist', sb.plistOf(label, [LAUNCHER, 'standby', 'nova', 'run'], {}))
        fs.writeFileSync(${JSON.stringify(home)} + '/pid-' + letter.repeat(24), String(pid))
        if (state) fs.writeFileSync(${JSON.stringify(states)} + '/' + letter + '.state.json', JSON.stringify({ pid, ...state }))
      }
      listener('a', 11, { current: null, prompt: null })
      listener('b', 12, { current: { type: 'task', id: 1 } })
      listener('c', 13, { version: VERSION, current: null })
      listener('d', 14, { version: '0.0.1', prompt: { id: 2 } })
      listener('e', 15, null)
      const renewed = sb.renewServices(), before = await sb.replaced()
      const says = entry => { fs.mkdirSync(dirname(LAUNCHER), { recursive: true }); fs.writeFileSync(LAUNCHER, '#!/bin/sh\\nn="node"\\nexec "$n" "' + entry + '" "$@"\\n') }
      const other = join(${JSON.stringify(home)}, 'cli', '9.9.9', 'bin', 'shuimu.js')
      fs.mkdirSync(dirname(other), { recursive: true }); fs.writeFileSync(other, '')
      says(other); const after = await sb.replaced()
      says(ENTRY); const same = await sb.replaced()
      console.log(JSON.stringify({ renewed, before, after, same, started: fs.readFileSync(${JSON.stringify(home)} + '/calls', 'utf8').split('\\n').filter(l => l.startsWith('kickstart')).map(l => l.at(-1)) }))`
    execFile(process.execPath, ['--input-type=module', '-e', code, 'x'], { env: { ...process.env, HOME: home, SHUIMU_HOME: join(home, '.shuimu'), PATH: `${bin}:${process.env.PATH}` } }, (e, stdout, stderr) => done({ stdout: stdout || String(stderr || e) }))
  })
  assert.deepEqual(JSON.parse(stdout), { renewed: { renewed: 1, busy: 1 }, before: false, after: true, same: false, started: ['a'] })
})

// What makes the interactive `shuimu` smooth to use: lines laid out by words, keys that arrive in pieces, one frame
// for each change of the screen, and a line of input that a slow site never holds.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as createTcp } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.SHUIMU_HOME = join(mkdtempSync(join(tmpdir(), 'shuimu-smooth-')), '.shuimu')
const { flow, rich } = await import('../src/rich.js')
const { clusters, edit, fit, keyReader, strip, view, width } = await import('../src/term.js')

test('a message’s marks are drawn, a block of code is kept as it is, and without colour nothing is touched', () => {
  const draw = s => rich(s, { color: true })
  const src = '# Plan\n- **fix** `login()`\n- [x] done\n```diff\n+a **b**\n-c\n```\nsee https://example.com/a, ok'
  assert.deepEqual(draw(src).map(l => strip(l.text)), ['Plan', '• fix login()', '• ☑ done', '╭ diff', '│ +a **b**', '│ -c', 'see https://example.com/a, ok'])
  assert.match(draw(src)[4].text, /\x1b\[32m\+a \*\*b\*\*/)
  assert.match(draw(src)[6].text, /\x1b\]8;;https:\/\/example\.com\/a\x1b\\/, 'the comma is not part of the address')
  assert.equal(strip(draw('[the docs](https://evil.example/x)')[0].text), 'the docs evil.example', 'a link says where it leads')
  assert.deepEqual(rich(src, { color: false }).map(l => l.text), src.split('\n'))
  assert.equal(strip(draw('a_b * c ** d')[0].text), 'a_b * c ** d', 'loose marks are words')
})

test('a long line is broken between words, its other rows under the first, its colours whole on each row', () => {
  assert.deepEqual(flow('the quick brown fox jumps', 12, 2), ['the quick', '  brown fox', '  jumps'])
  assert.deepEqual(flow('接口文档，第三节改了返回值', 9, 0), ['接口文', '档，第三', '节改了返', '回值'], 'a comma begins no row')
  const rows = flow('one \x1b[1mtwo three\x1b[0m four five', 10, 2)
  for (const r of rows) { assert.ok(width(r) <= 10, r); if (r.includes('\x1b[1m')) assert.match(r, /\x1b\[0m/) }
  assert.equal(rows.map(strip).join(' ').replace(/\s+/g, ' '), 'one two three four five')
  assert.deepEqual(flow('x'.repeat(25), 10, 2).map(width), [10, 10, 9], 'what has no space is broken where it must')
  for (const cols of [8, 13, 40]) for (const r of flow('修复 login 页的 empty state ✅ 👨‍👩‍👧 再跑一遍 all the tests '.repeat(3), cols, 4)) assert.ok(width(r) <= cols, `${cols}: ${r}`)
})

test('an emoji of several characters is one: two columns, one step of the cursor, one Backspace', () => {
  assert.deepEqual(['✅', '👨‍👩‍👧', '🇨🇳', '👍🏽', '❤️', 'é', 'ab'].map(width), [2, 2, 2, 2, 2, 1, 2])
  assert.equal(edit({ text: 'a👨‍👩‍👧', at: 9 }, { name: 'backspace' }).text, 'a')
  assert.equal(edit({ text: '👍🏽b', at: 0 }, { name: 'right' }).at, 4)
  assert.equal(fit('👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧', 5), '👨‍👩‍👧👨‍👩‍👧…')
  assert.deepEqual(view('👨‍👩‍👧ab', 10, 10), { shown: '👨‍👩‍👧ab', column: 4 })
})

test('keys that a slow line cuts in two are read whole; Option and Ctrl move by word', () => {
  const read = keyReader(), names = (...chunks) => chunks.flatMap(c => read(c)).map(k => k.name)
  assert.deepEqual(names('\x1b[', 'A'), ['up'])
  assert.deepEqual(names('\x1b[1;', '3D', '\x1bO', 'C'), ['wordLeft', 'right'])
  assert.deepEqual(names('\x1b'), ['escape'])
  assert.deepEqual(names('\x1bb\x1bf\x1b[1;5C\x1bd\x1b\x7f'), ['wordLeft', 'wordRight', 'wordRight', 'wordDelete', 'word'])
  const pasted = ['\x1b[200~two\nlines\x1b[20', '1~x'].flatMap(c => read(c))
  assert.deepEqual(pasted, [{ name: 'text', text: 'two\nlines', pasted: true }, { name: 'text', text: 'x' }])
  const go = (text, at, name) => edit({ text, at }, { name })
  assert.equal(go('fix the login', 13, 'wordLeft').at, 8)
  assert.equal(go('fix the login', 3, 'wordRight').at, 7)
  assert.equal(go('fix the login', 3, 'wordDelete').text, 'fix login')
})

const said = (site, text) => site.said.push({ id: site.said.length + 1, by: 'bob', text, created_at: Date.now(), files: [] })
/** A site that answers as slowly as it is told to, with one space, one group and what is said there. */
async function slowSite() {
  const said = [{ id: 1, by: 'bob', text: 'hello', created_at: Date.now(), files: [] }], wait = { ms: 0, refuse: false }
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    const path = req.url.split('?')[0], send = (x, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(x)) }
    if (wait.cut) return req.socket.destroy()
    if (wait.down) { res.writeHead(502, { 'content-type': 'text/html' }); return res.end('') }
    if (/wait|events|poll|live/.test(req.url)) return void setTimeout(() => send({}), 20_000).unref()
    if (path === '/api/desktop/me') { if (wait.first) await new Promise(r => setTimeout(r, wait.first)); return send({ login: 'ada', spaces: [{ login: 'delta', role: 'member' }], invitations: [] }) }
    if (path.endsWith('/presence')) return send({ people: [{ login: 'ada', you: true, online: true }, { login: 'bob', online: true }], agents: [] })
    if (path.endsWith('/groups')) return send([{ id: 7, name: 'General', latest: said.at(-1).id }, { id: 8, name: 'Ops', latest: 0 }])
    if (path.endsWith('/groups/8/messages')) return send({ messages: [] })
    if (path.endsWith('/groups/7/messages')) {
      await new Promise(r => setTimeout(r, wait.ms))
      if (req.method === 'GET') { const before = Number(new URL(req.url, 'http://x').searchParams.get('before')) || Infinity; return send({ messages: said.filter(m => m.id < before).slice(-50) }) }
      if (wait.refuse) return send({ message: 'no' }, 400)
      const m = { id: said.length + 1, by: 'ada', text: JSON.parse(body).text, created_at: Date.now(), files: [] }
      said.push(m)
      return send(m)
    }
    send({}, 404)
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  return { said, wait, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close() } }
}
function terminal(columns = 90, rows = 24) {
  const input = Object.assign(new EventEmitter(), { setRawMode() {}, setEncoding() {}, resume() {}, pause() {} }), writes = []
  const output = Object.assign(new EventEmitter(), { columns, rows, write: s => { writes.push(String(s)); return true } })
  const text = from => strip(writes.slice(from).join('').replace(/\x1b\[\d+;1H/g, '\n'))
  const settle = async (want, ms = 5000, from = 0) => { for (const end = Date.now() + ms; Date.now() < end;) { if (want.test(text(from))) return; await new Promise(r => setTimeout(r, 10)) } assert.match(text(from), want) }
  return { input, output, writes, text, settle, type: s => input.emit('data', s) }
}

test('the first screen stands before the site answers, and a slow site holds no key back: a line is on its way while the next is written', async () => {
  const site = await slowSite()
  process.env.SHUIMU_SITE = site.url
  const { homeFile, run } = await import('../src/shell.js')
  const who = { login: 'ada', cookie: 'c', session: 's' }, kept = homeFile(join(process.env.SHUIMU_HOME, 'home.json'))
  const ui = t => ({ input: t.input, output: t.output, agents: () => [], held: () => false, every: 600_000, project: null, cache: kept, show: () => {} })
  try {
    const first = terminal(), one = run(who, ui(first))
    await first.settle(/delta {2}2 of 2/)
    first.type('\x04'); assert.equal(await one, 0)
    // the second time it opens on what it showed last, the site still silent
    site.wait.first = 700
    const term = terminal(), at = Date.now(), done = run(who, ui(term))
    await term.settle(/delta {2}/, 600)
    assert.ok(Date.now() - at < 600, 'before the site answered')
    term.type('#gen\r')
    await term.settle(/── #General[\s\S]*bob {2}\d\d:\d\d\n▎ hello/)
    site.wait.ms = 500
    const from = term.writes.length, sent = Date.now()
    term.type('first line\r'); term.type('next')
    await term.settle(/first line[\s\S]*› next/, 300, from)
    assert.ok(Date.now() - sent < 300 && site.said.length === 1, 'both are on the screen before the site has the first')
    await term.settle(/● ada {2}\d\d:\d\d\n▎ first line/)
    assert.equal(site.said.at(-1).text, 'first line')
    // going back to a conversation shows it as it was, at once, and what was said since under it
    term.type('\x15#ops\r')
    await term.settle(/── #Ops/)
    said(site, 'and since then')
    const back = term.writes.length, left = Date.now()
    term.type('\x1b')
    await term.settle(/── #General[\s\S]*first line/, 300, back)
    assert.ok(Date.now() - left < 300)
    await term.settle(/▎ and since then/, 2000, back)
    term.type('next')
    // refused while something else is being written: that stays, and ↑ brings the other back
    site.wait.refuse = true
    term.type(' one\r'); term.type('later')
    await term.settle(/Not sent; ↑ brings it back: next one/)
    term.type('\x15\x1b[A')
    await term.settle(/› next one/)
    // each change of the screen is one whole frame
    for (const w of term.writes.filter(w => w.length > 60 && !w.startsWith('\x1b[?1004'))) assert.ok(w.startsWith('\x1b[?2026h') && w.endsWith('\x1b[?2026l'), JSON.stringify(w.slice(0, 80)))
    // leaving right after a line waits for it, and only for it
    site.wait.refuse = false
    const goes = terminal(), over = run(who, ui(goes))
    await goes.settle(/delta {2}2 of 2/)
    goes.type('#gen')
    await goes.settle(/› # #General/)
    // the list closes as Enter is pressed in it, though the site takes half a second to say what was said there
    const chose = goes.writes.length, pressed = Date.now()
    goes.type('\r')
    await goes.settle(/› write to #General/, 300, chose)
    assert.ok(Date.now() - pressed < 300)
    await goes.settle(/── #General/)
    goes.type('one last thing\r'); goes.type('\x04')
    await goes.settle(/sending your last line/)
    assert.equal(await over, 0)
    assert.equal(site.said.at(-1).text, 'one last thing')
    // Ctrl+C clears the line, says how to leave, and leaves the second time
    term.type('\x03'); term.type('\x03')
    await term.settle(/Ctrl\+C again to leave/)
    term.type('\x03')
    assert.equal(await done, 0)
  } finally { site.close() }
})

test('while a new version of the site starts, nothing is written over what is read, and what was opened then opens by itself', async () => {
  const site = await slowSite()
  process.env.SHUIMU_SITE = site.url
  const { run } = await import('../src/shell.js')
  try {
    const term = terminal(), done = run({ login: 'ada', cookie: 'c', session: 's' }, { input: term.input, output: term.output, agents: () => [], held: () => false, every: 100, project: null, show: () => {} })
    await term.settle(/delta {2}2 of 2/)
    term.type('#gen\r')
    await term.settle(/── #General[\s\S]*hello/)
    site.wait.down = true
    const from = term.writes.length
    await term.settle(/no connection, trying again/, 3000, from)
    await new Promise(r => setTimeout(r, 600)) // asked again several times meanwhile
    assert.doesNotMatch(term.text(from), /502|not answering/)
    term.type('#ops\r')
    await term.settle(/! The site is not answering just now/, 3000, from)
    assert.doesNotMatch(term.text(from), /── #Ops|answered 502/)
    site.wait.down = false
    await term.settle(/── #Ops[\s\S]*nothing said here yet/, 3000, from)
    term.type('\x04')
    assert.equal(await done, 0)
  } finally { site.close() }
})

test('a line that drops connections: what was not sent is asked again, a slow read twice at once, a write that may have arrived never', async t => {
  const { PATIENCE, reach } = await import('../src/site.js'), real = globalThis.fetch, was = { ...PATIENCE }
  t.after(() => { globalThis.fetch = real; Object.assign(PATIENCE, was) })
  const fail = code => Object.assign(new TypeError('fetch failed'), { cause: { code } }), init = () => ({})
  // a gateway that takes the connection while its own way out is stuck: the wait is the short one, and it is tried again
  let taken = 0
  const stuck = createTcp(() => { taken++ }).listen(0, '127.0.0.1')
  t.after(() => stuck.close())
  await new Promise(r => stuck.once('listening', r))
  await assert.rejects(reach(`https://127.0.0.1:${stuck.address().port}/`, () => ({ signal: AbortSignal.timeout(20_000) })), e => e.cause?.code === 'UND_ERR_CONNECT_TIMEOUT')
  assert.equal(taken, 3)
  let asked = 0
  const answers = (...list) => { asked = 0; globalThis.fetch = async () => { const x = list[asked++]; if (x instanceof Error) throw x; return typeof x === 'function' ? x() : x } }
  const lost = 'UND_ERR_CONNECT_TIMEOUT'
  answers(fail(lost), fail(lost), 'ok')
  assert.deepEqual([await reach('u', init), asked], ['ok', 3], 'a write whose connection was never made')
  answers(fail(lost), fail(lost), fail(lost), 'ok')
  await assert.rejects(reach('u', init), /fetch failed/)
  assert.equal(asked, 3)
  answers(fail('ECONNRESET'), 'ok')
  await assert.rejects(reach('u', init), /fetch failed/)
  assert.equal(asked, 1, 'a write cut off half way may have been taken')
  answers(fail('ECONNRESET'), 'ok')
  assert.deepEqual([await reach('u', init, { read: true }), asked], ['ok', 2])
  PATIENCE.second = 30
  answers(() => new Promise(() => {}), 'second')
  assert.equal(await reach('u', init, { read: true }), 'second')
  answers(() => new Promise(r => setTimeout(r, 90, 'first')), fail('ECONNREFUSED'))
  assert.equal(await reach('u', init, { read: true }), 'first', 'the second try failing takes nothing from the first')
})

test('no way to the site: it is said once and calmly, the line not sent is back, and goes when it is sent again', async () => {
  const site = await slowSite()
  process.env.SHUIMU_SITE = site.url
  const { run } = await import('../src/shell.js')
  try {
    const term = terminal(), done = run({ login: 'ada', cookie: 'c', session: 's' }, { input: term.input, output: term.output, agents: () => [], held: () => false, every: 100, project: null, show: () => {} })
    await term.settle(/delta {2}2 of 2/)
    term.type('#gen\r')
    await term.settle(/── #General[\s\S]*hello/)
    site.wait.cut = true
    const from = term.writes.length
    term.type('are you there\r')
    await term.settle(/! The site could not be reached just now/, 5000, from)
    term.type('\r')
    await new Promise(r => setTimeout(r, 1500))
    assert.doesNotMatch(term.text(from), /did not answer|ECONNRESET|UND_ERR/)
    assert.equal(term.text(from).split('! The site could not be reached').length, 2, 'said once')
    site.wait.cut = false
    term.type('\r')
    const until = Date.now() + 5000
    while (site.said.at(-1).text !== 'are you there' && Date.now() < until) await new Promise(r => setTimeout(r, 50))
    assert.equal(site.said.filter(m => m.text === 'are you there').length, 1)
    term.type('\x04')
    assert.equal(await done, 0)
  } finally { site.close() }
})

test('a group with more that is new than a screen holds says how many, shows the last, and lists the ones for the reader at the end', async () => {
  const site = await slowSite()
  process.env.SHUIMU_SITE = site.url
  const { run } = await import('../src/shell.js'), { groupKey, markRead } = await import('../src/people.js')
  for (let n = 2; n <= 130; n++) said(site, n === 60 ? '@ada which branch is it on?' : n === 125 ? '**Build**: @ada please look' : `line ${n}`)
  markRead(groupKey('delta', 7), 9, '@ada')
  try {
    const term = terminal(90, 60), done = run({ login: 'ada', cookie: 'c', session: 's' }, { input: term.input, output: term.output, agents: () => [], held: () => false, every: 600_000, project: null, show: () => {} })
    await term.settle(/delta {2}2 of 2/)
    const from = term.writes.length
    term.type('#gen\r')
    await term.settle(/── #General · delta ─+ 121 new lines\n {2}the last 20 are below; the ones before them: \/earlier\n/, 5000, from)
    await term.settle(/▎ line 111\n[\s\S]*▎ line 130\n\n▌ 2 of the new lines are for you {2}\/find 1 goes to it\n {3}1 \d\d:\d\d bob {2}which branch is it on\?\n {3}2 \d\d:\d\d bob {2}Build: @ada please look\n/, 5000, from)
    assert.doesNotMatch(term.text(from), /line 110\n/)
    // the one that names her stands out: said beside the name, and a broad bar
    assert.match(term.text(from), /● bob {2}\d\d:\d\d {3}@you \n█ Build: @ada please look|● bob {2}\d\d:\d\d {3}@you \n█ \*\*Build\*\*: @ada please look/)
    const there = term.writes.length
    term.type('/find 1\r')
    await term.settle(/what was said up to that line ──\n[\s\S]*▎ line 59\n\n● bob {2}\d\d:\d\d {3}@you \n█ @ada which branch is it on\?\n/, 5000, there)
    term.type('\x04')
    assert.equal(await done, 0)
  } finally { site.close() }
})

test('what is shown of a session in a line or two has no Markdown marks in it, and none of the client’s own notes', async () => {
  const [{ plainly }, { turnsOf }, { visibleMessage }] = await Promise.all(['shell', 'project', 'session-dialog'].map(f => import(`../src/${f}.js`)))
  assert.equal(plainly('**Done**: `app.js`\n- one\n- two - and a half'), 'Done: app.js · one · two - and a half')
  assert.equal(plainly(turnsOf([{ kind: 'user', text: 'go' }, { kind: 'assistant', text: 'Moved.\n\n- **Kept:** all' }])[0].said), 'Moved. · Kept: all')
  const codex = text => visibleMessage({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } })
  assert.equal(codex('<turn_aborted>\nThe user interrupted the previous turn on purpose.\n</turn_aborted>'), null)
  assert.equal(codex('what about <turn_aborted>?').text, 'what about <turn_aborted>?')
})

test('a page pasted into the line costs a key no more than a word does, and the cursor stands where it stood', () => {
  const page = '一段很长的中文 and code `x` '.repeat(4000), t = performance.now()
  for (let n = 0; n < 100; n++) view(page + 'a'.repeat(n), page.length + n, 100)
  assert.ok(performance.now() - t < 1000, `100 keys took ${Math.round(performance.now() - t)} ms`)
  // as measured from the line's beginning, step by step
  const slow = (text, at, cols) => { let start = 0; const all = [...clusters(text)]; for (const [ch] of all) { if (width(text.slice(start, at)) <= cols - 1) break; start += ch.length } return width(text.slice(start, at)) }
  for (const text of ['abc 中文 👨‍👩‍👧 é '.repeat(8), '中'.repeat(90), 'x'.repeat(130)])
    for (const cols of [7, 20, 61]) {
      let at = 0
      for (const [ch] of [...clusters(text), ['']]) {
        assert.equal(view(text, at, cols).column, slow(text, at, cols), `${text.slice(0, 12)} at ${at} of ${cols}`)
        at += ch.length
      }
    }
})

test('a table stands in columns, and where it does not fit each of its rows is read on its own', () => {
  const src = 'Done:\n| File | Lines |\n|:--|--:|\n| `a|b.js` | 12 |\n| 中文 | **3** |\n\nand | no table', draw = cols => rich(src, { color: true, cols }).map(l => strip(l.text))
  assert.deepEqual(draw(80), ['Done:', 'File   │ Lines', '───────┼──────', 'a|b.js │    12', '中文   │     3', '', 'and | no table'])
  assert.deepEqual(draw(12).slice(0, 5), ['Done:', 'a|b.js', '  Lines  12', '中文', '  Lines  3'])
  assert.deepEqual(rich('a | b\nc | d', { color: true }).map(l => strip(l.text)), ['a | b', 'c | d'], 'bars alone are no table')
})

test('a name Claude Code made up from the folder does not take the place of what a session was asked', async () => {
  const { givenName } = await import('../src/project.js')
  assert.equal(givenName({ name: 'project-34', cwd: '/w/project' }), '')
  assert.equal(givenName({ name: 'project-plan', cwd: '/w/project' }), 'project-plan')
  assert.equal(givenName({ name: 'Fix the login page', cwd: '/w/project' }), 'Fix the login page')
  assert.equal(givenName(undefined), '')
})

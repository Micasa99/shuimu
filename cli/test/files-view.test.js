// The team files gone through with the keys (src/files-view.js): the tree, the list, the look at a file, the keys.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { chosenFile, entries, filesKey, filesScreen, goTo, localName, newFiles, saveInto, setBody, setTree, wanted } from '../src/files-view.js'
import { strip, width } from '../src/term.js'

const url = name => '/api/spaces/tide/team-files?at=' + 'a'.repeat(40) + '&name=' + encodeURIComponent(name)
const file = (name, size = 100) => ({ name, size, url: url(name) })
const lib = { sha: 'a'.repeat(40), folders: ['ops', 'ops/runbooks', 'docs'], files: [file('README.md'), file('ops/oncall.md'), file('ops/runbooks/restart 10.md'), file('ops/runbooks/restart 2.md'), file('docs/plan.pdf', 3_000_000), file('docs/big.txt', 900_000)] }
const opened = (spaces = ['tide', 'reef']) => { const p = newFiles('tide', spaces); setTree(p, lib); return p }
const press = (p, ...keys) => { let last; for (const k of keys) last = filesKey(p, typeof k === 'string' ? k.length === 1 ? { name: 'text', text: k } : { name: k } : k); return last }
const names = p => entries(p).map(e => e.name)
const screen = (p, w = 120, h = 24) => filesScreen(p, w, h).lines.map(strip)

test('folders are gone into and out of, each where it was left', () => {
  const p = opened()
  assert.deepEqual(names(p), ['docs', 'ops', 'README.md'], 'folders first')
  press(p, 'down', 'right')
  assert.equal(p.path, 'ops')
  press(p, 'enter')
  assert.deepEqual([p.path, names(p)], ['ops/runbooks', ['restart 2.md', 'restart 10.md']], 'numbers in their order')
  press(p, 'left')
  assert.equal(chosenFile(p).path, 'ops/runbooks', 'the folder it came out of is the one chosen')
  press(p, 'h')
  assert.deepEqual([p.path, chosenFile(p).name], ['', 'ops'])
  assert.equal(press(p, 'left'), undefined, 'above the top there is nothing')
  assert.deepEqual(press(p, 'escape'), { close: true })
})

test('a file is looked up by any part of its path, from the folder the reader is in', () => {
  const p = opened()
  press(p, '/', 'r', 'e', 's', 't')
  assert.deepEqual(names(p), ['restart 2.md', 'restart 10.md'])
  assert.match(screen(p).join('\n'), /› ops\/runbooks\/restart 2\.md/)
  press(p, ' ', '1', '0')
  assert.deepEqual(names(p), ['restart 10.md'], 'd, s and the space are words here, not keys')
  press(p, 'escape')
  assert.equal(p.query, null); assert.equal(p.path, '')
  press(p, { name: 'text', text: '/plan' }); assert.deepEqual(names(p), ['plan.pdf'], 'typed fast, it comes as one'); press(p, 'escape')
  press(p, 'home', { name: 'text', text: 'jj' }); assert.equal(p.index, 2); press(p, 'home')
  press(p, '/', 'z', 'z'); assert.match(screen(p).join('\n'), /No file or folder by that name/)
  press(p, 'backspace', 'backspace', 'backspace'); assert.equal(p.query, null)
  press(p, '/', 'r', 'u', 'n', 'enter')
  assert.equal(p.path, 'ops/runbooks'); assert.equal(p.query, null)
})

test('what a file holds is asked for once it is looked at: a small one at once, a large one when it is opened, a picture never', () => {
  const p = opened()
  assert.equal(wanted(p), null, 'a folder')
  assert.match(screen(p).join('\n'), /› docs\/ .*│ {3}big\.txt/, 'what is in it stands beside it')
  press(p, 'down', 'enter'); assert.match(screen(p).join('\n'), /› runbooks\/ .*│ {3}restart 2\.md/)
  setTree(p, { ...lib, folders: [...lib.folders, 'ops/empty'] }); goTo(p, 'ops'); press(p, 'home'); assert.match(screen(p).join('\n'), /› empty\/ .*│ nothing here yet/); setTree(p, lib)
  goTo(p, 'docs'); assert.equal(chosenFile(p).name, 'big.txt'); assert.equal(wanted(p), null)
  assert.match(screen(p).join('\n'), /878\.9 KB · Enter reads it/)
  press(p, 'enter'); assert.equal(wanted(p).name, 'big.txt')
  press(p, 'escape', 'down'); assert.equal(chosenFile(p).name, 'plan.pdf'); assert.equal(wanted(p), null)
  assert.deepEqual(press(p, 'o'), { open: url('docs/plan.pdf') + '&preview=1' })
  goTo(p, 'ops/oncall.md')
  assert.equal(wanted(p).path, 'ops/oncall.md')
  setBody(p, 'ops/oncall.md', Buffer.from('# Rota\n' + Array.from({ length: 60 }, (_, i) => `line ${i}\x1b[2J`).join('\n')))
  assert.equal(wanted(p), null, 'asked for once')
  assert.match(screen(p)[0], /^tide \/ ops \/ oncall\.md .*0%$/)
  assert.ok(!filesScreen(p, 120, 24).lines.join('').includes('\x1b[2J'), 'what is in it draws nothing')
  press(p, 'end'); assert.match(screen(p).join('\n'), /line 59/); assert.match(screen(p)[0], /100%$/)
  press(p, 'left'); assert.equal(p.read, null); assert.equal(p.path, 'ops')
  assert.match(screen(p).join('\n'), /│ line 3\[2J/, 'a look at it stays beside the list')
  setBody(p, 'README.md', Buffer.from([0, 1, 2])); goTo(p, 'README.md')
  assert.match(screen(p).join('\n'), /Not text · D saves it here/)
})

test('the tree read anew leaves the reader where they are, or as near as is still there', () => {
  const p = opened()
  goTo(p, 'ops/runbooks'); press(p, 'down')
  setBody(p, 'README.md', Buffer.from('old'))
  setTree(p, lib); assert.equal(p.bodies.size, 1, 'nothing changed: what was read is kept')
  setTree(p, { ...lib, sha: 'b'.repeat(40), files: [file('ops/runbooks/a.md'), ...lib.files] })
  assert.equal(chosenFile(p).name, 'restart 10.md'); assert.equal(p.bodies.size, 0)
  setTree(p, { ...lib, sha: 'c'.repeat(40), folders: ['docs'], files: [file('README.md')] })
  assert.equal(p.path, ''); assert.ok(chosenFile(p))
  assert.equal(goTo(p, 'nope.md'), false)
})

test('D and S take a file, never a folder; Tab goes on to the next space', () => {
  const p = opened()
  assert.equal(press(p, 'd'), undefined); assert.match(p.problem, /folder is not saved whole/)
  goTo(p, 'ops'); press(p, 'end')
  assert.deepEqual([press(p, 'd').as, press(p, 'S').take.path], ['save', 'ops/oncall.md'])
  assert.deepEqual(press(p, 'tab'), { load: true }); assert.deepEqual([p.space, p.tree], ['reef', null])
  assert.match(screen(p).join('\n'), /Team files · reef[\s\S]*reading…/)
  assert.equal(press(opened(['tide']), 'tab'), undefined)
})

test('a click chooses a row, and opens the one chosen; every size of window is filled, and no more', () => {
  const p = opened()
  screen(p); press(p, { name: 'click', row: 4, column: 5 }); assert.equal(chosenFile(p).name, 'ops')
  press(p, { name: 'click', row: 4, column: 100 }); assert.equal(p.path, '', 'the look beside the list is not the list')
  press(p, { name: 'click', row: 4, column: 5 }); assert.equal(p.path, 'ops')
  setBody(p, 'ops/oncall.md', Buffer.from('值班表：周一 bob，周二 carol\n'.repeat(40)))
  for (const at of ['ops', 'ops/oncall.md', '']) for (const w of [8, 30, 60, 89, 90, 200]) for (const h of [1, 3, 5, 7, 8, 14, 24, 60]) {
    goTo(p, at)
    const { lines } = filesScreen(p, w, h)
    assert.equal(lines.length, h, `${w}×${h}`)
    assert.ok(lines.every(l => width(l) <= w), `${w}×${h}`)
  }
})

test('a file is saved under its own name, and never over one that is there', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shuimu-files-'))
  try {
    await saveInto(dir, 'ops/a.md', Buffer.from('1')); await saveInto(dir, 'docs/a.md', Buffer.from('2'))
    assert.deepEqual(readdirSync(dir).sort(), ['a (2).md', 'a.md']); assert.equal(readFileSync(join(dir, 'a.md'), 'utf8'), '1')
    assert.equal(localName('x/..\\..\\b\x1b[2J.md'), '.. .. b [2J.md')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

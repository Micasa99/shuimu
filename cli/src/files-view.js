// The team files of a space, gone through with the keys: `/files` in the shell. It has the whole window, as the list of
// sessions has. The site gives the tree of a space's files in one answer, so going in and out of folders and looking a
// file up wait for nothing; what a file holds is asked for once it is looked at. The keys are those of the terminal's
// own file managers (yazi, lf, ranger): ← → out and in, a look at the chosen one beside the list, / to look one up.
//
// The state is `st.picker` with kind 'files'. filesScreen() draws it; filesKey() takes a key and says what the shell is
// to do, if anything: {close}, {take: file, as: 'save' | 'send'}, {open: url}.
import { t } from './lang.js'
import { flow, rich } from './rich.js'
import { between, clusters, fit, plain, width } from './term.js'
import { bold, dim, lagoon, sand } from './ui.js'

/** The largest file looked at beside the list as it is come to; a larger one is read once it is opened. */
export const GLANCE = 256 * 1024
/** How much of a file is laid out as text: more than anyone reads in a terminal. */
const LINES = 20_000
const SHOWN = /\.(png|jpe?g|webp|gif|pdf|mp[34]|webm|ogg|wav|m4a)$/i // what the browser shows by itself (as src/team-files.ts has it)
const PACKED = /\.(docx?|xlsx?|pptx?|zip|gz|tgz|tar|7z|rar|woff2?|ttf|ico|bin|exe|dmg|pkl|npy|npz|parquet|sqlite|db)$/i
const parentOf = path => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const leaf = path => path.slice(path.lastIndexOf('/') + 1)
export const sizeText = n => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

/** The site's answer as folders with what is in each: Map path → [{name, path, dir, size?, url?}], folders first. */
export function treeOf(lib) {
  const tree = new Map([['', []]])
  for (const f of lib.folders || []) tree.set(f.name ?? f, [])
  const into = e => {
    const up = parentOf(e.path)
    if (!tree.has(up)) { tree.set(up, []); into({ name: leaf(up), path: up, dir: true }) } // a file read alone, its folder not said
    tree.get(up).push(e)
  }
  for (const f of lib.folders || []) { const path = f.name ?? f; into({ name: leaf(path), path, dir: true }) }
  for (const f of lib.files || []) { const path = f.name ?? f; into({ name: leaf(path), path, size: f.size, url: f.url }) }
  const order = new Intl.Collator('zh', { numeric: true }).compare
  for (const list of tree.values()) list.sort((a, b) => !!b.dir - !!a.dir || order(a.name, b.name))
  return tree
}

export const newFiles = (space, spaces, path = '') => ({ kind: 'files', space, spaces, tree: null, path, index: 0, top: 0, left: new Map(), query: null, read: null, look: true, bodies: new Map(), note: '', problem: '' })

/** What the list holds: a folder's own, or everything under it whose path has the words looked for. */
export function entries(p) {
  const here = p.tree?.get(p.path) || []
  const words = (p.query || '').toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return here
  if (p.found?.query === p.query && p.found.path === p.path && p.found.tree === p.tree) return p.found.list
  const under = p.path ? p.path + '/' : '', list = []
  for (const all of p.tree.values()) for (const e of all) {
    if (!e.path.startsWith(under)) continue
    const said = e.path.slice(under.length).toLowerCase()
    if (words.every(w => said.includes(w))) list.push(e)
  }
  // the ones named so come before the ones that only stand in a folder named so
  const named = e => words.every(w => e.name.toLowerCase().includes(w))
  list.sort((a, b) => named(b) - named(a) || a.path.length - b.path.length || (a.path < b.path ? -1 : 1))
  p.found = { query: p.query, path: p.path, tree: p.tree, list }
  return list
}
export const chosenFile = p => p.read || entries(p)[p.index] || null

/** Goes to a path: into a folder, or to a file in its folder, opened. False where there is none. */
export function goTo(p, path) {
  const want = path.replace(/^\/+|\/+$/g, '')
  p.query = null; p.read = null
  if (p.tree.has(want)) { enter(p, want); return true }
  const at = p.tree.get(parentOf(want))?.findIndex(e => e.path === want) ?? -1
  if (at < 0) return false
  p.path = parentOf(want); p.index = at; p.top = 0
  read(p, p.tree.get(p.path)[at])
  return true
}
function enter(p, path, on) {
  if (p.query === null) p.left.set(p.path, p.index)
  p.query = null; p.path = path; p.top = 0
  const list = p.tree.get(path) || [], at = on ? list.findIndex(e => e.path === on) : p.left.get(path) ?? 0
  p.index = Math.max(0, Math.min(at, list.length - 1))
}
function read(p, file) { p.read = file; p.line = 0 }
/** The tree read anew: the reader stays where they are, as far as that is still there. */
export function setTree(p, lib) {
  const was = p.tree && entries(p)[p.index]?.path
  if (p.sha !== lib.sha) p.bodies = new Map() // what was read may have changed since
  p.tree = treeOf(lib); p.sha = lib.sha
  while (p.path && !p.tree.has(p.path)) p.path = parentOf(p.path)
  const list = entries(p), at = was ? list.findIndex(e => e.path === was) : -1
  p.index = at >= 0 ? at : Math.max(0, Math.min(p.index, list.length - 1))
  if (p.read) p.read = p.tree.get(parentOf(p.read.path))?.find(e => e.path === p.read.path) || null
}

/** What stands in for a file's text where it has none to show. */
const wordless = file => SHOWN.test(file.name) ? t('O opens it in the browser · D saves it here') : t('Not text · D saves it here')
/** The file whose text is to be asked for now, if it is not here: the one being read, or a small one being looked at. */
export function wanted(p) {
  const file = chosenFile(p)
  if (!file || file.dir || p.bodies.has(file.path) || SHOWN.test(file.name) || PACKED.test(file.name)) return null
  return p.read || (p.look && !(file.size > GLANCE)) ? file : null
}
/** A file's bytes as they came: kept as text, or as not being text. */
export function setBody(p, path, bytes) {
  const text = bytes.toString('utf8')
  p.bodies.set(path, bytes.includes(0) || !Buffer.from(text).equals(bytes) ? { binary: true } : { text: plain(text, true).replace(/\n+$/, '') })
}
/** A file's text in rows of `cols`; Markdown laid out as a message is, any other line as it stands. */
function rowsOf(p, file, cols) {
  if (file.dir) return null
  const body = p.bodies.get(file.path)
  if (SHOWN.test(file.name) || PACKED.test(file.name) || body?.binary) return [dim(wordless(file))]
  if (body?.problem) return [sand(body.problem)]
  if (!body) return [dim(!p.read && file.size > GLANCE ? t('{size} · Enter reads it', { size: sizeText(file.size) }) : t('reading…'))]
  if (body.cols === cols) return body.rows
  const all = body.text.split('\n'), lines = all.slice(0, LINES)
  const laid = !body.text ? [dim(t('This file is empty.'))] : /\.(md|markdown)$/i.test(file.name)
    ? rich(lines.join('\n'), { cols }).flatMap(l => flow(l.text, cols, l.hang)) : lines.flatMap(l => flow(l, cols, Math.min(8, /^\s*/.exec(l)[0].length)))
  if (all.length > LINES) laid.push('', dim(t('… {n} more lines · D saves all of it here', { n: all.length - LINES })))
  body.cols = cols; body.rows = laid
  return laid
}

const nameRow = (e, on, w, from = -1) => {
  const size = e.dir || e.size == null ? '' : sizeText(e.size), room = w - 2 - (size ? width(size) + 2 : 0)
  const said = plain(from < 0 ? e.name : e.path.slice(from)) + (e.dir ? '/' : ''), text = short(said, room)
  return between((on ? lagoon('› ') : '  ') + (e.dir ? lagoon(on ? bold(text) : text) : on ? bold(text) : text), dim(size), w)
}
/** A path cut at its beginning, where what it has in common with the others stands. */
function short(s, cols) {
  if (width(s) <= cols) return s
  if (!s.slice(0, -1).includes('/')) return fit(s, cols)
  let out = '', w = 1
  for (const [ch, cw] of [...clusters(s)].reverse()) { if (w + cw > cols) break; out = ch + out; w += cw }
  return '…' + out
}
/** The longest of the ways to say it that fits. */
const roomy = (w, ...ways) => ways.find(x => width(x) <= w) ?? ways.at(-1)

/** The window's rows: where the reader is, the list with a look at the chosen one beside it (below it in a narrow
 * window), and what the keys do. */
export function filesScreen(p, w, high) {
  const crumbs = [p.space, ...p.path.split('/').filter(Boolean)].map(plain), foot = []
  const lines = [], body = Math.max(1, high - (high >= 8 ? 5 : high >= 5 ? 3 : 1)), more = p.spaces.length > 1
  p.high = body
  if (p.read) {
    const rows = rowsOf(p, p.read, Math.max(8, w - 4)), last = Math.max(0, rows.length - body)
    p.line = Math.max(0, Math.min(p.line, last)); p.last = last
    lines.push(between(short([...crumbs, plain(p.read.name)].join(' / '), Math.max(8, w - 22)), dim(`${p.read.size == null ? '' : sizeText(p.read.size) + '  '}${last ? Math.round((p.line / last) * 100) + '%' : ''}`), w))
    lines.push(...rows.slice(p.line, p.line + body).map(r => '  ' + r))
    foot.push(roomy(w, t('↑↓ Space scroll · ← back · D save here · S send · O in the browser · Esc back'), t('↑↓ scroll · ← back · D save · S send · O browser'), '↑↓ ← D S O'))
  } else {
    const list = p.tree ? entries(p) : [], on = list[p.index]
    const title = bold(t('Team files')) + dim(' · ') + crumbs.map((c, i) => (i === crumbs.length - 1 ? bold(c) : dim(c))).join(dim(' / '))
    lines.push(between(title, dim(list.length ? `${p.index + 1} / ${list.length}` : ''), w))
    const side = p.look && w >= 90, below = p.look && !side && body >= 12 && !!on
    const rows = below ? Math.ceil(body / 2) : body, wide = side ? Math.max(36, Math.min(64, Math.floor(w * 0.4))) : w
    if (p.index < p.top) p.top = p.index
    if (p.index >= p.top + rows) p.top = p.index - rows + 1
    p.top = Math.max(0, Math.min(p.top, list.length - rows)); p.rows = rows; p.wide = wide
    const from = p.query ? (p.path ? p.path.length + 1 : 0) : -1 // looked up: each by its path from here
    const left = !p.tree ? [dim('  ' + (p.problem ? '' : t('reading…')))] : list.length ? list.slice(p.top, p.top + rows).map((e, i) => nameRow(e, p.top + i === p.index, wide, from))
      : [dim('  ' + (p.query ? t('No file or folder by that name') : t('nothing here yet')))]
    const inside = on?.dir && p.tree.get(on.path)
    const look = (cols, most) => !on ? [] : inside ? (inside.length ? inside.slice(0, most).map(e => nameRow(e, false, cols)) : [dim(t('nothing here yet'))]) : rowsOf(p, on, cols).slice(0, most)
    if (side) {
      const cols = w - wide - 3, right = look(cols, rows)
      for (let i = 0; i < rows; i++) { const l = left[i] || ''; lines.push(l + ' '.repeat(Math.max(0, wide - width(l))) + dim(' │ ') + (right[i] || '')) }
    } else {
      lines.push(...left)
      if (below) { while (lines.length < rows + 1) lines.push(''); lines.push(dim('─'.repeat(w)), ...look(w - 2, body - rows - 1).map(r => '  ' + r)) }
    }
    if (p.typing) foot.push(roomy(w, t('type a name · ↑↓ choose · Enter opens · Esc shows all again'), '↑↓ Enter Esc'))
    else {
      const tab = more ? ' · ' + t('Tab next space') : ''
      foot.push(roomy(w, t('↑↓ choose · → open · ← up · / find · Space look · D save here · S send') + tab + ' · ' + t('Esc close'), t('↑↓ choose · → open · ← up · / find · D save · S send') + tab + ' · Esc', t('↑↓ choose · → open · ← up · / find') + ' · Esc', '↑↓ → ← / D S Esc'))
    }
  }
  while (lines.length < body + 1) lines.push('')
  lines.length = body + 1
  const asked = p.typing || p.query ? lagoon('/ ') + plain(p.query || '') + (p.typing ? '▏' : '') : ''
  const note = p.problem ? sand(p.problem) : asked || (p.note ? lagoon(p.note) : '')
  const out = high >= 8 ? [lines[0], dim('─'.repeat(w)), ...lines.slice(1), dim('─'.repeat(w)), note, dim(foot[0])] : high >= 5 ? [...lines, note, dim(foot[0])] : lines
  p.from = high >= 8 ? 3 : 2 // the window's row the list begins on, for a click
  return { lines: out.slice(0, high).map(l => fit(l, w)), over: 0, row: Math.max(0, high - 2), column: 0 }
}

/** Takes what was pressed. Letters that came together (a key held down, a look-up typed fast) are taken one by one. What
 * they leave for the shell to do is returned; everything else is done to `p`. */
export function filesKey(p, k) {
  if (k.name !== 'text' || k.pasted || p.typing) return oneKey(p, k)
  for (const [i, ch] of [...k.text].entries()) {
    const to = oneKey(p, { name: 'text', text: ch }), rest = [...k.text].slice(i + 1).join('')
    if (to) return to
    if (p.typing) return rest ? oneKey(p, { name: 'text', text: rest }) : undefined
  }
}
function oneKey(p, k) {
  const list = p.tree ? entries(p) : [], on = chosenFile(p), char = k.name === 'text' && !k.pasted ? k.text.toLowerCase() : ''
  p.note = ''; if (p.tree) p.problem = ''
  const move = n => { p.index = Math.max(0, Math.min(list.length - 1, p.index + n)) }
  const open = () => { if (!on) return; p.typing = false; if (on.dir) enter(p, on.path); else read(p, on) }
  if (p.typing && !p.read) {
    if (k.name === 'text') { p.query += k.text.replace(/\n/g, ' '); p.index = 0; return }
    if (k.name === 'backspace') { if (!p.query) { p.typing = false; p.query = null } else p.query = [...p.query].slice(0, -1).join(''); p.index = 0; return }
    if (k.name === 'kill' || k.name === 'word') { p.query = ''; p.index = 0; return }
  }
  if (char === 'd' && on) return on.dir ? void (p.problem = t('A folder is not saved whole: open it and choose a file.')) : { take: on, as: 'save' }
  if (char === 's' && on) return on.dir ? void (p.problem = t('A folder is not sent: open it and choose a file.')) : { take: on, as: 'send' }
  if (char === 'o' && on) return { open: !on.dir && SHOWN.test(on.name) && on.url ? on.url + '&preview=1' : '' }
  if (p.read) {
    const page = Math.max(1, p.high - 2)
    const step = { up: -1, down: 1, wheelUp: -3, wheelDown: 3, pageUp: -page, pageDown: page, home: -Infinity, end: Infinity, enter: 1 }[k.name] ?? { k: -1, j: 1, ' ': page, b: -page }[char]
    if (step) p.line = Math.max(0, Math.min(p.last || 0, p.line + step))
    else if (['escape', 'left', 'backspace'].includes(k.name) || char === 'h' || char === 'q') p.read = null
    return
  }
  const page = Math.max(1, (p.rows || 10) - 1)
  switch (k.name) {
    case 'up': case 'wheelUp': return move(-1)
    case 'down': case 'wheelDown': return move(1)
    case 'pageUp': return move(-page)
    case 'pageDown': return move(page)
    case 'home': return move(-Infinity)
    case 'end': return move(Infinity)
    case 'right': case 'enter': return open()
    case 'click': {
      const at = p.top + k.row - p.from
      if (k.row < p.from || k.column > p.wide || at >= list.length || at >= p.top + p.rows) return
      if (at === p.index) return open()
      p.index = at
      return
    }
    case 'left': case 'backspace': return p.query !== null ? all() : p.path ? enter(p, parentOf(p.path), p.path) : undefined
    case 'escape': return p.query !== null ? all() : { close: true }
    case 'tab': case 'back': {
      if (p.spaces.length < 2) return
      const next = p.spaces[(p.spaces.indexOf(p.space) + (k.name === 'tab' ? 1 : p.spaces.length - 1)) % p.spaces.length]
      Object.assign(p, newFiles(next, p.spaces), { look: p.look, query: null, typing: false })
      return { load: true }
    }
  }
  if (char === 'k') move(-1)
  else if (char === 'j') move(1)
  else if (char === 'l') open()
  else if (char === 'h') { if (p.query !== null) all(); else if (p.path) enter(p, parentOf(p.path), p.path) }
  else if (char === ' ') p.look = !p.look
  else if (char === '/' && p.tree) { p.typing = true; p.query ??= ''; p.index = 0 }
  else if (char === 'r') return { load: true }
  else if (char === 'q') return { close: true }
  function all() { const was = on; p.typing = false; p.query = null; p.index = Math.max(0, was ? entries(p).findIndex(e => e.path === was.path) : 0) }
}

/** The name a team file gets on this computer: its own, without what no folder here would take. */
export const localName = path => leaf(path).replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ').trim() || 'file'
/** Writes the bytes under that name, or the next free one: nothing that is there is written over. */
export async function saveInto(dir, path, bytes) {
  const { writeFileSync } = await import('node:fs'), { join, parse } = await import('node:path')
  const { name, ext } = parse(localName(path))
  for (let n = 1; ; n++) {
    const to = join(dir, n === 1 ? name + ext : `${name} (${n})${ext}`)
    try { writeFileSync(to, bytes, { flag: 'wx' }); return to } catch (e) { if (e.code !== 'EEXIST' || n > 999) throw e }
  }
}

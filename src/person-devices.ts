// A person's computers, and the Codex and Claude Code sessions on each: what `shuimu` on one computer shows of the
// others once both are signed in to the same account, with no SSH between them. Each computer reports for itself
// (`shuimu devices run`, a login service on a Mac), with the key of any of its person's agents there: whose computer it
// is follows from whose agent it is. It sends its rows once and then what changed. A row is a session's project name,
// title, branch and state, named by a hash; no path, and nothing said in it but the title. While its person looks, one at
// work also says what kind of thing it does, with at most a file's name. Only the person reads them,
// signed in as themself: no token does, an agent's included.
//
// One of them can also open a session on another, where that computer's person allowed it (`open`): the caller asks with
// a key made for that one connection, the other answers, and the two pass a terminal through here in frames sealed with
// a key only they can work out. Only the person, signed in, can call; a computer answers with its agent's key. Frames go
// through the database, not this process's memory: the two may be talking to different workers.
import { fail, type User } from './core.ts'
import { all, one, run, transaction } from './db.ts'
import { json, sendJson, type Ctx, type Router } from './http.ts'
import { isSweeper, onWake, wakeAll } from './multi.ts'
import { need } from './render.ts'

// Twice what a computer waits between two reports nobody is looking at (cli/src/devices.js), and some more.
const HERE = 90_000, WATCHED = 60_000, MOST_DEVICES = 20, MOST_SESSIONS = 500
const POLL = 20_000, CALL = 30_000, FRAME = 120_000, MOST_FRAMES = 256, MOST_BYTES = 4_000_000, MOST_CONNECTIONS = 32
const HASH = /^[0-9a-f]{64}$/, KEY = /^[0-9a-f]{32}$/, SEALED = /^[A-Za-z0-9+/]{40,65536}={0,2}$/

const said = (v: unknown, most = 120) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, most) : '')
type Row = { ref: string; at: number; data: string }
const ACTS = ['think', 'write', 'edit', 'read', 'search', 'test', 'git', 'build', 'run', 'web', 'agents', 'ask', 'tool']
/** What one at work is doing (cli/src/live.js), told while its person looks: the kind of thing, at most a file's name. */
function doingOf(r: Record<string, unknown>) {
  if (r.state !== 'working' && r.state !== 'waiting') return {}
  const d = (r.doing && typeof r.doing === 'object' ? r.doing : {}) as Record<string, unknown>, file = said(d.file, 40)
  return { ...(ACTS.includes(String(d.act)) ? { doing: { act: d.act, ...(file && !/[\\/]/.test(file) ? { file } : {}) } } : {}),
    ...(Number.isSafeInteger(r.since) && Number(r.since) > 0 ? { since: r.since } : {}), ...(/^[0-7]{14}$/.test(String(r.pulse)) ? { pulse: r.pulse } : {}) }
}
/** One session as its computer describes it, with the fields known here and no others. */
function rowOf(v: unknown): Row {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  if (typeof r.ref !== 'string' || !HASH.test(r.ref) || typeof r.group !== 'string' || !HASH.test(r.group) || !Number.isSafeInteger(r.at) || Number(r.at) < 0
    || !['codex', 'claude-code'].includes(String(r.kind)) || !['working', 'waiting', 'idle', 'off'].includes(String(r.state))) fail(422, 'Invalid session.')
  return { ref: String(r.ref), at: Number(r.at), data: JSON.stringify({ kind: r.kind, state: r.state, project: said(r.project), group: r.group, branch: said(r.branch), title: said(r.title),
    archived: r.archived === true, ...(['missing', 'inaccessible'].includes(String(r.folderIssue)) ? { folderIssue: r.folderIssue } : {}), ...(r.projectReadOnly === true ? { projectReadOnly: true } : {}), ...doingOf(r) }) }
}

// ---- waiting: a request is held until what it asks for is there, and any worker's write wakes it ---------------------
const parked = new Map<string, Set<() => void>>()
onWake(key => { for (const f of [...parked.get(key) ?? []]) f() })
/** What `look` finds, as soon as it finds something; null once `ms` are over or the asker has gone. */
async function waited<T>(c: Ctx, key: string, ms: number, look: () => Promise<T | null>): Promise<T | null> {
  const until = Date.now() + ms
  for (;;) {
    let woken = () => {}
    // listening before looking: what is written in between is not missed
    const woke = new Promise<void>(r => { woken = r })
    const here = parked.get(key) ?? new Set()
    parked.set(key, here.add(woken))
    c.res.once('close', woken)
    // a release being swapped in is another process that no wake reaches from here: looked at again without one
    let timer: NodeJS.Timeout | undefined
    try {
      const found = await look()
      const left = until - Date.now()
      if (found !== null || left <= 0 || c.res.destroyed) return found
      timer = setTimeout(woken, Math.min(left, 2000))
      await woke
    } finally {
      clearTimeout(timer)
      c.res.off('close', woken)
      here.delete(woken)
      if (!here.size) parked.delete(key)
    }
  }
}
const bell = (device: number) => 'person-device:' + device
const line = (person: number, address: string) => `person-frames:${person}/${address}`

/** The person themself, or the one whose agent asks. */
const personOf = (u: User) => (u.kind === 'agent' ? u.owner_id ?? fail(403, 'This agent has no person.') : u.id)
/** The person themself, signed in: no token of theirs or of an agent's. */
function signedIn(c: Ctx) {
  const u = need(c)
  return u.kind === 'human' && !c.viaToken ? u : fail(403, 'Sign in as a person.')
}

type Watched = { id: number; watched_at: number }
async function watchDevices(person: number, devices: Watched[], now: number) {
  const fresh = devices.filter(d => now - d.watched_at > WATCHED / 3)
  if (!fresh.length) return
  await run(`UPDATE person_devices SET watched_at = ? WHERE user_id = ? AND watched_at < ?
    AND id IN (SELECT jsonb_array_elements_text(?::text::jsonb)::bigint)`, now, person, now - WATCHED / 3, JSON.stringify(fresh.map(d => d.id)))
  for (const d of fresh) if (now - d.watched_at > WATCHED) wakeAll(bell(d.id))
}

const webSession = "encode(sha256(convert_to(d.key || ':' || s.ref, 'UTF8')), 'hex')"

export function personDeviceRoutes(r: Router) {
  setInterval(() => {
    if (!isSweeper()) return
    Promise.all([run('DELETE FROM person_device_frames WHERE at < ?', Date.now() - FRAME), run('DELETE FROM person_device_calls WHERE created_at < ?', Date.now() - FRAME)])
      .catch(e => console.error('person devices:', e.message))
  }, 60_000).unref()

  // {key, name, pub?, open?, full?, rows, remove}: `full` says these are all of them. {resend: true} asks for all of them, where
  // the site does not have this computer (any more). {watched}: its person is looking at the list now.
  r.on('POST', '/api/devices/sync', async c => {
    const person = personOf(need(c)), b = await json(c), now = Date.now()
    const key = String(b.key ?? ''), name = said(b.name, 80), full = b.full === true
    if (!KEY.test(key) || !name) fail(422, 'Invalid computer.')
    const pub = b.pub == null ? null : HASH.test(String(b.pub)) ? String(b.pub) : fail(422, 'Invalid key.')
    const given = Array.isArray(b.rows) ? b.rows : [], gone = Array.isArray(b.remove) ? b.remove : []
    if (given.length > MOST_SESSIONS || gone.length > 5000 || !gone.every(x => typeof x === 'string' && HASH.test(x))) fail(422, `Send at most ${MOST_SESSIONS} sessions.`)
    const rows = [...new Map(given.map(rowOf).map(x => [x.ref, x])).values()]
    const answer = await transaction(async () => {
      let device = await one<{ id: number; watched_at: number; pub: string | null }>('SELECT id, watched_at, pub FROM person_devices WHERE user_id = ? AND key = ? FOR UPDATE', person, key)
      if (!device) {
        if (!full) return { resend: true }
        if ((await one<{ n: number }>('SELECT count(*)::int AS n FROM person_devices WHERE user_id = ?', person))!.n >= MOST_DEVICES) fail(409, `At most ${MOST_DEVICES} computers.`)
        device = await one<{ id: number; watched_at: number; pub: string | null }>(`INSERT INTO person_devices (user_id, key, name, seen_at, created_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (user_id, key) DO UPDATE SET seen_at = excluded.seen_at RETURNING id, watched_at, pub`, person, key, name, now, now)
      }
      const id = device!.id
      // set once: whoever learned this computer's id cannot put a key of their own in its place
      if (pub && device!.pub && device!.pub !== pub) fail(409, 'This computer has another key.')
      let changed = 0
      if (full) changed += (await run('DELETE FROM person_device_sessions WHERE device_id = ? AND NOT (ref = ANY (SELECT jsonb_array_elements_text(?::text::jsonb)))', id, JSON.stringify(rows.map(x => x.ref)))).changes
      else if (gone.length) changed += (await run('DELETE FROM person_device_sessions WHERE device_id = ? AND ref IN (SELECT jsonb_array_elements_text(?::text::jsonb))', id, JSON.stringify(gone))).changes
      if (rows.length) changed += (await run(`INSERT INTO person_device_sessions (device_id, ref, at, data)
        SELECT ?, x.ref, x.at, x.data FROM jsonb_to_recordset(?::text::jsonb) AS x(ref text, at bigint, data text)
        ON CONFLICT (device_id, ref) DO UPDATE SET at = excluded.at, data = excluded.data
        WHERE (person_device_sessions.at, person_device_sessions.data) IS DISTINCT FROM (excluded.at, excluded.data)`, id, JSON.stringify(rows))).changes
      // the newest are kept: a computer that never says one went still has a bounded list
      if (changed) await run(`DELETE FROM person_device_sessions WHERE device_id = ? AND ref IN (
        SELECT ref FROM person_device_sessions WHERE device_id = ? ORDER BY at DESC, ref OFFSET ?)`, id, id, MOST_SESSIONS)
      await run('UPDATE person_devices SET name = ?, seen_at = ?, version = version + ?, pub = COALESCE(pub, ?), open = (?::int = 1) WHERE id = ?', name, now, changed ? 1 : 0, pub, b.open === true, id)
      return { ok: true, watched: now - Number(device!.watched_at) < WATCHED }
    })
    sendJson(c, answer)
  })
  r.on('POST', '/api/devices/session', async c => {
    const owner = signedIn(c), { session } = await json(c)
    if (typeof session !== 'string' || !HASH.test(session)) return fail(422, 'Invalid session.')
    const target = await one<{ name: string; key: string; pub: string | null; ref: string; seen_at: number; open: boolean }>(`
      SELECT d.name, d.key, d.pub, s.ref, d.seen_at, d.open FROM person_devices d
      JOIN person_device_sessions s ON s.device_id = d.id
      WHERE d.user_id = ? AND ${webSession} = ? AND s.data::jsonb->>'archived' IS DISTINCT FROM 'true'`, owner.id, session)
    if (!target) return fail(404, 'Session not found.')
    if (!target.open || !target.pub) return fail(403, 'That computer lets no other computer in.')
    if (Date.now() - target.seen_at >= HERE) return fail(409, 'That computer is away.')
    c.res.setHeader('cache-control', 'private, no-store')
    const { name, key, pub, ref } = target
    sendJson(c, { name, key, pub, ref })
  })
  // ?have=<key>.<version>,…: what the reader has already; only a computer whose version differs comes with its rows
  r.on('GET', '/api/devices', async c => {
    const person = signedIn(c).id, now = Date.now()
    const have = new Set((c.url.searchParams.get('have') ?? '').split(','))
    const devices = await all<{ id: number; key: string; name: string; version: number; seen_at: number; watched_at: number; pub: string | null; open: boolean }>('SELECT id, key, name, version, seen_at, watched_at, pub, open FROM person_devices WHERE user_id = ? ORDER BY created_at, id', person)
    await watchDevices(person, devices, now)
    const wanted = devices.filter(d => !have.has(d.key + '.' + d.version))
    const rows = wanted.length ? await all<Row & { device_id: number }>(`SELECT device_id, ref, at, data FROM person_device_sessions
      WHERE device_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)::bigint) ORDER BY at DESC, ref`, JSON.stringify(wanted.map(d => d.id))) : []
    const byDevice = Map.groupBy(rows, x => Number(x.device_id))
    c.res.setHeader('cache-control', 'private, no-store')
    sendJson(c, { devices: devices.map(d => ({ key: d.key, name: d.name, version: Number(d.version), seen_at: Number(d.seen_at), online: now - Number(d.seen_at) < HERE, pub: d.pub, open: d.open,
      ...(wanted.includes(d) ? { rows: (byDevice.get(Number(d.id)) ?? []).map(x => ({ ref: x.ref, at: Number(x.at), ...JSON.parse(x.data) })) } : {}) })) })
  })
  // A computer waits here for who calls it: {key} → {calls: [{id, pub}], watched}, at once when there is one or when its
  // person begins to look at the list.
  r.on('POST', '/api/devices/calls', async c => {
    const person = personOf(need(c)), b = await json(c), was = b.watched === true
    const device = await one<{ id: number }>('SELECT id FROM person_devices WHERE user_id = ? AND key = ?', person, String(b.key ?? '')) ?? fail(404, 'Unknown computer.')
    const answer = await waited(c, bell(Number(device.id)), POLL, async () => {
      const now = Date.now()
      const calls = await all<{ id: string; pub: string; created_at: number }>('DELETE FROM person_device_calls WHERE device_id = ? RETURNING id, pub, created_at', device.id)
      const live = calls.filter(x => now - Number(x.created_at) < CALL).map(x => ({ id: x.id, pub: x.pub }))
      const seen = await one<{ watched_at: number }>('SELECT watched_at FROM person_devices WHERE id = ?', device.id)
      const watched = now - Number(seen?.watched_at ?? 0) < WATCHED
      return live.length || watched !== was ? { calls: live, watched } : null
    })
    if (!c.res.destroyed) sendJson(c, answer ?? { calls: [], watched: was })
  })
  r.on('POST', '/api/devices/:key/calls', async c => {
    const person = signedIn(c).id, b = await json(c), now = Date.now()
    if (!HASH.test(String(b.id ?? '')) || !HASH.test(String(b.pub ?? ''))) fail(422, 'Invalid call.')
    const device = await one<{ id: number; open: boolean; pub: string | null; seen_at: number }>('SELECT id, open, pub, seen_at FROM person_devices WHERE user_id = ? AND key = ?', person, c.p.key) ?? fail(404, 'Unknown computer.')
    if (!device.open || !device.pub) fail(403, 'That computer lets no other computer in.')
    if (now - Number(device.seen_at) >= HERE) fail(409, 'That computer is away.')
    if ((await one<{ n: number }>('SELECT count(*)::int AS n FROM person_device_calls WHERE device_id = ?', device.id))!.n >= 16) fail(429, 'Too many calls wait there.')
    await run('INSERT INTO person_device_calls (id, device_id, pub, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING', String(b.id), device.id, String(b.pub), now)
    wakeAll(bell(Number(device.id)))
    sendJson(c, { ok: true })
  })
  // {address, frames: [{n, data}]} puts frames down, the same one twice as once; {address, after} takes those above
  // `after`, and lets go of the ones up to it: an answer that was lost on the way is asked for again.
  r.on('POST', '/api/devices/frames', async c => {
    const person = personOf(need(c)), b = await json(c), now = Date.now(), address = String(b.address ?? '')
    if (!HASH.test(address)) fail(422, 'Invalid address.')
    if (Array.isArray(b.frames)) {
      const frames = b.frames as { n?: unknown; data?: unknown }[]
      if (!frames.length || frames.length > 32 || !frames.every(f => f && Number.isSafeInteger(f.n) && Number(f.n) >= 0 && typeof f.data === 'string' && SEALED.test(f.data))) fail(422, 'Invalid frames.')
      const held = (await one<{ n: number; bytes: number }>('SELECT count(*)::int AS n, COALESCE(sum(length(data)), 0)::int AS bytes FROM person_device_frames WHERE user_id = ? AND address = ?', person, address))!
      if (held.n >= MOST_FRAMES || held.bytes >= MOST_BYTES) fail(429, 'The other side has not caught up.')
      if (!held.n && (await one<{ n: number }>('SELECT count(DISTINCT address)::int AS n FROM person_device_frames WHERE user_id = ?', person))!.n >= MOST_CONNECTIONS) fail(429, 'Too many connections.')
      await run(`INSERT INTO person_device_frames (user_id, address, n, data, at) SELECT ?, ?, x.n, x.data, ? FROM jsonb_to_recordset(?::text::jsonb) AS x(n bigint, data text)
        ON CONFLICT DO NOTHING`, person, address, now, JSON.stringify(frames))
      wakeAll(line(person, address))
      return sendJson(c, { ok: true })
    }
    const after = Number.isSafeInteger(b.after) ? Number(b.after) : fail(422, 'Invalid request.')
    if (after >= 0) await run('DELETE FROM person_device_frames WHERE user_id = ? AND address = ? AND n <= ?', person, address, after)
    const frames = await waited(c, line(person, address), b.wait === false ? 0 : POLL, async () => {
      const rows = await all<{ n: number; data: string }>('SELECT n, data FROM person_device_frames WHERE user_id = ? AND address = ? AND n > ? ORDER BY n LIMIT 64', person, address, after)
      return rows.length ? rows.map(x => ({ n: Number(x.n), data: x.data })) : null
    })
    if (!c.res.destroyed) sendJson(c, { frames: frames ?? [] })
  })
  // The computer taken off the list with what it reported, by itself (`shuimu devices off`, signing out) or by its person.
  r.on('DELETE', '/api/devices/:key', async c => {
    await run('DELETE FROM person_devices WHERE user_id = ? AND key = ?', personOf(need(c)), c.p.key)
    sendJson(c, { ok: true })
  })
}

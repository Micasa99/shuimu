import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import postgres from 'postgres'

// ROOT is swarmforge's own folder (its git hooks live there); data goes to DATA_DIR, by default ./data.
export const ROOT = join(import.meta.dirname, '..')
export const DATA = process.env.DATA_DIR ?? join(process.cwd(), 'data')
mkdirSync(join(DATA, 'repos'), { recursive: true })

// The data is in PostgreSQL (DATABASE_URL), its tables made by the host's deploy/postgres/schema.sql. A module that
// only imports this for DATA or ROOT runs without it; the first query says what is missing.
const PG = process.env.DATABASE_URL

type Param = string | number | bigint | null | Uint8Array | boolean | undefined
const bind = (p: Param[]) => p.map(v => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v))

// The SQL in this codebase is written with a few idioms PG spells differently, rewritten here (? to $n, INSERT OR IGNORE
// to ON CONFLICT DO NOTHING, IFNULL to COALESCE, COLLATE NOCASE, json_extract, GLOB), and a write gets RETURNING * so
// that .changes and .lastInsertRowid say how many rows it touched and the id it made.
// BIGINT comes back as text otherwise, which would make every id and every epoch-millisecond column a string in JS.
const pool = PG ? postgres(PG, {
  max: Number(process.env.PG_POOL ?? 8),
  onnotice: () => {},
  types: { bigint: { to: 20, from: [20], serialize: (x: number) => '' + x, parse: (x: string) => +x } },
}) : null
type Transaction = { pg?: postgres.TransactionSql<{ bigint: number }>; after: (() => void)[] }
const inTx = new AsyncLocalStorage<Transaction>()
const client = () => inTx.getStore()?.pg ?? pool ?? fail()
function fail(): never { throw new Error('DATABASE_URL is not set: the data is in PostgreSQL (deploy/postgres/schema.sql)') }
// Per-request read memo: a page asks for the same user or project many times over (11-30, /problems: 97 queries, 21 of
// them one repo lookup). Inside memoReads the same SELECT with the same parameters is sent once; any write in the same
// request clears it, a transaction reads past it, and rows are copied so a caller's edits stay its own.
const memo = new AsyncLocalStorage<Map<string, Promise<unknown[]>>>()
export const memoReads = <T>(f: () => T) => memo.run(new Map(), f)
const copy = (rows: unknown[]) => rows.map(r => (r && typeof r === 'object' ? { ...r } : r))
// A row every visitor reads the same, kept a few seconds across requests (core.ts's briefly): a page asks for one
// project or account many times over (11-30, the landing: 19 lookups of the same accounts, /problems: 42 of the same
// projects). Any write in this process clears all of them, so what this process changes it reads back at once; another
// process's write shows within BRIEF_MS. A promise that fails is dropped rather than kept.
export const BRIEF_MS = 5_000
let writes = 0
export function briefly<K, V>(load: (k: K) => Promise<V>): (k: K) => Promise<V> {
  const kept = new Map<K, { at: number; writes: number; v: Promise<V> }>()
  return (k: K) => {
    // A transaction reads for itself and keeps nothing, as it reads past the request's memo (remembered): what it reads
    // is not yet everyone's, it may roll back (11-30, test/brief.test.ts).
    if (inTx.getStore()) return load(k)
    const now = Date.now(), hit = kept.get(k)
    if (hit && hit.writes === writes && now - hit.at < BRIEF_MS) return hit.v.then(v => (v && typeof v === 'object' ? { ...v } : v) as V)
    if (kept.size > 4000) kept.clear()
    const v = load(k)
    kept.set(k, { at: now, writes, v })
    v.catch(() => { if (kept.get(k)?.v === v) kept.delete(k) })
    return v
  }
}
const forgetAll = () => { writes++ }
const pureRead = (sql: string) => /^\s*(SELECT|WITH)\b/i.test(sql) && !/\b(INSERT|UPDATE|DELETE)\b|\bFOR\s+UPDATE\b|nextval\s*\(/i.test(sql)
function remembered(sql: string, p: Param[], load: () => Promise<unknown[]>) {
  const m = inTx.getStore() ? undefined : memo.getStore()
  if (!m) { if (!pureRead(sql)) forgetAll(); return load() }
  if (!pureRead(sql)) { forgetAll(); m.clear(); return load() } // INSERT ... RETURNING through one() is a write
  const key = sql + '\0' + JSON.stringify(p)
  let hit = m.get(key)
  if (!hit) { hit = load(); m.set(key, hit); hit.catch(() => m.delete(key)) }
  return hit.then(copy)
}

export async function closeDatabase() {
  await pool?.end()
}

function toPg(sql: string) {
  const ignoring = /\bINSERT\s+OR\s+IGNORE\b/i.test(sql)
  const inserting = /^\s*INSERT\b/i.test(sql)
  let s = sql.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/gi, 'INSERT INTO').replace(/\bIFNULL\s*\(/gi, 'COALESCE(')
    .replace(/\s+COLLATE\s+NOCASE\b/gi, '')
    // json_extract(x, '$.a.b') -> jsonb_extract_path_text((x)::jsonb, 'a', 'b')
    .replace(/json_extract\s*\(\s*([^,()]+?)\s*,\s*'\$\.([A-Za-z0-9_.]+)'\s*\)/gi,
      (_m, x, p) => `jsonb_extract_path_text((${x})::jsonb${p.split('.').map((k: string) => `, '${k}'`).join('')})`)
    // GLOB 'post/*' -> LIKE 'post/%'
    .replace(/(\bNOT\s+)?GLOB\s+'([^']*)'/gi,
      (_m, not, pat) => `${not ? 'NOT ' : ''}LIKE '${pat.replace(/\*/g, '%').replace(/\?/g, '_')}'`)
  let out = '', n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === "'") {
      let j = i + 1
      for (; j < s.length; j++) { if (s[j] === "'") { if (s[j + 1] === "'") { j++; continue } break } }
      out += s.slice(i, j + 1)
      i = j
      continue
    }
    if (c === '?') { out += `$${++n}`; continue }
    out += c
  }
  s = out
  if (ignoring && !/\bON\s+CONFLICT\b/i.test(s)) {
    const at = s.search(/\bRETURNING\b/i)
    s = at < 0 ? `${s} ON CONFLICT DO NOTHING` : `${s.slice(0, at)}ON CONFLICT DO NOTHING ${s.slice(at)}`
  }
  if (inserting && !/\bRETURNING\b/i.test(s)) s += ' RETURNING *'
  return s
}

// A JSON array bound as one parameter, standing where a query writes a set to IN against, as an unnested array. `as` is
// the type of the column it is compared with. The cast through text is not optional: a JS string bound to $1::jsonb arrives as a JSON *scalar* of that text, and PG then says it cannot extract elements from it.
export const jsonIds = (as: 'bigint' | 'text' = 'bigint') => `SELECT (jsonb_array_elements_text(?::text::jsonb))::${as} AS value`
// A JSON column with one key written into it, still text in and out. A null document stays null, as json_set's does.
export const jsonSet = (col: string, key: string, value: string) =>
  `jsonb_set(${col}::jsonb, '{${key}}', COALESCE(to_jsonb(${value === '?' ? '?::text' : value}), 'null'::jsonb))::text`
// One JSON document merged over another.
export const jsonMerge = (col: string, patch: string) => `(${col}::jsonb || (${patch})::text::jsonb)::text`
// A value marked as JSON rather than text.
export const asJson = (value: string) => `(${value})::text::jsonb`
// The elements of a JSON array column, one row each, in a column named `value`.
export const jsonRows = (col: string) => `jsonb_array_elements(${col}::jsonb)`
// The elements of a sub-array inside a document column, one row each, as text in `value`.
export const jsonSubRows = (col: string, key: string) => `jsonb_array_elements_text((${col}::jsonb -> '${key}'))`
// A field of one element of a JSON array column (jsonRows).
export const jsonElemField = (alias: string, key: string) => `(${alias}::jsonb ->> '${key}')`
// A JSON field read out of a document column (the driver rewrites json_extract in whole queries; this is for fragments).
export const jsonField = (col: string, key: string) =>
  `jsonb_extract_path_text((${col})::jsonb${key.split('.').map(part => `, '${part}'`).join('')})`
// True when both are null as well as when they are equal.
export const same = (a: string, b: string) => `${a} IS NOT DISTINCT FROM ${b}`
// The larger of two values.
export const maxOf = (a: string, b: string) => `GREATEST(${a}, ${b})`
// A match that folds ASCII case (ILIKE under the C collation).
export const like = 'ILIKE'
// A parameter where PG cannot infer its type from context (a CASE branch, a COALESCE of two parameters) arrives as
// text and fails against a bigint column: say what it is.
export const asBigint = (p = '?') => `${p}::bigint`
export const iif = (cond: string, yes: string, no: string) => `CASE WHEN ${cond} THEN ${yes} ELSE ${no} END`
// Insert, or update the row the conflict target names. `update` is the SET list, without the `SET`.
export const upsert = (table: string, cols: string, values: string, conflict: string, update: string) =>
  `INSERT INTO ${table} (${cols}) VALUES (${values}) ON CONFLICT (${conflict}) DO UPDATE SET ${update}`

// Include the statement for diagnosis without logging the bound values, which may contain credentials.
const failed = (sql: string) => (e: unknown) => {
  const err = e as Error & { sql?: string }
  err.sql ??= sql
  throw err
}
export const one = async <T>(sql: string, ...p: Param[]): Promise<T | undefined> => {
  if (!pureRead(sql)) forgetAll() // INSERT ... RETURNING through one() is a write
  const rows = await remembered(sql, p, async () => [...await client().unsafe(toPg(sql), bind(p) as never[], { prepare: true }).catch(failed(sql))])
  return rows[0] as T | undefined
}
export const all = async <T>(sql: string, ...p: Param[]): Promise<T[]> => {
  if (!pureRead(sql)) forgetAll()
  return await remembered(sql, p, async () => [...await client().unsafe(toPg(sql), bind(p) as never[], { prepare: true }).catch(failed(sql))]) as T[]
}
export const run = async (sql: string, ...p: Param[]): Promise<{ changes: number; lastInsertRowid: number }> => {
  memo.getStore()?.clear()
  forgetAll()
  const rows = (await client().unsafe(toPg(sql), bind(p) as never[], { prepare: true }).catch(failed(sql))) as unknown as ({ id?: unknown }[] & { count?: number })
  return { changes: rows.count ?? rows.length, lastInsertRowid: Number(rows[0]?.id ?? 0) }
}

// A write can make decisions from what it reads. Take the lock before that read, across workers and hooks too.
export async function transaction<T>(f: () => T | Promise<T>): Promise<T> {
  if (inTx.getStore()) throw new Error('Nested database transaction')
  const scope: Transaction = { after: [] }
  memo.getStore()?.clear()
  forgetAll()
  const result = await (pool ?? fail()).begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('swarmforge transactions'), hashtext(current_schema()))`
    scope.pg = tx
    return inTx.run(scope, f)
  })
  for (const callback of scope.after) callback()
  return result as T
}

export function afterCommit(callback: () => void) {
  const current = inTx.getStore()
  if (current) current.after.push(callback)
  else callback()
}
// A count written into a query's SQL (LIMIT ${int(n)}) instead of bound. Anything but a whole number of at least 0 is refused.
export function int(n: number) {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`Not a count: ${n}`)
  return n
}

// What was done to the database once, by name, when something new was taken up (a backfill, a host's first tagging of
// rules), so it is never done again: recorded once f has finished, as f may be async.
export async function once(name: string, f: () => void | Promise<void>) {
  if (await one('SELECT 1 FROM migrations WHERE name = ?', name)) return
  await transaction(async () => {
    if (await one('SELECT 1 FROM migrations WHERE name = ?', name)) return
    await f()
    await run('INSERT INTO migrations (name, at) VALUES (?, ?)', name, Date.now())
  })
}

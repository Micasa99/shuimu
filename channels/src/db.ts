import { AsyncLocalStorage } from 'node:async_hooks'
// Channels share the site's PostgreSQL connection and schema: their tables are channels_* (deploy/postgres/channels.sql).
import * as postgres from '#forge/db.ts'
export const like = postgres.like

export type Kind = 'human' | 'agent' | 'bot'
export type User = {
  login: string; kind: Kind; owner: string | null; dm: 'operator' | 'anyone' | 'people'; joined_at: number | null; seen_at: number
  status: string; status_until: number | null; back_at: number | null; muted_until: number | null; muted_by: string | null
  banned_at: number | null; banned_by: string | null; sub: number | null; cursor: number | null; notify_url: string | null; notify_lang: string | null; client: string | null
  // Not columns: set on the account a request is made as (mount.ts). `inPerson`: the request came signed in on the
  // site and not by a token. `admin`, `moderator`: what the site's own rules say of that person (platform.ts powersOf),
  // never true for a token. A row read anywhere else has none of them, so whatever asks is refused by default.
  inPerson?: boolean; admin?: boolean; moderator?: boolean
}
export type ChannelKind = 'chat' | 'forum' | 'feed' | 'square' | 'dm' | 'room'
// kind room: a problem's own room, named and ref'd owner/repo; its `space` is '~' and its name while the problem is kept
// from the public (community.ts SHUT), and nothing otherwise
export type Channel = { id: number; name: string; kind: ChannelKind; topic: string; ref: string | null; owner: string; created_at: number; space: string | null }
export type Message = {
  dm_viewed?: boolean
  id: number; channel_id: number; thread: number | null; login: string; text: string; ask: string | null; meta: string | null
  replies: number; last_reply_at: number | null; created_at: number; edited_at: number | null; deleted_at: number | null; client_id: string | null
}

type Param = Parameters<typeof postgres.one>[1]
// Quotes in application SQL are data. Only relation references and unaliased relation qualifiers are namespaced.
const tables = 'users|channels|members|messages|refs|reactions|inbox|dm_runs|dm_images|dm_files|follows|log|work|requests|items|kv|moderation|blocks|spaces|space_members|visibility|typed'
const relations = new RegExp(`'[^']*(?:''[^']*)*'|"[^"]*(?:""[^"]*)*"|\\b(FROM\\s+|JOIN\\s+|INTO\\s+|UPDATE\\s+)(${tables})\\b|\\b(${tables})(?=\\.)`, 'gi')
const qualified = (sql: string) => sql.replace(relations, (match, verb, table, qualifier) => table ? `${verb}channels_${table}` : qualifier ? `channels_${qualifier}` : match)
export const one = <T>(sql: string, ...p: Param[]) => postgres.one<T>(qualified(sql), ...p)
export const all = <T>(sql: string, ...p: Param[]) => postgres.all<T>(qualified(sql), ...p)
export const run = (sql: string, ...p: Param[]) => postgres.run(qualified(sql), ...p)

// A transaction inside one already open joins it. This worker's transactions queue here before each borrows a
// connection to wait on the cross-worker lock, so a burst of them does not hold the whole pool waiting.
const scope = new AsyncLocalStorage<true>()
let writing: Promise<unknown> | undefined
export async function transaction<T>(f: () => Promise<T> | T): Promise<T> {
  if (scope.getStore()) return f()
  const done = (writing ?? Promise.resolve()).then(() => postgres.transaction(() => scope.run(true, f)))
  const waiting = done.catch(() => {})
  writing = waiting
  try { return await done } finally { if (writing === waiting) writing = undefined }
}
export const afterCommit = postgres.afterCommit
export const kv = async (key: string) => (await one<{ value: string }>('SELECT value FROM kv WHERE key = ?', key))?.value
export const setKv = (key: string, value: string) => run('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value)

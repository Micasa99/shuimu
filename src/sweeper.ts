// What must happen once for the whole site (mail, credits, boards, the channels' bot) runs in one process. Within a
// release the oldest worker leads (src/multi.ts). Across releases it is this: during a blue-green swap (scripts/stack.sh)
// the old and new release run side by side for up to a minute, and each has a leader. The leader also holds a session
// advisory lock on a connection of its own: only the holder sweeps, the other release waits for it, and the lock goes
// with the connection, so a release that stops or dies lets the next one take it on its next tick. A process with no
// database configured (a test of something else) sweeps on its own say.
import postgres from 'postgres'

const URL = process.env.DATABASE_URL
// one key for the site's sweep, per schema: a test schema or another site on the same database never blocks this one
const KEY = 'shuimu sweeper'
let conn: postgres.Sql | undefined
let held = false
let asking: Promise<boolean> | undefined
let stopped = false

// Whether this process may run the sweep now: true at once without a database. A failed ask is a no (logged once per
// change), so a database that is away pauses the sweep rather than letting two releases run it.
export function holdsSweep(): Promise<boolean> {
  if (stopped) return Promise.resolve(false)
  if (!URL) return Promise.resolve(true)
  if (held && conn) return Promise.resolve(true)
  return (asking ??= ask().finally(() => { asking = undefined }))
}
async function ask() {
  try {
    // one connection, never recycled: the lock lives exactly as long as it does
    conn ??= postgres(URL!, { max: 1, max_lifetime: 0, idle_timeout: 0, connect_timeout: 5, onnotice: () => {}, onclose: () => { if (held) console.log('sweeper: lock connection closed; asking again next tick'); held = false; conn = undefined } })
    const [r] = await conn<{ ok: boolean }[]>`SELECT pg_try_advisory_lock(hashtext(${KEY}), hashtext(current_schema())) AS ok`
    if (r?.ok && !held) console.log(`sweeper: this release (pid ${process.pid}) holds the sweep`)
    held = !!r?.ok && !stopped
  } catch (e) {
    if (held || conn) console.error(`sweeper: ${(e as Error).message}`)
    held = false
    const c = conn; conn = undefined
    void c?.end({ timeout: 1 }).catch(() => {})
  }
  return held
}
// The site stopping: the lock goes now, so the next release need not wait for this process to exit.
export async function releaseSweep() {
  stopped = true
  if (held) console.log('sweeper: releasing the sweep')
  const c = conn
  conn = undefined
  held = false
  await c?.end({ timeout: 2 }).catch(() => {})
}

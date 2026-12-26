// Charge the original bytes of each distinct file in the published history. Packing, moves,
// access rules and objects left behind by a failed ref update must not change that total.
import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fail } from './core.ts'
import { DATA } from './db.ts'
import { git } from './git.ts'

// 20 GB a team unless TEAM_DRIVE_QUOTA_BYTES says otherwise: room enough to work, short of filling the site's disk
export const DRIVE_QUOTA = 20_000_000_000
function quota() {
  const bytes = Number(process.env.TEAM_DRIVE_QUOTA_BYTES)
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : DRIVE_QUOTA
}

type Usage = { tip: string | null; blobs: Set<string>; usedBytes: number }
const cache = new Map<string, Usage>()

async function usage(dir: string, tip: string | null): Promise<Usage> {
  const cached = cache.get(dir)
  if (cached?.tip === tip) return cached
  const blobs = new Set<string>()
  let usedBytes = 0
  if (tip) {
    // Walk file changes once on a cold cache. Only the new blob in each add/modify counts.
    const log = await git(dir, ['log', '--root', '--format=', '--raw', '--no-abbrev', '--no-renames',
      '--diff-filter=AM', '-z', tip, '--', '.', ':(exclude).team-access.json'])
    const records = log.split('\0')
    for (let i = 0; i < records.length - 1; i += 2) {
      const id = records[i].split(' ')[3]
      if (!/^[a-f0-9]{40}$/.test(id)) throw Error('Invalid drive history')
      blobs.add(id)
    }
    if (blobs.size) {
      const sizes = await git(dir, ['cat-file', '--batch-check=%(objectsize)'], { input: [...blobs].join('\n') + '\n' })
      for (const size of sizes.trim().split('\n')) usedBytes += Number(size)
      if (!Number.isSafeInteger(usedBytes)) throw Error('Invalid drive object size')
    }
  }
  const result = { tip, usedBytes, blobs }
  if (cache.size >= 32) cache.delete(cache.keys().next().value!)
  cache.set(dir, result)
  return result
}

export async function driveStorage(dir: string, tip: string | null) {
  const { usedBytes } = await usage(dir, tip), limitBytes = quota()
  return { usedBytes, limitBytes, level: usedBytes >= limitBytes ? 'full' : usedBytes >= limitBytes * 0.8 ? 'near' : 'normal' }
}

export async function checkDriveUploads(dir: string, parent: string | null, files: Buffer[]) {
  // A knowledge save can create several files in one Git transaction.
  const uploads = new Map(files.map(content => {
    const id = createHash('sha1').update('blob ' + content.length + '\0').update(content).digest('hex')
    return [id, { id, size: content.length }]
  }))
  const { blobs, usedBytes } = await usage(dir, parent)
  const added = [...uploads.values()].reduce((sum, blob) => sum + (blobs.has(blob.id) ? 0 : blob.size), 0)
  if (added && usedBytes + added > quota())
    return fail(507, 'Team drive storage limit exceeded. Version history counts toward the limit.')
  return [...uploads.values()]
}
export const checkDriveUpload = async (dir: string, parent: string | null, content: Buffer) =>
  (await checkDriveUploads(dir, parent, [content]))[0]

// Only advance after update-ref accepted this exact parent. Other processes rebuild on a tip mismatch.
export function recordDriveCommit(dir: string, parent: string | null, tip: string, upload?: { id: string; size: number } | { id: string; size: number }[]) {
  const current = cache.get(dir)
  if (current?.tip !== parent) return
  for (const blob of upload ? Array.isArray(upload) ? upload : [upload] : []) {
    if (current.blobs.has(blob.id)) continue
    current.blobs.add(blob.id)
    current.usedBytes += blob.size
  }
  current.tip = tip
}

let packedDay = '', packing = false
export async function sweepDrivePacks(now = Date.now()) {
  // The site's elected sweeper calls this every 30 seconds. Run serially at 03:00 Beijing time.
  const local = new Date(now + 8 * 3600_000), day = local.toISOString().slice(0, 10)
  if (packing || packedDay === day || local.getUTCHours() !== 3) return
  packing = true
  packedDay = day
  try {
    const root = join(DATA, 'team-files')
    const entries = await readdir(root, { withFileTypes: true }).catch(e => {
      if (e.code === 'ENOENT') return []
      throw e
    })
    const errors = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^\d+\.git$/.test(entry.name)) continue
      const dir = join(root, entry.name)
      try {
        if (/^count: 0$/m.test(await git(dir, ['count-objects', '-v']))) continue
        await git(dir, ['repack', '-qd', '--geometric=2', '--threads=1', '--window-memory=64m'])
      } catch (e) { errors.push(e) }
    }
    if (errors.length) throw new AggregateError(errors, 'Team drive packing failed')
  } finally { packing = false }
}

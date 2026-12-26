// The database holds only authenticated ciphertext. The key belongs to this installation, not to a room,
// a Git checkout or a database backup. Only create it on a write, inside the site's serialized transaction.
import { createCipheriv, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATA } from './db.ts'
import { fail } from './core.ts'
import type { RemoteRepo } from './team-remote.ts'

function key(create: boolean) {
  const file = join(DATA, '.team-remote.key')
  try { return readFileSync(file) } catch (err) {
    if (!create || (err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    const value = randomBytes(32)
    writeFileSync(file, value, { mode: 0o600, flag: 'wx' })
    return value
  }
}

const scope = (org: number, group: number, remote: RemoteRepo) => Buffer.from(`room-git:v1:${org}:${group}:${remote.webBase}`)
const envScope = (org: number, group: number, name: string) => Buffer.from(`room-env:v1:${org}:${group}:${name}`)

function seal(scope: Buffer, value: string, unavailable: string) {
  try {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key(true), iv)
    cipher.setAAD(scope)
    return Buffer.concat([iv, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64')
  } catch { return fail(503, unavailable) }
}

// Omitted means preserve for the SAME repository. null is an explicit removal. Never accept arbitrary env names.
export function sealRemoteEnv(org: number, group: number, remote: RemoteRepo | null, env: unknown) {
  if (env === undefined) return undefined
  const name = remote?.provider === 'gitlab' ? 'GITLAB_TOKEN' : 'GITHUB_TOKEN'
  if (!remote || !env || typeof env !== 'object' || Array.isArray(env) || Object.keys(env).length !== 1 || !Object.hasOwn(env, name))
    return fail(422, 'Choose the token for this repository provider.')
  const value = (env as Record<string, unknown>)[name]
  if (value === null) return null
  if (typeof value !== 'string' || !/^[\x21-\x7e]{1,1024}$/.test(value)) return fail(422, 'Enter a valid repository token.')
  return seal(scope(org, group, remote), value, 'Repository token storage is unavailable.')
}

/** Encrypt one write-only group environment secret. The name is bound as AAD so a ciphertext cannot move to another variable. */
export function sealGroupSecret(org: number, group: number, name: string, value: string) {
  return seal(envScope(org, group, name), value, 'Secret variable storage is unavailable.')
}

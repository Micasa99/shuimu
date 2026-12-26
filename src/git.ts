// Git plumbing comes from swarmforge as it is.
export * from '#forge/git.ts'
import { git } from '#forge/git.ts'

// The most the raw route sends of one file (src/web.ts: past it, 413); and of these paths, the files of a commit that are
// at most that (`most`): what a page may offer to play (12-07, the third review: a film over it had its poster and its
// play button, and answered 413).
export const MEDIA_MOST = 50_000_000
export async function servable(dir: string, sha: string, paths: string[], most = MEDIA_MOST) {
  const out = await git(dir, ['ls-tree', '-z', '-l', sha, '--', ...paths])
  return new Set(out.split('\0').filter(Boolean).flatMap(l => { const tab = l.indexOf('\t'); return Number(l.slice(0, tab).trim().split(/\s+/)[3]) <= most ? [l.slice(tab + 1)] : [] }))
}

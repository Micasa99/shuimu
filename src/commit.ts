// 一次提交多个文件，守推送的规矩（pushDenial、checkPush），也有推送之后的那些事（afterPush）。
import * as core from './core.ts'
import { fail, type Repo, type User } from './core.ts'
import * as g from './git.ts'

export type File = { path: string; content: string | Buffer | null }
// from：分支还不存在时从哪个版本长出来
export async function commitFiles(u: User, repo: Repo, branch: string, files: File[], message: string, from: string | null = null) {
  const ref = `refs/heads/${branch}`, tip = await g.resolve(repo.dir, ref), parent = tip ?? from
  const why = await core.pushDenial(u, repo, branch, tip ? 'update' : 'create')
  if (why) fail(403, why)
  const sha = await g.commitTree(repo.dir, await g.treeWithFiles(repo.dir, parent, files), parent ? [parent] : [], `${message}\n`, core.signature(u))
  const updates = [[tip ?? g.ZERO, sha, ref]], denials = await core.checkPush(u, repo, updates)
  if (denials.length) fail(422, denials.join(' '))
  await g.updateRef(repo.dir, ref, sha, tip ?? g.ZERO)
  await core.afterPush(u, repo, updates)
  return sha
}

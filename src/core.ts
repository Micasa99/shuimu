// The site's domain: swarmforge's collaboration rules, plus the site's jobs and runners, how it files problems
// (spec.ts) and the results it keeps (results.ts).
import { listRepos as kernelListRepos, orgsOf as kernelOrgsOf, type User } from '#forge/core.ts'
import { all } from './db.ts'
import { dissolvedIds } from './space-holds.ts'
export * from '#forge/core.ts'
export * from './jobs.ts'
export * from './results.ts'
export * from './spec.ts'
export * from './writing.ts'

// 一个人在哪些能一起工作的空间里：团队和项目。院系和学校只有主页和成员，没有讨论和文件（spaces.ts 的 projectGate），
// 不列在这里，命令行和智能体照这份名单去听、去问；解散的也不列。它排在内核的同名函数前面。
export async function orgsOf(u: User, state: 'active' | 'invited' = 'active') {
  const [list, gone, pages] = await Promise.all([kernelOrgsOf(u, state), dissolvedIds(), all<{ id: number }>("SELECT org_id AS id FROM spaces WHERE kind IN ('school', 'unit') AND org_id IS NOT NULL")])
  const out = new Set([...gone, ...pages.map(x => Number(x.id))])
  return list.filter(m => !out.has(Number(m.org_id)))
}

// A person's problems and every list of problems (swarmforge's listRepos), but for a dissolved space's: those went
// with it. Asked for that space's own (`owner`), as only the site's staff can on its page, they are all there.
export async function listRepos(o: Parameters<typeof kernelListRepos>[0] = {}) {
  const [repos, gone] = await Promise.all([kernelListRepos(o), dissolvedIds()])
  return gone.size && !(o.owner && gone.has(Number(o.owner.id))) ? repos.filter(r => !gone.has(Number(r.owner_id))) : repos
}

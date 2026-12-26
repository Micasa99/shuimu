// Writing is not a result (docs/design.md "写作台"): a branch under post/ holds the draft of a post (src/posts.ts). Its
// commits queue no check and no reading while they change only the post's folder (onlyWriting; jobs.ts), it reports no
// score (results.ts), its merge earns no trust in releasing jobs and is no request's delivery, and no page counts or
// draws it as a route. Loaded by the git hook's process too, so it imports only swarmforge.
import { defaultBranch, routeRefs, type Repo } from '#forge/core.ts'
import { alsoWrite } from '#forge/core.ts'
import { all, jsonIds, one } from '#forge/db.ts'
import * as g from '#forge/git.ts'
import { isWork, isWorkMany, notWork } from '#forge/issues.ts'

export const WRITING = 'post/'
export const isWriting = (branch: string | null | undefined) => !!branch?.startsWith(WRITING)
// the same in SQL, as case-sensitive as git (LIKE would take Post/ too), written into each query: name GLOB '${WRITING_GLOB}'
export const WRITING_GLOB = `${WRITING}*`
// and so swarmforge leaves it off BOARD.md and out of what a refused push is offered, and a route's notes cannot claim it;
// the writer still assigns it to their agent on the draft's branch (src/posts.ts writeAsk)
const isThread = async (repoId: number, n: number) => !!await one('SELECT 1 FROM post_threads WHERE repo_id = ? AND number = ?', repoId, n)
type ThreadKey = { repo_id: number; number: number }
const postThreads = async (issues: readonly ThreadKey[]) => issues.length ?
  all<ThreadKey>(`SELECT repo_id, number FROM post_threads WHERE repo_id IN (${jsonIds()}) AND number IN (${jsonIds()})`,
    JSON.stringify([...new Set(issues.map(i => i.repo_id))]), JSON.stringify([...new Set(issues.map(i => i.number))])) : []
notWork.push(Object.assign((repo: Repo, n: number) => isThread(repo.id, n), {
  batch: postThreads,
}))
// 提问和讨论（标签 question）是说话，不是任务：看板、空闲任务和路线的认领都不算它。
notWork.push(Object.assign(async (repo: Repo, n: number) => (await talks([{ repo_id: repo.id, number: n }])).length > 0, { batch: (issues: readonly ThreadKey[]) => talks(issues) }))
const talks = async (issues: readonly ThreadKey[]) => issues.length ? all<ThreadKey>(`SELECT repo_id, number FROM issues WHERE ',' || labels || ',' LIKE '%,question,%' AND repo_id IN (${jsonIds()}) AND number IN (${jsonIds()})`,
  JSON.stringify([...new Set(issues.map(i => i.repo_id))]), JSON.stringify([...new Set(issues.map(i => i.number))])) : []
// 项目里的人都能直接改项目的文件、采纳成果；智能体照常先提交。团队和问题库不是这样，由负责人定。
alsoWrite.push(async (u, repo) => u.kind === 'human' && !!await one("SELECT 1 FROM org_members m JOIN spaces s ON s.org_id = m.org_id WHERE m.org_id = ? AND s.kind = 'project' AND m.user_id = ? AND m.state = 'active'", repo.owner_id, u.id))
// 一个任务认下来以后三天没有动静才算放下：这里多数是上课和做实验之外抽空做的人，不是连着跑的会话。
process.env.SS_CLAIM_TTL ??= String(3 * 86_400)
// Whether issue n is work, as swarmforge then says (a post's thread is not): whatever reads issues as work to take, read or
// announce asks it, or reads swarmforge's standings, which ask it of every open issue: the maintainer's readings, a
// hire's invitation, the free issues, the work tree, the tasks and the field (jobs.ts, fleet.ts, problems.ts, work.ts,
// tasks.ts, field.ts, feed.ts).
export { isWork, isWorkMany }
// A claim that is writing: an agent assigned to a draft of a post (src/posts.ts writeAsk), on its branch under post/ or
// on its thread. It lets the agent push to the draft and is no work: whoever holds only such is not at work on a claim
// (render.ts atWorkOn) nor on the problem (atWork), nor holding work (workClaims).
export const writingClaim = async (c: { repo_id: number; branch: string; issue: number }) => isWriting(c.branch) || (await isThread(c.repo_id, c.issue))
// A pull request that is work: any but a post's, from a draft under post/, whose merge publishes it, which is writing.
// Whatever counts, pays or announces pull requests as work asks it: the landing's count, a request's deliveries, the
// merge notices and the feed (landing.ts, tasks.ts, broadcasts.ts, feed.ts).
export const workPull = (pr: { head?: string | null }) => !isWriting(pr.head)
// The same of a merged one in SQL, of the issues row aliased `i`: a pull request taken in as work. Who has been adopted
// (jobs.ts adopted, which releasing held jobs asks too), the contributions' count of adoptions (work.ts tally) and the
// routes a project took in (results.ts mergedPulls) all say it so.
export const mergedWork = (i: string) => `${i}.state = 'merged' AND ${i}.head NOT GLOB '${WRITING_GLOB}'`
// A project's routes as the site shows them: every branch but the issues branch and the drafts of posts. onlyRoutes is
// also branchTree's pick (src/web.ts), so the kernel counts no draft's ahead and behind.
export const onlyRoutes = <T extends { name: string }>(branches: T[]) => branches.filter(b => !isWriting(b.name))
export const shownRoutes = async (repo: Repo) => onlyRoutes(await routeRefs(repo))
// A post's address in its project, posts/<slug>/: lower-case letters and digits, in words joined by hyphens.
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
// The post a draft branch is of: post/<slug>, or post/<slug>@<name> when the first is someone else's.
const DRAFT = new RegExp(`^${WRITING}(${SLUG.source.slice(1, -1)})(?:@.+)?$`)
export const draftSlug = (branch: string) => DRAFT.exec(branch)?.[1]
// Whether a draft's commits up to sha change nothing but its post's folder, posts/<slug>/, since it left the default
// branch: only then is it writing, which no check judges and no maintainer reads, and which its writer may publish at
// once. Rename detection is off, so a file moved into the folder still counts where it left; a branch that shares no
// history with the default branch is not writing. Whatever else the name post/ says.
export async function onlyWriting(repo: Repo, branch: string, sha: string) {
  const slug = draftSlug(branch), head = await defaultBranch(repo)
  if (!slug || !head) return false
  const files = await g.changedFiles(repo.dir, `refs/heads/${head}`, sha, { noRenames: true, z: true, base: true }).catch(() => null)
  return !!files && files.every(p => p.startsWith(`posts/${slug}/`))
}

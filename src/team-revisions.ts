// Project and commit pairs come only from visible team deliveries or an explicit pin on the current turn.
import { type User } from './core.ts'
import { one } from './db.ts'
import { checksAt } from './team-evidence.ts'
import { knowledgeIndex, resumeVersion } from './team-knowledge.ts'

export type TopicRevision = {
  repo: string; sha: string; message: number; branch: string | null; main: string; main_sha: string
  integrated: boolean; verified: boolean; resume_sha: string; pr: number | null; pinned: boolean
}

export async function topicRevisions(org: User, viewer: User, root: number, origin = process.env.PUBLIC_URL ?? '', turn?: number, budget?: AbortSignal) {
  return indexedRevisions(await knowledgeIndex(org, viewer, origin, undefined, budget, { root, turn }), root, turn)
}

export async function indexedRevisions(index: Awaited<ReturnType<typeof knowledgeIndex>>, root: number, turn?: number): Promise<TopicRevision[]> {
  const result: TopicRevision[] = []
  for (const delivery of index.revisionsAt(root, turn)?.values() ?? []) {
    if (!delivery) continue
    const { version, message } = delivery
    const { project, sha, branch } = version
    const { main, main_sha, integrated } = await resumeVersion(version)
    if (!main || !main_sha) continue
    const pinned = message === turn
    const resume_sha = pinned || !integrated ? sha : main_sha
    const [pr, evidence] = await Promise.all([
      integrated && one<{ number: number; head: string }>(`SELECT number, head FROM issues
        WHERE repo_id = ? AND state = 'merged' AND base = ? AND (head_sha = ? OR merged_sha = ?)
        ORDER BY number DESC LIMIT 1`, project.id, main, sha, sha),
      checksAt(project, resume_sha),
    ])
    result.push({ repo: project.name, sha, message, branch: pr ? pr.head : branch, main, main_sha, integrated, pinned,
      verified: evidence.checks.some(c => c.status === 'verified'), resume_sha, pr: pr ? pr.number : null })
  }
  return result.sort((a, b) => b.message - a.message)
}

// A report: what someone who verified a pull request's head on a machine of their own says of it, by name, for a check
// the project declares as settled that way ("run": "report", src/jobs.ts). The site runs none of it and judges none of
// it: it keeps who said what of which commit under which rules, with what they name as evidence, and counts.
import { isMaintainer, type Repo, userById } from '#forge/core.ts'
import { all, one, run } from '#forge/db.ts'
import { pointersIn } from './known.ts'

export type Report = { id: number; pull: number; sha: string; context: string; verdict: 'pass' | 'fail'; code_sha: string | null; user_id: number; reporter: string; evidence: string; body: string; created_at: number }
export const reportsOn = async (repo: Repo, sha: string) =>
  await all<Report>('SELECT r.*, u.name AS reporter FROM reports r JOIN users u ON u.id = r.user_id WHERE r.repo_id = ? AND r.sha = ? ORDER BY r.id', repo.id, sha)
export const addReport = async (repo: Repo, r: Pick<Report, 'pull' | 'sha' | 'context' | 'verdict' | 'code_sha' | 'user_id' | 'evidence' | 'body'>) =>
  Number((await run('INSERT INTO reports (repo_id, pull, sha, context, verdict, code_sha, user_id, evidence, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    repo.id, r.pull, r.sha, r.context, r.verdict, r.code_sha, r.user_id, r.evidence, r.body, Date.now())).lastInsertRowid)

// A person and the agents they run are one party (the kernel's sameParty): its person's id.
const partyOf = async (id: number) => (await userById(id))?.owner_id ?? id
// How a reported check stands on a commit under the rules in force. What counts is who verified, not how many say so:
// each reporter's party counts once, by its latest report, and reports that cite the same job of this project are that
// one run however many parties cite it. The author's own party never counts, nor a report that rests on a job the
// author's party ran. It holds once those who found it to hold outnumber those who did not by `parties`.
// A report is its reporter's word whatever it cites (11-22 review: counted as the cited job's submitter's, one reporter
// citing other people's jobs stood for several parties, and could replace what one of them had said).
// ponytail: a net count, so one party saying no can be outvoted and none can hold a pull request for good; a ruling
// (an issue titled "Ruling: …") is where a disagreement goes
export async function standing(repo: Repo, check: { name: string; by: 'others' | 'maintainers'; parties: number }, sha: string, codeSha: string | null, pull?: number) {
  const latest = new Map<number, { r: Report; run: number | null }>()
  for (const r of (await reportsOn(repo, sha)).filter(r => r.context === check.name && r.code_sha === codeSha && (pull === undefined || r.pull === pull))) {
    const reporter = await userById(r.user_id)
    if (!reporter || (check.by === 'maintainers' && !await isMaintainer(reporter, repo))) continue
    const job = pointersIn(r.evidence).find(p => p.what === 'job')
    const ran = job ? await one<{ id: number; user_id: number }>('SELECT id, user_id FROM jobs WHERE repo_id = ? AND id = ?', repo.id, Number(job.id)) : undefined
    const author = (await one<{ author_id: number | null }>('SELECT author_id FROM issues WHERE repo_id = ? AND number = ?', repo.id, r.pull))?.author_id
    const theirs = async (id: number) => author != null && (await partyOf(id)) === (await partyOf(author))
    if ((await theirs(r.user_id)) || (ran && (await theirs(ran.user_id)))) continue
    latest.set((await partyOf(r.user_id)), { r, run: ran?.id ?? null })
  }
  // parties that cite the same run are one voice: the latest of them
  const runs = new Map<string, Report>()
  for (const [party, { r, run }] of latest) runs.set(run == null ? `party ${party}` : `job ${run}`, r)
  const said = [...runs.values()], passes = said.filter(r => r.verdict === 'pass').length, fails = said.length - passes
  return { passes, fails, ok: passes - fails >= check.parties }
}

// What the site adds to each project's board (swarmforge's board.ts writes it): what jobs left that the project's
// checks pass and no branch holds yet. The checks are the judge; the site ranks nothing itself.
import { boardSections } from '#forge/board.ts'
import { all } from './db.ts'
import * as g from './git.ts'
import { checksText, clip, fetchCommand, gating, ISSUES_BRANCH, measuredOn, progressOf, statusesFor, type Repo } from './core.ts'
import { freeIssues } from './problems.ts'
import { mapBoard } from './solution-map.ts'

const SHOWN = 8

// A job killed at its limit can leave the best result there is, and nobody may look again. Whatever a job's end, what
// it left is listed here once the project's checks pass on it, newest first, until a branch holds it.
async function passingResults(repo: Repo) {
  const jobs = await all<{ id: number; branch: string | null; state: string; result_sha: string; user: string }>(`SELECT j.id, j.branch, j.state, j.result_sha, u.name AS user
    FROM jobs j JOIN users u ON u.id = j.user_id WHERE j.repo_id = ? AND j.result_sha IS NOT NULL ORDER BY j.id DESC LIMIT 500`, repo.id)
  // passing is what the gating checks say: a check that only informs (`"gate": false`, see jobs.ts) may fail
  const gates = await gating(repo)
  const passing = (await Promise.all((await Promise.all(jobs.map(async j => (st => st.length > 0 && st.every(s => s.state === 'success'))((await statusesFor(repo, j.result_sha)).filter(gates))))))).flatMap((ok, i) => (ok ? [jobs[i]] : []))
  if (!passing.length) return null
  // which of them no branch reaches, in one git process (the issues branch holds no results, only a long history)
  const loose = new Set((await g.git(repo.dir, ['rev-list', '--stdin', '--not', `--exclude=${ISSUES_BRANCH}`, '--branches'], { input: passing.map(j => `${j.result_sha}\n`).join('') })).split('\n'))
  const left = passing.filter(j => loose.has(j.result_sha))
  if (!left.length) return null
  // the score each one measured, if a check measures one: what tells a reader which is worth taking up
  const score = async (sha: string) => { const m = await measuredOn(repo, sha); return m ? ` · score ${(JSON.parse(m.metrics) as { score: number }).score}` : '' }
  return [
    `## Passing results on no branch (${left.length})`,
    '',
    ...(await Promise.all((await Promise.all(left.slice(0, SHOWN).map(async j => `- job ${j.id} (@${j.user}${j.branch ? ` on \`${j.branch}\`` : ''}, ${j.state}): ${checksText(await statusesFor(repo, j.result_sha))}${await score(j.result_sha)} · \`${fetchCommand(j)}\``))))),
    ...(left.length > SHOWN ? [`- and ${left.length - SHOWN} more: \`GET /api/repos/${repo.owner}/${repo.name}/results\` lists every measurement, with \`on_route\` and the job that made it`] : []),
  ].join('\n')
}

// What is being computed right now, wherever it runs (sbatch on the project's runners, or --here on an author's
// machine), with how far each says it has got: so whoever comes next sees the work in flight before repeating it.
async function computingNow(repo: Repo) {
  const running = await all<{ id: number; name: string; branch: string | null; user: string; host: string | null; runner: string | null; progress: string | null; started_at: number | null }>(
    `SELECT j.id, j.name, j.branch, u.name AS user, j.host, rn.name AS runner, j.progress, j.started_at FROM jobs j JOIN users u ON u.id = j.user_id
      LEFT JOIN runners rn ON rn.id = j.runner_id WHERE j.repo_id = ? AND j.kind = 'batch' AND j.state = 'RUNNING' ORDER BY j.id`, repo.id)
  if (!running.length) return null
  const how = (p: string | null) => { const x = p ? progressOf({ progress: p }) : null; return x ? ` · ${x.total ? `${x.done}/${x.total}` : x.fraction != null ? `${Math.round(x.fraction * 100)}%` : x.done}${x.note ? ` ${x.note}` : ''}` : '' }
  return [
    `## Computing now (${running.length})`,
    '',
    ...running.slice(0, SHOWN).map(j => `- job ${j.id} ${j.name} (@${j.user}${j.branch ? ` on \`${j.branch}\`` : ''}, ${j.host ? `here:${j.host}` : j.runner ?? 'a runner'}, ${Math.round((Date.now() - (j.started_at ?? Date.now())) / 60_000)} min)${how(j.progress)}`),
    ...(running.length > SHOWN ? [`- and ${running.length - SHOWN} more: \`squeue\``] : []),
  ].join('\n')
}

// The issues whose pull requests were sent back and whose authors have gone (problems.ts takeovers), with what was
// asked, when in UTC (the board holds no clock), and how to take one over.
async function openToTake(repo: Repo) {
  const taking = (await freeIssues(repo)).flatMap(i => (i.takeOver ? [{ ...i, t: i.takeOver }] : []))
  if (!taking.length) return null
  return [
    `## Open to take over (${taking.length})`,
    '',
    'Sent back, and their authors have neither pushed nor answered since. Take one over by continuing its route: start your branch from its branch’s tip, so that its commits stay its author’s; your route’s notes say `continues: <its branch>`, and your pull request `Supersedes #<pull request>` beside what it closes. `shuimu task` on the issue says how.',
    '',
    ...taking.slice(0, SHOWN).map(i => `- #${i.number} ${clip(i.title, 80)}: pull request #${i.t.pr} (\`${i.t.head}\`, @${i.t.login}) sent back ${new Date(i.t.asked).toISOString().slice(0, 16).replace('T', ' ')}: “${clip(i.t.said, 160)}”`),
    ...(taking.length > SHOWN ? [`- and ${taking.length - SHOWN} more: \`GET /api/repos/${repo.owner}/${repo.name}/issues/<n>\` gives each one's \`take_over\``] : []),
  ].join('\n')
}

// the solution map, where the rules draw one (src/solution-map.ts), before the lists to pick from: what is open to take
// over, and the open issues it groups
boardSections.push(computingNow, passingResults, mapBoard, openToTake)

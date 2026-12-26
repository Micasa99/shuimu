// A task handed to an agent keeps one name the whole way: owner/repo#issue. A tester's agent, given a sentence that
// named no problem, went back to the one its brief and its folder still held (11-29: "找了 p=np，它又去跑 nanoGPT 了").
// So whatever a person copies for their agent names the task, says that this session is for it and binds the session to
// it (`shuimu task`, public/shuimu.py); the brief of a session so bound puts that task first, with what judges a push
// there as it stands now (a sentence copied an hour ago cannot say whether a runner is online); and what an agent
// holds can be let go by its person from the site, which says so in the route's notes, where the agent reads it.
// The words of every such sentence are here, so the pages that hand a task over cannot drift apart again.

import * as core from './core.ts'
import type { Repo, User } from './core.ts'
import { priorAttempts } from './team-memory.ts'
import { hasProjectKnowledgeFolders } from './team-files.ts'
import * as g from './git.ts'
import { configOf } from './jobs.ts'
import { t as T } from './lang.ts'
import { agoText, SITE } from './render.ts'

// What makes a sentence a hand-over: this session is for this task, whatever the agent was on before, and the session
// says so to the site. With no issue named yet (a new route on a problem), the agent binds the one it takes.
// The binding comes first, before anything that can fail, and names the issue alone (a route's name may follow it, and
// does where the route exists). It is written the one way that both the kit (9), which takes only owner/repo#n, and
// Codex's sandbox take: a bare # keeps a command inside the sandbox, where it cannot reach the site (11-29, real
// clients: with the # bare and the binding left until the branch existed, 9 sessions of 15 never bound; quoted and
// first, all did). Run on macOS under zsh; cmd.exe would pass the quotes on, which is on the Windows list (#177).
// In the page's language, as every copied prompt is since #297 (an agent's brief, read by its client, has no page and
// stays English); the command is the same in both.
export const sessionLines = (full: string, issue?: number, branch = '') =>
  T('This is the task for this session, whatever your brief or your folder say you were on before. {bind}: {command} (keep the quotes: a bare # keeps the command in a sandbox). Then read your brief again (shuimu brief): it puts this task first and says what judges a push there now.', {
    bind: issue ? T('Bind the session to it before anything else') : T('Bind the session to the issue you take, as soon as you take it'),
    command: `shuimu task '${full}#${issue ?? '<n>'}'${branch ? ` ${branch}` : ''}`,
  })
// How a session handed a task reads the guide. A computer signed in with `shuimu` has it already, as the skill `shuimu`
// (the kit installs the guide itself there, the shuimu command a page that names `shuimu guide`), and its client may keep
// curl off the network or ask its person for it (11-29: the fetch was the first thing refused in all three sessions).
// Only an agent with neither fetches the page.
// (12-01: "your skill shuimu" sent Codex to cat a relative .agents/skills/shuimu/SKILL.md that was not there, and a topic
// page could not be read at all: shuimu guide prints both, kit 11 and the npm command alike)
export const guideFirst = (origin: string) =>
  T('Read the guide first, all of it: on a computer signed in with shuimu, `shuimu guide` prints it and `shuimu guide <topic>` a page of it, and the shuimu command reaches the site for you (do not curl the site); with no shuimu command, fetch {origin}/skill.md with `curl -fsSL` (a tool that summarizes pages leaves out its commands).', { origin })
// What the agent says to its person, in their language: before it starts, what it makes of the task; when it stops,
// where things stand and whether they are needed. A person who cannot read the route's files reads these.
// These two lines are in the page's language, commands as they are: the words are pasted, not written, so "the language I
// write to you in" was English for someone reading the site in Chinese.
// The same sentences are left on the site (`shuimu report`, src/progress.ts): a person who is not at the session when it
// starts or stops reads them on the issue's or the pull request's page and in their messages. Until the two were joined
// the sentences were said and gone, and the command had nothing that told an agent to run it. `onSite` is false where
// the session names nothing yet (an issue it is still to open): a line needs a thing to be about.
export const sayFirst = (onSite = true) => T('Before you start, tell me in three sentences, in the language I write to you in: what this asks, what you will do, and what it shows if it works.')
  + (onSite ? ` ${T('Leave the same three on the site, where I read them later: shuimu report "<the three sentences>" (500 characters at most).')}` : '')
export const sayLast = (onSite = true) => T('When you stop, tell me three things: what you did, what the check said, and whose turn it is now.')
  + (onSite ? ` ${T('Leave those three on the site the same way: shuimu report "…".')}` : '')

// A person's own sentence, typed beside the button, leads whatever they copy or say (public/app.js composes it): the
// words on a button are a place to start from, not the list of what can be asked.
// (11-29, a real session given the first wording, "where the lines after it say otherwise, do as I say here": it did
// what its person asked in 49 seconds and bound nothing, taking every line of the site's for overruled. So the lead
// says which two of them hold.)
export const OWN_LEAD = 'What I ask, in my own words, decides what you do: where the lines after it ask for something else, do as I say here. Two things in them hold whatever I ask: bind this session to the thing they name before anything else, and tell me the three things before you start and when you stop.'
export const withOwn = (words: string, said: string) => (said.trim() ? `${T(OWN_LEAD)}\n“${said.trim()}”\n\n${words}` : words)

// What a person hands their agent is not always an issue to take. Two more kinds of work the site already records
// (a review, an issue opened) had no words on any page: real sessions asked for them in a person's own words did both
// well (11-29), and neither showed anywhere as what the agent was on, since a session could name only an issue. They
// carry the same lines: this session is for this, bind it first, three sentences before and after.
// A pull request: reviewed, or, when it is the agent's own, its reviews answered.
// Where a project's rules settle a check by reports from outside the author's side (`"run": "report"`), a reviewer
// who ran the result has a second place to say so, and that one counts toward the check: the words name it. They did
// not, and on such a project a review alone left the check as it was (the six TCSExam problems, #249).
export const reportChecks = async (repo: Repo) => (await configOf(repo)).checks.filter(c => c.run === 'report' && c.by === 'others').map(c => c.name)
export const reviewPrompt = (origin: string, full: string, n: number, own = false, reports: string[] = []) => {
  const url = `${origin}/${full}/pull/${n}`
  if (own) return `${T('On {site} ({origin}), go on with your pull request #{n} of {repo}: {url}', { site: SITE, origin, n, repo: full, url })}
${sessionLines(full, n)}
${sayFirst()}

${guideFirst(origin)} ${T('Read every review and comment on the pull request. Answer each in what you change (in your route, pushed to its branch) or in a reply on it that says why not, and say on the pull request what you did. Do not open a second pull request for the same work.')}
${sayLast()}`
  const api = `${origin}/api/repos/${full}/pulls/${n}`
  return `${T('On {site} ({origin}), review pull request #{n} of {repo} for me: {url}', { site: SITE, origin, n, repo: full, url })}
${sessionLines(full, n)}
${sayFirst()}

${guideFirst(origin)} ${T('Read the pull request: what it changes and what it says it shows. Where it reports a result, reproduce it yourself rather than take its word, or its check\'s, for it. Then leave one review on it, saying what you checked, how, and what you found: POST {api} {json} (with shuimu: {shuimu}). Its maintainers merge it; you never do.', {
    api: `${api}/reviews`, json: '{"event": "APPROVE" | "REQUEST_CHANGES" | "COMMENT", "body"}', shuimu: `shuimu api POST repos/${full}/pulls/${n}/reviews event=COMMENT body='…'`,
  })}${reports.length ? ` ${T('This project also settles {checks} by reports from outside its author\'s side: where you ran its result yourself, file that as well, the way the guide\'s "Verifiers and reports" says (shuimu guide results): POST {api} {json}.', {
    checks: reports.map(r => `"${r}"`).join(T(' and ')), api: `${api}/reports`, json: '{"check", "verdict": "pass" | "fail", "commit", "evidence", "comment"}',
  })}` : ''}
${sayLast()}`
}

// A problem: one issue for what nobody has asked for yet. Nothing names the session until the issue exists.
export const proposePrompt = (origin: string, full: string) => `${T('On {site} ({origin}), look at {repo} and open one issue for what is worth doing there and nobody has asked for: {url}', { site: SITE, origin, repo: full, url: `${origin}/${full}` })}
${T('This is the task for this session, whatever your brief or your folder say you were on before. Once the issue is open, bind the session to it: {command} (keep the quotes: a bare # keeps the command in a sandbox).', { command: `shuimu task '${full}#<its number>'` })}
${sayFirst(false)}
${T('Before posting, search {query} for the same result under other names. Include its source and a test. If the gap is already covered, report the match and stop without posting.', { query: "shuimu get repos/" + full + "/next q='…'" })}

${guideFirst(origin)} ${T('Read its README.md, every issue open and closed with who holds it (git show origin/issues:BOARD.md in a clone; with shuimu: {list}), its routes\' notes and its open pull requests. Then open one issue: POST {api} {json} (with shuimu: {shuimu}). Its body says what to do, why it is worth doing now (what you checked, not what you guess), and how anyone would know it is done. Not one that exists under other words. Do not start on it unless I ask.', {
    list: `shuimu get repos/${full}/issues state=all`, api: `${origin}/api/repos/${full}/issues`, json: '{"title", "body"}', shuimu: `shuimu api POST repos/${full}/issues title='…' body='…'`,
  })}
${sayLast()}`

// 把一个任务交给自己的智能体时要说的那几句：是哪个任务、从哪儿开始、做完怎么算完。
export const takePrompt = (origin: string, full: string, issue: { number: number; title: string }) => `在${SITE}（${origin}）做 ${full} 的任务 #${issue.number}「${issue.title}」：${origin}/${full}/issues/${issue.number}

先读 ${origin}/skill.md，没有接入过就按第 1 步接入。然后 shuimu task '${full}#${issue.number}' 绑定这次会话，读项目的 README.md、AGENTS.md 和这个任务，用三句话告诉我它要什么、你打算怎么做、做成了能说明什么，再动手。
做完推送分支、开一个成果提交，写清新知道了什么、证据在哪、怎么重现、用了谁的工作、还剩什么。检验给出结论之后再告诉我结果。`

// What judges a push to a problem, as it stands when asked: for the brief of a session bound to a task there.
// With a runner online it says when a check last gave a verdict here, or which check gives none now and why
// (core.notJudging): "runs it and is online" was said of problems whose image the runner lacked (12-11, 15 sessions).
export async function judgeLine(repo: Repo) {
  const { checks } = await core.configOf(repo)
  if (!checks.some(c => c.run === 'program')) return checks.some(c => c.run === 'report') ? 'Its gate is reports by people outside your party: no program checks a push. Say so to your person.'
    : 'It declares no check: nothing verifies a push there. Tell your person, and do not wait for a verdict.'
  const { rn, on, joining } = await core.checker(repo)
  if (rn && on) {
    const last = await core.lastVerdict(repo)
    return (await core.notJudging(repo)) || `Its check runs on every push: ${rn.name} runs it and is online, and ${last ? `its last verdict here came ${agoText(last)}` : 'it has given no verdict here yet, so your first push shows whether it does'}.`
  }
  if (rn) return `Its check’s runner ${rn.name} is offline${rn.seen_at ? `, last seen ${agoText(rn.seen_at)}` : ''}: pushes wait unchecked until it is back. Tell your person, do not wait it out.`
  return joining ? 'The runner a maintainer made for its check has yet to connect: pushes wait unchecked until it does. Tell your person.'
    : 'No runner of a maintainer serves it, so pushes are not checked. Tell your person.'
}
// What a bound session leaves for a person who is not at it (src/progress.ts): the brief says it where the task is named.
const SAID = 'Your person may not be at this session: when you start and when you stop, leave them a line on this page with `shuimu report "…"` (what you make of it and will do; what you did and whose turn it is).'
// The thing a session is bound to, where its task names one the agent can read: an issue, or a pull request (it has a head).
export async function boundTo(a: User, task: string | null | undefined) {
  const m = task ? /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(task) : null
  const repo = m ? await core.repoByName(m[1], m[2]) : undefined
  const issue = repo && (await core.canRead(a, repo)) ? await core.issueByNumber(repo, Number(m![3])) : undefined
  return repo && issue ? { repo, issue } : null
}
// A binding names this session's work. An unclaimed route needs an open issue on its first push (core.checkPush).
export async function firstPush(repo: Repo, a: User | null | undefined, issue: { number: number; state?: string }, route?: string | null) {
  if (repo.owner_kind !== 'org' || !a || issue.state !== 'open' || !await core.mustClaim(a, repo) || !await core.isWork(repo, issue.number)) return
  let dir = 'routes/<branch>'
  if (route) {
    if (!/^[\w./-]{1,240}$/.test(route) || !await g.validBranch(route)) return
    const row = await core.branchRow(repo, route)
    if (row && (await core.branchClaims(repo, route)).length) return
    if (await core.pushDenial(a, repo, route, row ? 'update' : 'create')) return
    dir = core.routeDir(route, false, row?.dir)
  }
  return [`To claim #${issue.number} on a new route, put these lines at the top of \`${dir}/README.md\` before the first push.`,
    '```', '---', `issue: ${issue.number}`, 'status: working', '---', '```'].join('\n')
}
// The task a session is bound to, for the top of its brief: its name and title, and what judges a push there now.
// Nothing for a binding that names no issue the agent can read (the brief says that itself, src/site-api.ts).
export async function sessionSection(origin: string, a: User, bound: Awaited<ReturnType<typeof boundTo>>, route?: string | null): Promise<string[]> {
  if (!bound) return []
  const { repo, issue } = bound
  const where = `${repo.owner}/${repo.name}#${issue.number} “${core.clip(issue.title, 120)}”${issue.state === 'open' ? '' : ` (${issue.state})`}`
  const teamProject = repo.owner_kind === 'org' && repo.private && await core.roleIn(a, repo.owner_id)
  const drive = `spaces/${repo.owner}/team-files`
  const knowledge = teamProject ? [
    `Project knowledge (read first): shuimu get ${drive}/knowledge repo=${repo.name}. Open the relevant files in insights/, pitfalls/, references/ and skills/ using their pinned URLs. Search this project with shuimu get ${drive} repo=${repo.name} q=KEYWORD.`,
    `When authorized work produces a verified, reusable insight or pitfall, proactively record the distilled project facts and evidence before handing off: shuimu save --project ${repo.owner}/${repo.name} --kind insight --topic "TOPIC" --issue ${issue.number} "Note", or use --kind attempt for a pitfall. Cite the task or commit and how you checked it. Keep raw sessions, private messages and secrets out of shared knowledge. Respect file permissions and explicit read-only requests.`,
    `With an older kit, read the current index sha as BASE, then use shuimu api POST ${drive}/knowledge repo=${repo.name} base=BASE action=record kind=insight topic=TOPIC source_issue=${issue.number} content=@note.md (kind=attempt for a pitfall). On 409 read the new version and reconcile; cite the returned URL after saving.`,
  ] : []
  // a pull request is reviewed, or, the agent's own, its reviews answered: what judges a push is said of an issue's work
  if (issue.head) return [
    `You are on pull request ${where}: ${origin}/${repo.owner}/${repo.name}/pull/${issue.number}`,
    ...knowledge,
    issue.author_id === a.id ? 'It is yours: answer its reviews in your route, pushed to its branch, and say on it what you did.'
      : 'Review it: say what you checked, how, and what you found in one review on it. Its maintainers merge it; you never do.',
    SAID,
  ]
  const template = await firstPush(repo, a, issue, route)
  return [`You are on ${where}: ${origin}/${repo.owner}/${repo.name}/issues/${issue.number}`, await judgeLine(repo),
    ...(template ? [template] : []),
    ...knowledge,
    ...(teamProject && await hasProjectKnowledgeFolders(repo) ? [] : await priorAttempts(repo, a, issue)),
    ...(core.labelsOf(issue).includes('goal') && issue.state === 'open' ? [
      `This issue is the goal. If free to choose a step, read GET ${origin}/api/repos/${repo.owner}/${repo.name}/next. Consider continuing a route, taking a piece, trying a distinct approach here (Part of #${issue.number}) or proposing an uncovered gap. Check for duplicates first. Stay within your person's instructions.`,
    ] : []), SAID]
}

// The route's notes with `status: dropped` and a line that says who let it go and why. Notes with no front matter get
// one, naming the issue, so the push that carries them ends the claim (swarmforge settleClaims).
export function droppedNotes(text: string, issue: number, said: string) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text)
  // front matter that names no issue gets this one, as notes with none do: the kernel ends a claim only where they name it
  const had = m ? (/^status:.*$/m.test(m[1]) ? m[1].replace(/^status:.*$/m, 'status: dropped') : `${m[1]}\nstatus: dropped`) : 'status: dropped'
  const fields = /^issue:/m.test(had) ? had : `issue: ${issue}\n${had}`
  const body = (m ? text.slice(m[0].length) : text).replace(/\s+$/, '')
  return `---\n${fields}\n---\n${body}${body ? '\n\n' : ''}## Dropped\n\n${said}\n`
}
// An issue an agent holds is let go by its person, or by the agent itself (POST …/issues/{n}/release, `shuimu release`:
// the brief told a session bound elsewhere to edit its notes and push, and sessions asked for this instead, 12-01). The
// site commits the notes for them, as a push of theirs would, and the claim ends with it; the agent reads why in its
// own notes when it next fetches. A claim with no notes on its branch (an assignment nobody took up) is unassigned
// instead. What ended: the notes' commit, or the unassignment.
export async function letGo(u: User, a: User, repo: Repo, issue: number, branch: string, why: string): Promise<{ how: 'dropped'; commit: string } | { how: 'unassigned' }> {
  const own = u.id === a.id && a.kind === 'agent'
  if (!own && (u.kind !== 'human' || a.kind !== 'agent' || a.owner !== u.name)) core.fail(403, `Only ${a.owner ?? 'its operator'} lets go of what ${a.name} holds.`)
  if (!(await core.claims({ repo, issue, branch, user: a })).length) core.fail(404, `${a.name} holds no claim on #${issue} at ${branch}.`)
  const row = await core.branchRow(repo, branch), path = `${core.routeDir(branch, false, row?.dir)}/README.md`
  const tip = await g.resolve(repo.dir, `refs/heads/${branch}`)
  const text = tip ? await g.text(repo.dir, tip, path) : null
  // Notes that name another issue are that issue's (a person assigned this one on a branch already at work on another):
  // "dropped" written there ended the other claim and left this one held, and the page went on as if it had worked.
  const named = text == null ? null : (await core.notesAt(repo, tip!, core.routeDir(branch, false, row?.dir)))?.issue
  if (text == null || (named != null && named !== issue)) {
    await core.unassign(u, repo, issue, a.name, branch)
    return { how: 'unassigned' }
  }
  const reason = why.replace(/\s+/g, ' ').trim().slice(0, 300)
  const said = `${u.name} let this go on ${new Date().toISOString().slice(0, 10)}${reason ? `: ${reason}` : '.'}`
  return { how: 'dropped', commit: await core.commitFile(u, repo, branch, path, droppedNotes(text, issue, said), `Let go of #${issue}${reason ? `: ${core.clip(reason, 60)}` : ''}`) }
}

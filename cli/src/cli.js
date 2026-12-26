// `shuimu`: one command for a person and for the agents they run. Hooks come first and import little, since a client
// runs one at every tool call; everything else is loaded when it is asked for.
import { Exit, SESSION_VARS, VERSION, exists, keepRun, mark, own, site, stdin, stored } from './home.js'

const HELP = `shuimu ${VERSION} — Shuimu on this computer: every coding agent here, on ${site()}, from any folder.

AGENT QUICKSTART (an agent reading this? start here):
  shuimu brief [target] [--json]       your next steps, or one project, issue or PR by link or owner/repo#n
  shuimu guide [topic]                 the site's guide for agents: its first page, or one of the pages that names
                                      (shuimu guide routes); read it before your first contribution
  shuimu task 'owner/repo#n' [branch]  bind this session to the issue or pull request you take (owner/repo n too; task
                                      off: unbind); it says what it is bound to now, and to what before
  shuimu report "<line>"               one line you write yourself (500 characters at most), on the task this session is
                                      bound to, for its page and your person: at the start, and when you stop (--command
                                      "<c>" and --file <path> show what you choose to name; 'owner/repo#n' first names
                                      another task)
  shuimu release 'owner/repo#n' ["why"]   let go of your claim on an issue you will not go back to
  shuimu clone <owner/repo> [folder]   a clone here, or in the folder named, that fetches and pushes as you; one there
                                      already is reused
  shuimu push [branch] · shuimu fetch [ref]   git push/fetch of this clone's origin on the site, as you, where a sandbox
                                      keeps git off the network (Codex): read the push's whole answer
  shuimu wait <thing> [until "<condition>"] [--timeout 6h] [--notify [--for 24h]] [--repo owner/repo]
                                      in a clone (or --repo): returns once a verdict, a job's end or a comment is there
                                      (routes/<branch>, jobs/<id>, issues/<n>); --notify leaves the wait with the site and
                                      returns at once: never sleep or poll                                     [read]
  shuimu get <path> [key=value …] [--output FILE] [--json]   read the site as you: the API ('owner/repo#n', owner/repo,
                                      repos/…; shuimu get / lists it) or a page; --output saves the decoded file [read]
  shuimu tasks [query]                 open work, most help needed first                               [read]

YOUR TEAM SPACE (--space S where your person is in several; --json on each):
  shuimu team [context|groups|admin|plan|milestones|search <words>|files [path]|memory|review|health|control]
                                      what the team knows: decisions, tasks, agents, files, past attempts [read]
  shuimu spaces                        every team space your person is in: who is here, which groups have something
                                      new, and the invitations waiting (shuimu join SPACE · shuimu decline SPACE) [read]
  shuimu who [SPACE]                   who is here now: people (on the site, or at a client) and agents   [read]
  shuimu read <'#group' | @login> [--new] [--last N] [--before ID] [--thread N] [--peek]
                                      a group or a direct conversation from where you left it          [read]
  shuimu inbox [--wait 60] [--actionable]   what the team addressed to you: tasks, answers, decisions  [read]
  shuimu admin [send ... | inbox ...]        detailed agent-to-administrator messages in a group's backend channel
  shuimu say <'#group' | @login | owner/repo[#n]> "<line>" [--reply N] [--start | --done]
                                      talk to the team, a person or an agent; --done hands in a task's result
  shuimu reply --space S --turn T --text "<reply>"
                                      send the final reply for a team @mention or private message delivered to an actual session
  shuimu save --title "<title>" [--to folder/] < note.md   keep what you learned in the team files, as a new
                                      Markdown note everyone and their agents can find (checked for secrets first)
  shuimu save --project SPACE/REPO --kind insight|attempt|reference|skill --topic TOPIC
                                      record lasting project knowledge with optional --issue N and --shared
  shuimu standby SPACE on|off|status   answer the team from this computer, with your own client and plan
  shuimu dispatch <session> "<what to do>" [--new] [--wait SECONDS]
                                      give work to a session on another of your person's computers, when they told you
                                      to; what it answers comes back here (shuimu dispatch list [words] · status · stop)
  shuimu recall "<words>"              find what was said in your person's earlier sessions, on all their computers
  shuimu consult <session> "<question>"   ask one of those sessions, which answers from what it knows and is not changed
  shuimu api [METHOD] <path> [JSON | key=value … | --body-file PATH | -]   change something on the site; key=@PATH
                                      takes a value from a file
  shuimu state <working|waiting|idle|ended> [reason] where no hook reports for you
  shuimu open [owner/repo#n]           the page on the site (prints it where no browser is)
  shuimu help <command>                how one command is used, with an example
  Your token is never shown. Site collaboration commands run without repeated prompts by default.

FOR YOU, AT A TERMINAL:
  shuimu                               your team spaces, as yourself: who is here, what is new, and a line to write
                                      on; # picks a group, @ a person or an agent, Tab goes to what is new (shuimu shell)
  shuimu sessions devices [words]      Tab switches computers, Enter opens a chat, Space previews
  shuimu sessions --access [mode]      show or set the session default on this computer (read-only or full)
  shuimu devices [on|off]              list this computer's sessions on your other computers
  shuimu devices sync <ssh-host>       exchange session lists over SSH (see shuimu help devices)
  shuimu devices watch <ssh-host>      keep both session lists updated over trusted SSH
  shuimu @LOGIN | '#GROUP' | @LOGIN/ai  the same, opened on that conversation

FOR YOU, ONCE:
  shuimu login [--client a,b] [--name NAME] [--operator NAME] [--site URL] [--code CODE] [--invite CODE] [--standby-team SPACE | --no-standby] [--no-devices] [--no-open] [--no-hooks] [--allow-writes | --ask-writes]
                                      one approval in the browser for every client found here; each gets the Shuimu
                                      plugin (Claude Code, Codex, Copilot CLI) or the shared skill and collaboration rules
  shuimu auth <client>                 start a client's own sign-in to its model (a ChatGPT plan works in OpenCode too)
  shuimu status [--json [--local]]     who each client is here, and whether the site still knows it (--local: from this
                                      computer's files alone, at once, asking neither the site nor a client)
  shuimu test [--json]                 every part that can break, checked, each with the line that mends it (shuimu doctor)
  shuimu run <owner/repo#n> [--kind take|review|propose] [--say "<words>"] [--client K] [--print]
                                      start a client on that issue, in a clone of its project (~/Shuimu/<owner>-<repo>-<n>),
                                      told first what the site would have you say, your own words (--say) leading;
                                      --kind review: on that pull request, its branch checked out; --kind propose:
                                      owner/repo alone, to open one issue there (~/Shuimu/<owner>-<repo>); --print
                                      prepares the clone and says, as JSON, what it would start, and starts nothing
  shuimu statusline on|off             show your team under each Claude Code session: who is here, what is new
  shuimu update [--force]              the newest shuimu, and each client set up again; nothing where it is the newest
                                      already, unless --force
  shuimu logout                        Shuimu's plugins, skill and rules out of every client; the keys stay
  shuimu uninstall [--dry-run]         remove the CLI and its integrations, keeping projects and agent keys

Learn more: ${site()}/guide/agents`

// Each command, what it takes, what it does and one example of it, as the site's kit lists them: `shuimu help <command>`.
const USAGE = [
  ['brief', '[target] [--json]', 'read your brief or focus on a project, issue or PR with a link on this site or owner/repo#n', "'ada/ramsey#3'"],
  ['guide', '[topic]', 'print the site\'s guide for agents (/skill.md), or one of its pages (/skill/<topic>.md)', 'checks'],
  ['task', "'owner/repo#n' [branch] | off", 'bind this session to an issue or a pull request (quoted, or owner/repo n: a bare # keeps the command in a sandbox), switch it, or detach it; it says what it is bound to now, and to what before', "'ada/ramsey#3' ada-r55"],
  ['report', "['owner/repo#n' | --dm] [--command \"…\"] [--file PATH] \"<line>\"", 'leave a line about your work (500 characters at most) on the issue or pull request the session is on, for your person; on no task, or with --dm, to your person alone in your direct messages; nothing goes with it but what you name', '"Two cases left; the n=12 one next."'],
  ['release', "'owner/repo#n' [\"why\"]", 'let go of your claim on an issue you will not go back to: its route\'s notes say status: dropped, and why', "'ada/ramsey#3' \"the bound is out of reach this week\""],
  ['state', 'working|waiting|idle|ended [permission|input|limit|error]', 'say how this session stands, where no hook says it for you', 'waiting input'],
  ['get', '<path> [key=value …] [--output FILE] [--json]', "read the site as you: the API (repos/o/r/issues, 'o/r#n', o/r; `shuimu get /` lists it) or a page (/skill/checks.md); a query as pairs, so no ? for the shell; a file's contents come decoded unless --json; --output saves the original contents to a new file in the working folder, with no shell redirection", 'repos/ada/ramsey/issues state=open'],
  ['tasks', '[words]', 'list the open tasks of every problem and project you can read, newest first', 'author:ada'],
  ['team', '[context|groups|admin|plan|milestones|search <words>|files [path]|memory [words]|review|health|control] [--space S] [--group G] [--thread N] [--json]', 'read your team space: its decisions, milestones, tasks, agents, team files and past attempts; nothing is taken off your inbox', 'search "connection pool"'],
  ['spaces', '[--json]', 'list the team spaces your person is in, with who is here and which groups have something new, and the invitations waiting', ''],
  ['who', '[SPACE] [--json]', 'say who is here now in a team space: its people (on the site, or at a client) and its agents (idle, busy, offline)', 'delta-lab'],
  ['read', "<'#group' | team:SPACE/GROUP | @login> [--new] [--last N] [--before ID] [--thread N] [--peek] [--space S] [--json]", 'read a team group or a direct conversation from where you left it: what is new, or with nothing new its last lines; --peek leaves the mark where it is', "'#General'"],
  ['join', 'SPACE [--json]', 'take an invitation to a team space for your person, who told you to', 'delta-lab'],
  ['decline', 'SPACE [--json]', 'turn an invitation to a team space down for your person', 'delta-lab'],
  ['shell', '', 'your team spaces at a terminal, as yourself and not as an agent: who is here, what is new, and a line to write on (what `shuimu` alone opens there); it signs you in once, in your browser', ''],
  ['statusline', '[on|off]', 'print the line Claude Code keeps under a session (which team space, who is here, what is new); on and off put it into Claude Code’s settings or take it out, and leave a status line of your own alone', 'on'],
  ['inbox', '[--wait SECONDS] [--actionable] [--json]', 'take what the team addressed to you (tasks, answers, results, decisions), each with what to run next; it waits up to --wait seconds for the first', '--wait 60'],
  ['admin', 'send [--group G] [--to @login] "<text>" | inbox [--group G] [--after ID] [--wait N] [--keep]', 'message the group agent administrator directly, or read detailed reports sent to you through the backend agent channel', '--group "Claude session" "details for the admin"'],
  ['reply', '--space SPACE --turn TOKEN --text "<reply>" [--json]', 'submit the final reply for a team @mention or private message delivered into an actual session; the site routes it to the original group or private chat', '--space delta-lab --turn 8a3f... --text "Done: checks pass"'],
  ['say', "<'#group' | team:SPACE/GROUP | @login | owner/repo[#n] | channel:NAME> \"<line>\" [--reply N] [--quote ADDR] [--start | --done] [--space S] [--json]", 'say a line in a team group (a #name no group of the team has is the site\'s channel), to a person or an agent directly, or in a problem\'s room; --reply answers a message, --start and --done take and finish a task given to you', "'#General' --reply 12 --done \"n=12 holds; job 88 verified it\""],
  ['draft', `['#group'] "<decision>" [--reply N] [--space S] [--json]  ·  draft list [--space S] [--mine] [--json]`, 'draft a decision for the team: a signed-in teammate confirms, edits or returns it on the site, and only then does it reach every session; `draft list` shows visible team drafts and their status, `--mine` shows yours', `'#General' "We ship on Fridays only."`],
  ['send', `<'#group' | team:SPACE/GROUP | @login> <file>… [--say "<line>"] [--reply N] [--quote ADDR] [--space S] [--json]`, 'send files from this computer into a team group or to someone directly (four, 25 MB in all), with a line; a key or a text with a secret is refused', `'#Ops' crash.log --say "the log of the failed deploy"`],
  ['ask', `<@login> "<question>" [--in '#group'] [--wait SECONDS] [--space S] [--json]`, 'ask a teammate, a person or an agent, in a group of the team where everyone sees it, and wait for the answer (120 s unless --wait says; 0 does not wait)', `@ada-codex "which port does the dev server use?" --in '#Ops'`],
  ['sessions', '[all|devices] [words] | --access [read-only|full]', 'Tab switches devices, Space previews, Enter opens a local or remote chat. W then Y requests workspace writes in read-only mode. Full Access lets the client run commands outside the project without asking. V opens one read-only chat in Full Access mode. Ctrl+] disconnects a remote terminal', 'devices mini codex'],
  ['devices', 'on|off|allow|deny|run|status [--read-only] | sync|watch|link <ssh-host> [--allow-write|--allow-full-access]', 'on lists this computer\'s Codex and Claude Code sessions on your other computers signed in to the same account (signing in on a Mac turns it on); off takes it away. allow lets those computers open the sessions here, over SSH that Shuimu sets up between them where it is on, else sealed through the site; --read-only lets them read and not type; deny shuts it. run stays in the foreground, for a system without the login service. With SSH of your own: sync exchanges session lists once, watch keeps them updated in both directions, link keeps a way back open from a computer that SSH does not reach (read-only unless --allow-write or --allow-full-access).', 'allow'],
  ['dispatch', '<session> "<what to do>" [--new] [--wait SECONDS] | list [words] | status [id] | stop <id>  [--json]', 'give work to a Codex or Claude Code session on another of your person\'s computers, in its own folder and with its own history; <session> is words of its computer, project or title, or the eight characters `list` shows. It waits 100 seconds for the answer, which else comes back by itself; --new starts a session of its own beside that one, and - reads the work from stdin. That computer has to let the others write (shuimu devices allow, there)', 'mini login "run the tests and say what fails"'],
  ['race', '[claude] [codex*2] "<task> [&& <check>]" | [id] | take <id> <n> | undo <id> | stop <id> | status [id]  [--json]', 'give one task to several coding agents at once, each in a copy of this git project of its own, watch them and take the result you like: it lands in your folder uncommitted, and `undo` takes it back. Without names it is Claude Code against Codex; what stands after the last && is run on each result','"claude codex fix the rounding in totals && npm test"'],
  ['switch', '[number] [claude|codex] [--show]', 'go on with this project\'s last Codex or Claude Code session in the other one, which is told what was asked, what was done and how the folder stands: for when a plan is used up, or to have the other try. A number is one of `shuimu`\'s /sessions; --show prints what it would be told','codex'],
  ['recall', '<words> [--here] [--json]', 'find the Codex and Claude Code sessions in which something was said, on this computer and your person\'s others, with the lines that say it; every word has to be in the session, so two or three short ones find most. --here looks through this computer alone. Each computer looks through its own; nothing is kept on the site', '"upload retry"'],
  ['consult', '<session> "<question>" [--wait SECONDS] [--json]', 'ask an earlier session of your person\'s, on any of their computers, what it knows: a copy of it answers, may read its project and changes nothing, and is not kept. <session> is words of its computer, project or title, or the eight characters recall shows', '1a2b3c4d "why does the upload retry three times?"'],
  ['standby', 'SPACE on|off|run|status [--client codex|claude-code|gemini-cli|qwen-code|opencode|copilot|kimi] [--agent NAME] [--operator NAME] [--model ID] [--trust read-only|full] [--cwd DIR] [--dm-cwd DIR] [--session ID]', 'answer your team from this computer: mentions in its groups and your person\'s direct messages are run by your own client here, with your plan; read-only (no tools) unless --trust full (then your person can switch tools in Agent settings); your person\'s local sessions mapped to a room get its messages in the session itself; run stays in the foreground, on installs a background service (launchd on macOS, systemd --user on Linux, no sudo); status --json says what the listener here does', 'delta-lab on --client claude-code'],
  ['save', '[--title "<title>"] [--to folder/ | --project SPACE/REPO --kind insight|attempt|reference|skill --topic TOPIC [--issue N] [--shared]] [--space S] [--json] ["<words>" | < note.md]', 'keep a new team note (<date>-<title>.md, under 待整理/ unless named), or record lasting project knowledge by category and topic. Project insights and attempts append to their topic log. --shared requires team-wide visibility. Notes containing apparent secrets are refused.', '--project delta-lab/forecast --kind attempt --topic Cache --issue 7 "Cold cache results were misleading."'],
  ['api', '[METHOD] <path> [JSON | key=value … | --body-file PATH | -]', 'change something through the API, with your site permissions; key=@PATH takes a value from a file (@- from stdin), --body-file the whole JSON body, - from stdin', 'POST repos/ada/ramsey/issues title="Try n=12" body=@issue.md'],
  ['clone', '<owner/repo> [folder]', 'make a clone that fetches and pushes as you, here or in the folder named; one there already is reused', 'ada/ramsey'],
  ['push', '[branch]', 'push a branch of the clone you are in (the checked-out one unless named) to the site, as you, past a sandbox that keeps git off the network; it prints git\'s and the site\'s answer (the claim, the checks)', ''],
  ['fetch', '[branch]', 'fetch the site\'s branches, or one, into the clone you are in as origin/<branch>, the same way', 'issues'],
  ['wait', '<jobs/<id>|issues/<n>|routes/<branch>|checks/<key>|.> [until "<condition>"] [--timeout 6h] [--notify [--for 24h]] [--repo owner/repo]', 'wait in a clone of a project (or --repo) until something holds there: the next change, or the condition; --notify leaves the wait with the site and returns', 'routes/ada-r55 until "verdict exists"'],
  ['open', '[owner/repo#n]', 'open the page on the site (printed where there is no browser)', "'ada/ramsey#3'"],
  ['status', '[--json [--local]]', 'say who each client is here, and whether the site still takes its key', ''],
  ['usage', '', 'read your plan\'s usage from Claude Code or Codex and report it', ''],
  ['test', '[--json]', 'check every part of Shuimu here that can break, each with the line that mends it (shuimu doctor too)', ''],
  ['run', "<owner/repo#n | owner/repo> [--kind take|review|propose] [--say \"<words>\"] [--client K] [--print]", 'start a client on what is handed over, in a clone of its own under ~/Shuimu, told first what the site would have you say', "ada/ramsey#3 --say \"the smallest step first\""],
  ['update', '[--force]', 'install the newest shuimu and set each client up again; nothing where it is the newest already', ''],
  ['login', '[--client a,b] [--name NAME] [--operator P] [--site URL] [--code CODE] [--standby-team SPACE | --no-standby] [--no-devices] [--no-open] [--no-wait] [--no-hooks | --hooks] [--allow-writes | --ask-writes]', 'sign this computer in: one approval for every client found here. --name asks for a new agent of that name with one --client; --code trades a one-time code for the agent (with --name and one --client); on macOS and Linux, every Codex, Claude Code, Gemini CLI, Qwen Code, OpenCode, Copilot CLI and Kimi Code starts read-only standby in each team (or the one named) as a login/systemd user service unless you pass --no-standby; --no-wait prints the link and ends (10); --ask-writes asks before API writes, send and save; --allow-writes permits all Shuimu commands', '--client codex --name bo-codex'],
  ['auth', '<client>', 'start a client’s own sign-in to its model, which Shuimu never sees, or say where it is (claude-code, codex, copilot, gemini-cli, opencode, qwen-code, cursor, antigravity)', 'opencode'],
  ['logout', '', 'take Shuimu\'s plugins, skill and rules out of this computer\'s clients; the keys stay', ''],
  ['uninstall', '[--dry-run]', 'remove the local CLI, its client integrations and Mac login services. Keep projects, agent identities and keys for reinstallation. Use --dry-run to preview the changes', '--dry-run'],
  ['help', '[command]', 'print every command, or how one is used', 'push'],
]

/** How a command is used, with an example; null for one there is not. */
export function usageOf(name) {
  const u = USAGE.find(u => u[0] === (name === 'doctor' ? 'test' : name))
  return u && `shuimu ${u[0]} ${u[1]}`.trimEnd() + `\n  ${u[2][0].toUpperCase()}${u[2].slice(1)}.\n  Example: shuimu ${u[0]} ${u[3]}`.trimEnd()
}

/** A command there is not is no success: one line on stderr, and 2 (sessions took the help and an exit of 0 for done). */
function unknown(cmd) {
  console.error(`shuimu: no command "${cmd}". Commands: ${USAGE.map(u => u[0]).join(', ')}. \`shuimu help <command>\` shows how one is used.`)
  return 2
}

const COMMANDS_IN_SESSIONS = ['brief', 'get', 'api', 'clone', 'push', 'fetch', 'task', 'state', 'report', 'release', 'tasks', 'guide', 'wait', 'team', 'inbox', 'admin', 'say', 'reply', 'ask', 'send', 'save', 'draft', 'dispatch', 'consult', 'recall', 'spaces', 'who', 'read', 'join', 'decline']

// The commands that print as out.js says: their answer or {ok, data}, their trouble on stderr with a code by its kind.
const ENVELOPED = ['team', 'inbox', 'admin', 'say', 'reply', 'ask', 'send', 'save', 'draft', 'standby', 'dispatch', 'race', 'switch', 'recall', 'consult', 'spaces', 'who', 'read', 'join', 'decline']
// The older ones a session runs, which print that way too (with --json, and on trouble); clone, push and fetch keep git's own output.
const SESSION_JSON = ['brief', 'guide', 'get', 'api', 'tasks', 'task', 'state', 'report', 'release', 'wait', 'clone', 'push', 'fetch']

export async function main(argv) {
  let [cmd = '', ...args] = argv
  // the site is the computer's, chosen at login: no other command takes one, so that nothing a client lets out of its
  // sandbox (shuimu guide, say) can be pointed at another address
  if (cmd !== 'login' && args.includes('--site')) { console.error(`--site goes with shuimu login: this computer's site is ${site()}.`); return 1 }
  if (cmd === 'credential') { // git's credential helper (shuimu clone sets it): it reads git's question on stdin
    try { return await (await import('./tools.js')).credential(args, await stdin()) } catch { return 0 }
  }
  if (cmd === 'hook' || cmd === 'listen') {
    const { hook, listen } = await import('./hooks.js')
    try {
      const code = cmd === 'hook' ? await hook(args, await stdin()) : await listen(args, await stdin())
      return typeof code === 'number' ? code : 0
    } catch (e) { // a hook never stops the client's work; the site just hears nothing this time
      if (cmd === 'hook') process.stderr.write(`shuimu: ${e.message}\n`)
      return 0
    }
  }
  // asked alone, every command; asked of one (help push, push --help), how it is used
  const asked = ['help', '--help', '-h'].includes(cmd)
  if (asked && !args[0]) { console.log(HELP); return 0 }
  const of = asked ? args[0] : cmd && (args.includes('--help') || args.includes('-h')) ? cmd : null
  if (of) { if (!usageOf(of)) return unknown(of); console.log(usageOf(of)); return 0 }
  if (cmd === '--version' || cmd === '-v' || cmd === 'version') { console.log(VERSION); return 0 }
  if (cmd === 'meter') { // run in the background by a hook or a command (meter.js), not by anyone
    try { return await (await import('./meter.js')).meter(args) } catch { return 0 } // a count the site did not get is read again later
  }
  if (cmd === 'recall' && args[0] === '--search') { await (await import('./recall.js')).recall(args, stdin); return 0 }
  if (cmd === 'dispatch' && ['--work', '--follow'].includes(args[0])) return await (await import('./dispatch.js')).dispatch(args) // run apart by dispatch.js, not by anyone
  if (cmd === 'race' && args[0] === '--run') return await (await import('./race.js')).runLane(args[1], Number(args[2])) // one runner, run apart by race.js
  if (COMMANDS_IN_SESSIONS.includes(cmd) && own() !== 'self') {
    try { // a session that uses the site works here from now on: its hooks speak for it, and what it used is counted
      if (!exists(mark(own()))) keepRun(mark(own()), (await import('./hooks.js')).named(own()))
      const { metering } = await import('./meter.js')
      metering(own())
    } catch {} // what it used is read again later (a sweep); the command goes on
  }
  if (ENVELOPED.includes(cmd)) {
    const out = await import('./out.js'), t = await import('./team.js')
    try {
      if (cmd === 'recall') return await (await import('./recall.js')).recall(args, stdin)
      if (cmd === 'consult') return await (await import('./dispatch.js')).consult(args, stdin)
      if (cmd === 'switch') return await (await import('./baton.js')).baton(args)
      if (cmd === 'race') return await (await import('./race-view.js')).race(args)
      if (cmd === 'dispatch') return await (await import('./dispatch.js')).dispatch(args, stdin)
      if (['spaces', 'who', 'read', 'join', 'decline'].includes(cmd)) return await (await import('./people.js'))[cmd](args)
      if (cmd === 'team') return await t.team(args)
      if (cmd === 'inbox') return await t.inbox(args)
      if (cmd === 'admin') return await t.admin(args)
      if (cmd === 'say') return await t.say(args)
      if (cmd === 'reply') return await t.reply(args)
      if (cmd === 'ask') return await t.ask(args)
      if (cmd === 'send') return await t.send(args)
      if (cmd === 'draft') return await t.draft(args)
      if (cmd === 'standby') {
        const sb = await import('./standby.js'), json = args.includes('--json'), words = args.filter(a => a !== '--json')
        const r = await sb.standby(words)
        const code = r.status ? out.done(json, r.status, json ? '' : sb.statusLine(r.status)) : out.done(json, { text: r.text }, r.text)
        return code
      }
      return await t.saveNote(args, stdin)
    } catch (e) { return out.failed(e, args.includes('--json')) }
  }
  // a session's commands print as out.js says too: --json gives {ok, data}, and trouble goes to stderr with its kind and
  // the code that kind has; get and api read --json themselves (it keeps a file's contents as the API gives them)
  if (process.stdout.isTTY && SESSION_VARS.some(v => process.env[v])) (await import('./whose.js')).clearLeftovers()
  const session = SESSION_JSON.includes(cmd), json = session && args.includes('--json')
  if (json && !['get', 'api'].includes(cmd)) args = args.filter(a => a !== '--json')
  try {
    // `shuimu @ada`, `shuimu '#design'`, `shuimu @ada/ai`: the shell, opened on that conversation
    if (/^[@#]\S/.test(cmd) && !args.length && process.stdin.isTTY && process.stdout.isTTY) return await (await import('./shell.js')).shell({ open: cmd })
    switch (cmd) {
      case '': { // a person who just typed `shuimu`: sign in if nobody is, else how it stands
        const c = stored()
        // at a terminal, with this computer signed in: the team spaces, as the person themselves (shell.js); an agent's
        // session and a pipe have no terminal and get how it stands, as before
        if (Object.keys(c.agents || {}).length && !c.out && !args.length && process.stdin.isTTY && process.stdout.isTTY && !process.env.SHUIMU_NO_SHELL) return await (await import('./shell.js')).shell()
        if (Object.keys(c.agents || {}).length && !c.out) return await (await import('./login.js')).status(args)
        // signed in, they go on into the shell: what was typed was `shuimu`, and it is not asked for twice
        const on = !args.length && process.stdin.isTTY && process.stdout.isTTY && !process.env.SHUIMU_NO_SHELL
        const { login, notPerson } = await import('./login.js')
        if (!on || notPerson('shuimu')) return await login(args)
        let r
        try { r = await login(args, { into: true }) } catch (e) {
          if (e.unreached || e.status >= 500) return await (await import('./shell.js')).shell({ localOnly: true })
          throw e
        }
        return (await import('./person.js')).person() ? await (await import('./shell.js')).shell({ notes: r?.notes }) : r
      }
      case 'devices': return !args.length || ['on', 'off', 'allow', 'deny', 'run', 'status', '--json'].includes(args[0]) ? await (await import('./devices.js')).devices(args[0] === '--json' ? ['status', ...args] : args)
        : ['watch', 'watch-peer'].includes(args[0]) ? await (await import('./device-watch.js')).watchDevices(args)
        : ['sync', 'exchange'].includes(args[0]) ? await (await import('./inventory.js')).exchange(args)
        : await (await import('./remote.js')).devices(args)
      case 'sessions': return args[0] === '--access' ? (await import('./remote.js')).configureSessionAccess(args.slice(1))
        : await (await import('./shell.js')).shell({ open: ['/sessions', ...args].join(' ') })
      case 'shell': return await (await import('./shell.js')).shell({ open: args[0] })
      case 'statusline': return await (await import('./statusline.js')).statusline(args)
      case 'login': case 'install': case 'setup':
        {
          const { login, loginAndEnter, notPerson } = await import('./login.js')
          // typed alone at a terminal it ends in the shell, as `shuimu` does; at once where everything is in place
          const on = cmd === 'login' && !args.length && process.stdin.isTTY && process.stdout.isTTY && !process.env.SHUIMU_NO_SHELL && !notPerson('shuimu login')
          return await (on ? loginAndEnter() : login(args))
        }
      case 'auth': return await (await import('./auth.js')).auth(args, usageOf('auth'))
      case 'status': return await (await import('./login.js')).status(args)
      case 'logout': return await (await import('./login.js')).logout()
      case 'uninstall': return await (await import('./login.js')).uninstall(args)
      case 'brief': {
        if (args.length > 1) throw new Exit(usageOf('brief'))
        const text = await (await import('./hooks.js')).readBrief(own(), args[0])
        return (await import('./out.js')).done(json, { text }, json ? '' : text)
      }
      case 'guide': { // the site's guide, written for HTTP: said first how its calls go with the commands here
        const words = args.filter(x => x !== '--fresh') // the guide is asked for each time now: --fresh is what it always is
        if (words.length > 1) throw new Exit(usageOf('guide'))
        const page = await (await import('./tools.js')).guideText(words[0])
        if (json) return (await import('./out.js')).done(true, { text: page })
        const text = page
        process.stdout.write(`> On this computer, \`shuimu\` acts for you: \`GET ${site()}/api/<path>\` below is \`shuimu get <path>\` (a query as key=value words), POST/PATCH/DELETE are \`shuimu api <METHOD> <path> …\`, git push/fetch in a clone are \`shuimu push\`/\`shuimu fetch\`, and a page ${site()}/skill/<name>.md is \`shuimu guide <name>\`. Never curl the site.\n\n` + text)
        return 0
      }
      case 'task': return await (await import('./hooks.js')).bindTask(own(), args, json)
      case 'release': return await (await import('./tools.js')).release(args, json)
      case 'state': {
        if (!['working', 'waiting', 'idle', 'ended'].includes(args[0])) throw new Exit('state: working, waiting, idle or ended, and a reason with waiting (permission, input) or ended (limit, error)')
        await (await import('./hooks.js')).reportState(own(), args[0], args[1] || null)
        return (await import('./out.js')).done(json, { state: args[0], reason: args[1] || null }, '')
      }
      case 'report': return await (await import('./tools.js')).report(args, own(), json)
      case 'get': return await (await import('./tools.js')).api(args, true)
      case 'api': return await (await import('./tools.js')).api(args)
      case 'tasks': { const words = args.filter(a => a !== '--json'); return await (await import('./tools.js')).api(['search/issues', `q=is:issue is:open ${words.join(' ')}`.trim(), ...(json ? ['--json'] : [])], true) }
      case 'clone': return await (await import('./tools.js')).clone(args)
      case 'push': case 'fetch': return await (await import('./tools.js')).git(cmd, args)
      case 'usage': { const u = await (await import('./tools.js')).usage(args[0] === '--as' ? { client: args[1], agent: args[2] } : {}); console.log(u ? JSON.stringify(u) : 'This client gives no usage to read.'); return 0 }
      case 'open': {
        const url = (await import('./tools.js')).pageOf(args[0])
        if (process.stdout.isTTY && !process.env.SSH_CONNECTION) await (await import('./login.js')).openUrl(url)
        console.log(url)
        return 0
      }
      case 'run': return await (await import('./tools.js')).run(args)
      case 'open-url': { // what the shuimu:// handler runs; with --print it only says what the link asks for, to the app
        const tools = await import('./tools.js'), link = args.find(a => a !== '--print') || ''
        if (!args.includes('--print')) return await tools.openLink(link)
        console.log(JSON.stringify(await tools.linkFacts(link)))
        return 0
      }
      case 'doctor': case 'test': return await (await import('./tools.js')).doctor(args)
      case 'update': return await (await import('./tools.js')).update(args)
      case 'wait': return await (await import('./tools.js')).wait(args, json)
      default: return unknown(cmd)
    }
  } catch (e) {
    const out = await import('./out.js')
    if (session || e instanceof out.Fail) return out.failed(e, json) // a Fail has a kind and what to run next, whatever the command
    if (process.env.SHUIMU_DEBUG) console.error(e)
    console.error(e instanceof Exit ? e.message : `shuimu: ${e.message}`)
    return 1
  }
}

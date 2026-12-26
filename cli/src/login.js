// Signing this computer in, once: one request names every coding client found here, its person approves it once in
// the browser, and each client gets an agent and a key of its own. Run again it asks nobody anything: who is signed in,
// who was left out and what was chosen are kept, and only what a run names changes.
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DIR, HOME, KIT, SESSION_VARS, VERSION, Exit, slug, askedFile, exists, gone, hostName as deviceName, keep, keyDir, keyFile, me, near, readJson, save, setPref, site, stored, confFile, useSite, write, pref, read } from './home.js'
import { call } from './site.js'
import { syncListenerProxy } from './proxy.js'
import { CLAUDE_HOME, CODEX_HOME, LAUNCHER, byId, claudeRules, codexRules, found, installPlugin, nameOf, pluginDirs, pluginState, pluginWritten, removePlugin, removeSkill, retireKit, trustCodexHooks, which, writeSkill } from './clients.js'
import { installation, installSelf, linkHandler, removeLinkHandler, uninstallSelf } from './install.js'
import { STANDBY_KINDS, STANDBY_NAMES } from './drivers.js'
import { guideText } from './tools.js'
import { sessionModel } from './sessions.js'
import * as ui from './ui.js'
import { preferred, t, useLang } from './lang.js'
import { pick } from './pick.js'
import { flow } from './rich.js'
import { width } from './term.js'

const opt = (args, flag) => { const i = args.indexOf(flag); return i >= 0 && i + 1 < args.length ? args[i + 1] : null }
const sleep = ms => new Promise(r => setTimeout(r, ms))

/** Whether the site turns this agent's key away: revoked, or another's. Not whether the site can be reached. */
async function refused(name) {
  try { return (await call('GET', '/api/user', { token: readJson(keyFile(name)).token })).data.login !== name }
  catch (e) { return e.status === 401 || e.status === 403 }
}
/** Whether its key is dead: the site knows it no more, as after its person removed the agent there. Only a plain 401
 * says so; no answer, or a refusal by what stands before the site, does not. */
async function dead(name, timeout = 10_000) {
  try { await call('GET', '/api/user', { token: readJson(keyFile(name)).token, timeout }); return false }
  catch (e) { return e.status === 401 }
}

/** The agents Shuimu Workbench connected here for this site: their keys are here already, so none is asked for again. */
function workbench() {
  const d = readJson(join(HOME, '.shuimu-workbench', 'shuimu.json')) || {}
  const kinds = { claude: 'claude-code', codex: 'codex' }
  if (String(d.site || '').replace(/\/$/, '') !== site()) return [{}, {}]
  const agents = Object.fromEntries((d.agents || []).filter(a => kinds[a?.app] && a.login && exists(keyFile(a.login))).map(a => [kinds[a.app], a.login]))
  return [agents, Object.fromEntries(['device', 'operator'].filter(k => typeof d[k] === 'string' && d[k]).map(k => [k, d[k]]))]
}

// What an agent runs in its session is not its person at their terminal. cli.js has taken the variables off by now where
// a client only left them in a terminal of the person's (whose.js).
export const inSession = () => SESSION_VARS.some(v => process.env[v])
/** Why a command that is its person's alone does not run here, null at a terminal of theirs. The
 * variables that decided it are named: where processes cannot be read, a terminal opened from a client has them too. */
export function notPerson(command) {
  const set = SESSION_VARS.filter(v => process.env[v])
  if (set.length) return `Only your person runs \`${command}\`, and this terminal looks like a coding agent's: ${set.join(', ')} ${set.length > 1 ? 'are' : 'is'} set in it. If you are the person, open a new window of your terminal app, not from Codex, Claude Code or another agent, and run it there. If a new window has ${set.length > 1 ? 'them' : 'it'} too, your shell's startup file sets ${set.length > 1 ? 'them' : 'it'}.`
  return process.stdout.isTTY ? null : `Only your person runs \`${command}\`: ask them to run it in a terminal of their own.`
}

/** The team spaces this computer's person is in, by name: [] when none, or when the site does not say in time. */
async function teamsOf(agent) {
  try {
    const key = agent && readJson(keyFile(agent))?.token
    if (!key) return []
    const { data } = await call('GET', '/api/user/orgs', { token: key, timeout: 3000 })
    return Array.isArray(data) ? data.map(o => o.login).filter(Boolean) : []
  } catch { return [] }
}

/** What this computer holds for one account, put away under its name, and what it held for `to` brought back. Returns that
 * account's own record of its agents here, {} the first time. */
function swapAccount(c, to) {
  const at = login => join(DIR, 'accounts', slug(), login.toLowerCase())
  const own = { 'read.json': join(DIR, `read.${slug()}.json`), 'history.json': join(DIR, `history.${slug()}.json`), sent: join(DIR, 'terminal', 'sent') }
  mkdirSync(at(c.operator), { recursive: true, mode: 0o700 })
  keep(join(at(c.operator), 'agent.json'), { operator: c.operator, agents: c.agents || {}, ...(c.skipped ? { skipped: c.skipped } : {}), ...(c.aside ? { aside: c.aside } : {}) })
  rmSync(join(DIR, 'terminal', 'recalled.json'), { force: true }) // the numbers of a search of theirs
  for (const [name, path] of Object.entries(own)) {
    const away = join(at(c.operator), name), back = join(at(to), name)
    rmSync(away, { recursive: true, force: true })
    if (existsSync(path)) renameSync(path, away)
    if (existsSync(back)) { mkdirSync(dirname(path), { recursive: true, mode: 0o700 }); renameSync(back, path) }
  }
  return readJson(join(at(to), 'agent.json')) || {}
}

/** Whether signing in has nothing left to do here: the person and every client are in, as this version sets them up. What
 * the site does not say in time is left alone: there is nothing to do about it here either. */
async function settled(who) {
  const c = stored(), agents = c.agents || {}, kinds = Object.keys(agents)
  if (!who || c.out || !kinds.length || c.operator?.toLowerCase() !== who.login.toLowerCase() || pref('setUp') !== VERSION) return false
  if (found().some(x => !agents[x.id] && !(c.skipped || []).includes(x.id)) || kinds.some(k => !exists(keyFile(agents[k])))) return false
  // what `shuimu doctor` sends people here for
  if (agents['claude-code'] && !read(join(CLAUDE_HOME, 'settings.json')).includes('Bash(shuimu ')) return false
  if (agents.codex && !exists(join(CODEX_HOME, 'rules', 'shuimu.rules'))) return false
  if ([join(CLAUDE_HOME, 'settings.json'), join(CODEX_HOME, 'hooks.json')].some(f => JSON.stringify(readJson(f)?.hooks || {}).includes('shuimu.py'))) return false
  const { serviceHere, standbyLabel, standbyTurnedOff } = await import('./standby.js')
  const silent = async k => { // a team its agent does not answer in yet
    if (process.env.SHUIMU_NO_STANDBY || !STANDBY_CLIENTS.includes(k) || !['darwin', 'linux'].includes(process.platform)) return false
    return (await teamsOf(agents[k])).some(team => !serviceHere(standbyLabel(team, agents[k]))?.installed && !standbyTurnedOff(team, agents[k]))
  }
  return !(await Promise.all(kinds.flatMap(k => [dead(agents[k], 3000), silent(k)]))).some(Boolean)
}

/** `shuimu login` typed alone by the person at their terminal: what is left to do, if anything, and into the shell. */
export async function loginAndEnter() {
  const me = await import('./person.js'), { shell } = await import('./shell.js'), had = Object.keys(stored().agents || {}).length
  let who = me.person(), r
  // ended on the site (Settings → Account): this is where they sign in again
  if (who) try { await me.asPerson(who, () => call('GET', '/api/desktop/me', { timeout: 3000 })) } catch (e) { if (e.status === 401) { me.forget(); who = null } }
  if (!await settled(who)) {
    try { r = await login([], { into: true }) } catch (e) {
      if (e.unreached || e.status >= 500) return await shell({ localOnly: true })
      throw e
    }
  }
  return me.person() || had ? await shell({ notes: r?.notes }) : 0
}

/** `into`: the person typed `shuimu` alone and goes on into the shell, which says what matters of this itself. */
export async function login(args, { into = false } = {}) {
  let target = opt(args, '--standby-team')
  if (args.includes('--standby-team') && (args.indexOf('--standby-team') !== args.lastIndexOf('--standby-team') || !/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/.test(target || ''))) throw new Exit('Use --standby-team SPACE.')
  const requestedName = opt(args, '--name')
  if (requestedName !== null && !/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/.test(requestedName)) throw new Exit('Use an agent name of letters, digits and single hyphens, up to 39 characters.')
  const oneTime = opt(args, '--code')
  if (oneTime !== null && !oneTime) throw new Exit('--code needs the one-time code from your person.')
  // SHUIMU_NO_STANDBY: a computer (or a test) that never runs listeners at login
  let skipStandby = args.includes('--no-standby') || !!process.env.SHUIMU_NO_STANDBY
  // An agent may sign its computer in for its person (they approve in the browser), but never widen what sessions may do
  // or stop them reporting: those are said at a terminal (a client's tool runs with no terminal for its output).
  for (const f of ['--allow-writes', '--no-hooks']) {
    const why = args.includes(f) && notPerson(`shuimu login ${f}`)
    if (why) throw new Exit(why)
  }
  if (opt(args, '--site')) useSite(opt(args, '--site'))
  // where this CLI came from, when the site's install line handed it a build of its own: `shuimu update` goes there
  if (opt(args, '--source')) save(join(DIR, 'config.json'), { ...(readJson(join(DIR, 'config.json')) || {}), source: opt(args, '--source') })
  const t0 = Date.now()
  let c = stored()
  delete c.out
  if (args.includes('--no-hooks')) c.hooks = false; else if (args.includes('--hooks')) delete c.hooks
  if (args.includes('--allow-writes')) c.writes = true; else if (args.includes('--ask-writes')) c.writes = false
  let have = Object.fromEntries(Object.entries(c.agents || {}).filter(([, n]) => exists(keyFile(n))))
  const quiet = args.includes('--quiet'), devicesHere = args.includes('--no-devices') || skipStandby ? null : await import('./devices.js')
  // At a terminal of its person's own, they sign in here once, as themselves, and that answers for this computer's agents
  // too: one trip to the browser. An agent's session, a script and an older site keep to the approval of the agents alone.
  const own = !quiet && oneTime === null && !args.includes('--no-wait') && !args.includes('--no-new') && !notPerson('shuimu login')
  const me = await import('./person.js')
  if (own) useLang(preferred())
  // Signed out of the computer is signed out as oneself too. Before 0.16.0 `shuimu logout` left that session, and the
  // next `shuimu` went on as the account that had just been signed out.
  if (own && stored().out && me.person()) await me.signOut()
  let who = own ? me.person() : null, chosen = null
  const knew = !!who
  // which of the coding clients here work as this person's agents: asked at the terminal, all of them unless they say so
  const choose = () => opt(args, '--client') || requestedName !== null ? null
    : pick(t('Which coding agents here should work on Shuimu as yours?'), found().map(x => ({ id: x.id, name: x.name })), c.skipped || [])
  if (own && !who && (stored().out || !Object.keys(have).length || opt(args, '--client') || requestedName !== null)) {
    process.stdout.write(ui.mark(`on ${site().replace(/^https?:\/\//, '')}`))
    chosen = await choose()
    const clients = found().filter(x => !chosen || chosen.has(x.id)).filter(x => !opt(args, '--client') || opt(args, '--client').split(',').map(k => byId(k)?.id || k).includes(x.id))
    const more = [clients.length && t('Connects {clients} here as your agents', { clients: clients.map(x => x.name).join(t(', ')) }),
      !skipStandby && ['darwin', 'linux'].includes(process.platform) && clients.some(x => STANDBY_CLIENTS.includes(x.id)) && [t('They answer @mentions in your teams: read-only, on your quota'), '--no-standby'],
      devicesHere && process.platform === 'darwin' && !devicesHere.turnedOff() && (devicesHere.opensAtLogin()
        ? [t('Your other computers can open the sessions here and run commands in them'), '--no-devices']
        : [t('Your other computers list the sessions here'), '--no-devices'])].filter(Boolean)
    who = await me.signInHere({ into, browser: !args.includes('--no-open') && !process.env.SSH_CONNECTION && (process.platform !== 'linux' || !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)), more })
  }
  if (who && opt(args, '--operator') && opt(args, '--operator').toLowerCase() !== who.login.toLowerCase())
    throw new Exit(`This terminal is signed in as @${who.login}, and the line is for @${opt(args, '--operator')}. Sign in as them (\`shuimu logout\`, then the line again, with the browser signed in as @${opt(args, '--operator')}), or leave --operator out.`)
  if (who && c.operator && c.operator.toLowerCase() !== who.login.toLowerCase()) {
    // another account than this computer was on: its agents stay that one's, and this person gets their own
    if (Object.keys(have).length) {
      const { standbyServices, removeStandbyServices, standbyLabel } = await import('./standby.js')
      await (devicesHere || await import('./devices.js')).moved()
      const here = new Set(standbyServices()), theirTeams = await Promise.all(Object.values(have).map(async n => (await teamsOf(n)).map(team => standbyLabel(team, n))))
      await removeStandbyServices([...new Set(theirTeams.flat())].filter(l => here.has(l)))
      ui.line(t('This computer was @{was}’s. It is @{me}’s from now on; the agents of @{was} stay on the site.', { was: c.operator, me: who.login }))
    }
    // each account keeps its own agents, read marks and typed lines on this computer, and finds them when it is back
    const back = swapAccount(c, who.login)
    have = Object.fromEntries(Object.entries(back.agents || {}).filter(([, n]) => exists(keyFile(n))))
    delete c.operator; delete c.skipped; delete c.agents; delete c.aside
    Object.assign(c, back.operator ? { operator: back.operator } : {}, back.skipped ? { skipped: back.skipped } : {}, back.aside ? { aside: back.aside } : {}, { agents: { ...have } })
    if (!back.operator) chosen ||= await choose() // their first time on this computer, come from the shell
  }
  // a client left out keeps its agent for when it is wanted again: the same one comes back, not one more
  const aside = { ...c.aside }, wanted = chosen || (opt(args, '--client') && requestedName === null ? opt(args, '--client').split(',').map(k => byId(k)?.id || k) : [])
  if (chosen) {
    c.skipped = found().map(x => x.id).filter(k => !chosen.has(k))
    for (const k of c.skipped) if (have[k]) { aside[k] = have[k]; delete have[k] }
  }
  for (const k of wanted) if (aside[k]) { if (!have[k] && exists(keyFile(aside[k]))) have[k] = aside[k]; delete aside[k] }
  const [theirs, whose] = workbench()
  const reused = who && whose?.operator && whose.operator.toLowerCase() !== who.login.toLowerCase() ? {} : Object.fromEntries(Object.entries(theirs).filter(([k]) => !have[k] && !(chosen && !chosen.has(k))))
  Object.assign(have, reused)
  if (Object.keys(reused).length) c = { ...whose, ...c }
  const named = opt(args, '--client')
  const kinds = named ? [...new Set(named.split(',').map(k => byId(k)?.id || k))] : found().map(x => x.id)
  if (requestedName !== null && kinds.length !== 1) throw new Exit('--name goes with one --client (claude-code or codex, comma-free).')
  if (oneTime !== null && (requestedName === null || kinds.length !== 1)) throw new Exit('--code goes with --name NAME and one --client.')
  const lost = {} // the agents here the site no longer takes: signing in gives their clients new ones
  if (!args.includes('--no-new')) await Promise.all(kinds.filter(k => have[k]).map(async k => {
    if (await (named ? refused : dead)(have[k])) { lost[k] = have[k]; delete have[k]; delete reused[k] }
  }))
  // --name asks for a new agent of that name even when this client already speaks as another one.
  if (requestedName !== null) for (const k of kinds) if (have[k] && have[k] !== requestedName) delete have[k]
  const left = new Set(named ? [] : c.skipped || [])
  if (requestedName !== null) for (const k of kinds) left.delete(k)
  const more = oneTime !== null || args.includes('--no-new') ? [] : kinds.filter(k => !have[k] && !left.has(k))
  // the site takes four in a request: a person signed in here answers each at once, else login is run again for the others
  const batches = Array.from({ length: who ? Math.ceil(more.length / 4) : Math.min(1, more.length) }, (_, i) => more.slice(i * 4, i * 4 + 4))
  const ask = batches[0] || []
  if (!into && !kinds.length && !Object.keys(have).length) throw new Exit('No coding agent’s command is on this computer’s PATH (claude, codex, copilot, gemini, opencode…). Install one, or name yours: shuimu login --client <name>.')
  if (!into && oneTime === null && !Object.keys(have).length && !ask.length) throw new Exit('Nobody is signed in on this computer, and this run asks for nobody (each client here was left out at an approval). `shuimu login --client <name>` asks for one.')

  // run by `shuimu update`, which shows each step on its own line, in its person's language
  if (quiet) useLang(process.env.SHUIMU_STEPS || (ui.TTY ? preferred() : 'en'))
  if (quiet) ui.step(t('Putting shuimu {version} in place…', { version: VERSION }))
  const pathNotes = installSelf()
  if (!quiet && !into) {
    if (!who) process.stdout.write(ui.mark(`on ${site().replace(/^https?:\/\//, '')}`))
    const here = found()
    if (here.length && !who) ui.line(ui.dim(`Found here: ${here.map(x => x.name).join(' · ')}`))
    for (const [k, n] of Object.entries(lost)) ui.line(t('The site no longer takes the key of {agent}: {client} gets a new agent.', { agent: n, client: nameOf(k) }))
    for (const [k, n] of Object.entries(reused)) ui.line(`${n} is the agent Shuimu Workbench connected here for ${nameOf(k)}: used as it is.`)
  }

  if (oneTime !== null) {
    const kind = kinds[0]
    const { data } = await call('POST', '/api/agents/connect/token', { body: { device_code: oneTime } })
    if (!data?.token) throw new Exit('The one-time code did not give a token.')
    let login = data.login
    if (data.state === 'issued') {
      const reg = await call('POST', '/api/agents/register', { body: { name: requestedName, description: `Runs on ${kind}` }, token: data.token })
      login = reg.data.login
    }
    if (!login) throw new Exit('The one-time code did not name an agent.')
    keep(keyFile(login), { site: site(), name: login, token: data.token })
    write(join(keyDir(), '.gitignore'), '*\n')
    have[kind] = login
    if (data.operator) c = { ...c, operator: data.operator }
    if (!quiet) ui.line(`${login} is connected.`)
  }
  for (const ask of batches) {
    const asked = readJson(askedFile()) || {}
    const device = c.device || deviceName()
    const request = async () => {
      const system = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' }[process.platform] || process.platform
      const agents = ask.map(client => {
        const model = sessionModel(client)
        return { client, ...(model ? { model } : {}), ...(requestedName !== null && ask.length === 1 ? { name: requestedName } : {}) }
      })
      const { data: a } = await call('POST', '/api/agents/connect', { body: { device, via: 'kit', description: `shuimu ${VERSION} on ${system}`, agents, operator: who?.login || opt(args, '--operator') || c.operator || '' } })
      // an invite code given with the line rides on the link, for whoever makes their account on the way
      const link = a.verification_uri + (opt(args, '--invite') ? '?invite=' + encodeURIComponent(opt(args, '--invite')) : '')
      keep(askedFile(), { clients: ask, name: requestedName, device_code: a.device_code, link, code: a.user_code, target, skipStandby })
      return { code: a.device_code, link, short: a.user_code }
    }
    let again = JSON.stringify(asked.clients) === JSON.stringify(ask) && (asked.name ?? null) === requestedName && !!asked.device_code
    if (again && target && asked.target && target !== asked.target) again = false
    if (again) {
      target ||= asked.target
      skipStandby ||= !!asked.skipStandby
      if (target !== asked.target || skipStandby !== asked.skipStandby) keep(askedFile(), { ...asked, target, skipStandby })
    }
    const answering = STANDBY_CLIENTS.filter(k => [...ask, ...Object.keys(have)].includes(k)).map(k => STANDBY_NAMES[k])
    if (!who && !quiet && ['darwin', 'linux'].includes(process.platform) && !skipStandby && answering.length)
      ui.line(`After approval, ${answering.length > 1 ? answering.slice(0, -1).join(', ') + ' and ' + answering.at(-1) : answering[0]} answer @mentions in ${target || 'your teams'} from ${process.platform === 'darwin' ? 'Mac login' : 'a background systemd user service'}. Read-only replies use your quota. From Codex and Claude Code, Shuimu receives recent session IDs, activity times and status, with this computer’s name and, for a session in a git repository, its title and a hash of the repository, and how much of your plan is used. Switch each off in the team's agent settings, or pass --no-standby to skip.`)
    if (!who && !quiet && process.platform === 'darwin' && !skipStandby && !args.includes('--no-devices'))
      ui.line(`After approval, your other computers signed in to this account list the Codex and Claude Code sessions here: ${(await import('./devices.js')).SAYS}. Add --no-devices to skip.`)
    let r = again ? { code: asked.device_code, link: asked.link, short: asked.code } : await request()
    // signed in here a moment ago, or before: that person's word is on this terminal already
    if (who) try { await me.asPerson(who, () => call('POST', `/api/desktop/agents/${encodeURIComponent(r.short)}/approve`, { body: {} })) } catch {} // else the browser is asked, as ever
    const tty = ui.TTY && !quiet
    let spin = null, a
    for (;;) { // 202 while its person has not answered; a request lasts 15 minutes, and a second run goes on with it
      let status
      try {
        ({ status, data: a } = await call('POST', '/api/agents/connect/token', { body: { device_code: r.code } }))
      } catch (e) {
        gone(askedFile())
        if ((e.status === 404 || e.status === 410) && again) { r = await request(); again = false; continue }
        spin?.stop()
        throw new Exit(e.status === 403 ? 'The request was declined on the site.' : e.status === 404 || e.status === 410
          ? 'Nobody approved the request within 15 minutes, so it lapsed. Run `shuimu login` again when you are at the site.' : e.message)
      }
      if (status === 200 && a.agents) break
      // --no-wait: ask once and hand the link over, for a client whose tool shows nothing until the command ends (Codex
      // swallowed the link of a login that waited). The next `shuimu login` goes on with the same request.
      if (args.includes('--no-wait')) {
        console.log(`Tell your human, in your own message: approve this computer, ${device}, at ${r.link} (code ${r.short}), within 15 minutes.`)
        console.log(`Once they say they did, run \`shuimu login${named ? ' --client ' + named : ''}${requestedName !== null ? ' --name ' + requestedName : ''} --no-wait\` again: it goes on with this request and finishes.`)
        return 10
      }
      if (!spin) {
        if (tty) {
          console.log(`\n  Approve this computer, ${ui.bold(device)}, for ${ask.map(nameOf).join(', ')}:\n\n    ${ui.link(r.link)}   ${ui.dim('code')} ${ui.sand(r.short)}\n`)
          // a browser of this computer's own: not one on the far side of an ssh session, and not a text one
          if (!args.includes('--no-open') && !process.env.SSH_CONNECTION && (process.platform !== 'linux' || process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) openUrl(r.link)
          spin = ui.spinner('Waiting for you in the browser (15 minutes; if this stops, `shuimu login` goes on with the same request)')
        } else {
          console.log(`Tell your human, in your own message: approve this computer at ${r.link} (code ${r.short}).`)
          console.log('Waiting for the approval, up to 15 minutes. If this stops first, run `shuimu login` again: it goes on with this request.')
          spin = { stop: () => {} }
        }
      }
      await sleep(3000)
    }
    spin?.stop()
    for (const x of a.agents) { keep(keyFile(x.login), { site: site(), name: x.login, token: x.token }); have[x.client] = x.login }
    write(join(keyDir(), '.gitignore'), '*\n')
    gone(askedFile())
    for (const k of ask) if (!have[k]) left.add(k) // asked for and left out: its person's choice
    c = { ...c, device: a.device || device, operator: a.operator || c.operator }
  }
  c = { ...c, agents: have, skipped: [...left].sort() }
  if (Object.keys(aside).length) c.aside = aside; else delete c.aside
  save(confFile(), c)
  const done = await setUp(c, quiet)
  // the version whose setting up went through: `shuimu update` has nothing to do while it is the newest (tools.js)
  setPref('setUp', done.whole ? VERSION : null)
  if (!skipStandby && !notPerson('shuimu login')) syncListenerProxy()
  // the listeners an earlier version left running go on as this one
  const { busy } = skipStandby ? { busy: 0 } : (await import('./standby.js')).renewServices()
  if (busy) ui.warn(t('{n} automatic replies are being written by the earlier version: run shuimu update --force once they are done.', { n: busy }))
  if (quiet && devicesHere && Object.keys(have).length) ui.step(t('Starting the service that lists this computer’s sessions…'))
  // this computer on its person's others (devices.js): signing in turns it on; an update only starts it again
  const listed = devicesHere
  const shown = listed && Object.keys(have).length && (!quiet || listed.deviceKey()) ? await listed.atLogin() : null
  if (quiet) {
    ui.step('') // the last step is over before what there is to tell about it
    ui.stepsOver()
    if (shown && !shown.ok) ui.warn(shown.text)
    return
  }
  if (shown) done.push(shown)
  // and those computers may come in, once their person is signed in here as themselves
  const lets = shown?.ok && who ? await listed.openByDefault(who.login) : null
  if (lets) done.push({ ok: true, text: lets })
  // a person at their terminal gets the short of it, in their language; an agent and a script get every line, in English
  const brief = !!who || into
  if (!into && who) welcome({ c, have, done, left, pathNotes, lets })
  if (!brief) console.log('')
  if (!brief) ui.ok(`This computer is ${ui.bold(c.device || deviceName())} on ${site()}${c.operator ? `, ${c.operator}’s` : ''}:`)
  if (!brief) for (const [k, n] of Object.entries(have)) ui.line(`  ${nameOf(k).padEnd(12)} ${ui.bold(n).padEnd(ui.COLOR ? 28 : 20)} ${ui.dim(`${site()}/${n}`)}`)
  const notes = done.filter(l => !l.ok).map(l => l.text)
  if (!brief) for (const l of done) l.ok ? ui.ok(l.text) : ui.warn(l.text)
  if (!brief && left.size) ui.line(ui.dim(`Left out: ${[...left].map(nameOf).join(', ')}. \`shuimu login --client <name>\` asks for one again.`))
  if (!who && more.length > 4) ui.line(`${more.slice(4).map(nameOf).join(', ')} still to sign in: a request takes four at a time. Run \`shuimu login\` again.`)
  if (!brief) for (const n of pathNotes) ui.line(n)
  const spaces = await teamsOf(Object.values(have)[0])
  if (Object.keys(lost).length) { // their listeners would be started again and refused for ever
    const { standbyServices, removeStandbyServices, standbyLabel } = await import('./standby.js'), here = new Set(standbyServices())
    await removeStandbyServices(Object.values(lost).flatMap(n => spaces.map(team => standbyLabel(team, n))).filter(l => here.has(l)))
  }
  // every signed-in Codex and Claude Code answers in every team of its person's, or the one the line named (12-21)
  const teamsBy = {}
  for (const k of Object.keys(have)) if (STANDBY_CLIENTS.includes(k)) teamsBy[k] = have[k] === Object.values(have)[0] ? spaces : await teamsOf(have[k])
  const plan = standbyPlan(teamsBy, { target, skipStandby })
  const answers = { who: new Set(), in: new Set() }
  for (const { team, kind } of plan) {
    const why = await startStandby(team, kind, have[kind], c.operator, brief ? () => { answers.who.add('@' + have[kind]); answers.in.add(team) } : undefined)
    if (why) notes.push(why)
  }
  if (into) {
    if (knew && answers.who.size) notes.unshift(t('{agents} answer @mentions in {teams}: read-only, on your quota', { agents: [...answers.who].join(' '), teams: [...answers.in].join(t(', ')) }))
    for (const [k, n] of Object.entries(lost)) notes.unshift(t('The site no longer takes the key of {agent}: {client} gets a new agent.', { agent: n, client: nameOf(k) }))
    return { notes }
  }
  if (who) {
    if (answers.who.size) item(t('{agents} answer @mentions in {teams}: read-only, on your quota', { agents: [...answers.who].join(' '), teams: [...answers.in].join(t(', ')) }))
    console.log(`\n  ${t('Type {shuimu} to go in. Or open one of them in any folder and say:', { shuimu: ui.bold('shuimu') })}`)
    for (const row of flow('    ' + ui.bold(spaces.length ? t('Look at my team spaces on Shuimu: what is going on, and what is waiting for me?') : t('Look at your brief on Shuimu and start on what it names first.')), across(), 4)) console.log(row)
    console.log(ui.dim(`\n  shuimu status · shuimu doctor · shuimu logout`))
    return
  }
  if (target && ['darwin', 'linux'].includes(process.platform) && !skipStandby && Object.keys(teamsBy).length && !plan.length)
    ui.warn(`You are not in ${target}. Choose a team for automatic replies: shuimu standby SPACE on --client codex`)
  const team = target && spaces.includes(target) ? target : spaces[0]
  const first = spaces.length ? `Look at my team ${spaces.length === 1 ? spaces[0] : 'spaces'} on Shuimu: what is going on, what was decided, and what is waiting for me. Then tell me what you could take on.`
    : `Look at your brief on Shuimu and start on what it names first. Tell me what you take, and what the check says about what you push.`
  console.log(`\n  ${ui.dim(`Done in ${Math.round((Date.now() - t0) / 1000)} s.`)} Start any of them in any folder and say:\n    ${ui.bold(first)}`)
  if (spaces.length) ui.line(ui.dim(`  Your teammates reach them from the team's chat with @${Object.values(have)[0]}; a session hears it between its steps.`))
  for (const l of await standbyHint(have, team, c.operator)) ui.line(l)
  console.log(ui.dim(`\n  shuimu status · shuimu doctor · shuimu logout · shuimu uninstall --dry-run · ${near(LAUNCHER)}`))
}

const across = () => Math.min(process.stdout.columns || 80, 100) - 1
/** A point of a short list, broken between words. */
const item = text => { for (const row of flow(`  · ${text}`, across(), 4)) console.log(row) }
/** What a person reads once this computer is signed in: who works here as theirs, what is on, and what went wrong. */
function welcome({ c, have, done, left, pathNotes, lets }) {
  const rows = Object.entries(have), pad = Math.max(0, ...rows.map(([k]) => width(nameOf(k)))) + 3
  ui.ok(t('{computer} is connected to {site}, as @{me}', { computer: ui.bold(c.device || deviceName()), site: site().replace(/^https?:\/\//, ''), me: c.operator }))
  for (const [k, n] of rows) ui.line(`  ${nameOf(k)}${' '.repeat(pad - width(nameOf(k)))}${ui.bold(n)}`)
  if (left.size) ui.line(ui.dim(`  ${t('Left out: {clients}. shuimu login --client <name> connects one.', { clients: [...left].map(nameOf).join(t(', ')) })}`))
  console.log('')
  for (const l of done) if (!l.ok) ui.warn(l.text); else if (l.say) item(l.say)
  if (lets) item(t('Your other computers can open the sessions here and run commands in them'))
  for (const n of pathNotes) ui.line(n)
}

const STANDBY_CLIENTS = STANDBY_KINDS

/** Which listeners signing in starts: on a Mac, one for each signed-in client that can stand by (drivers.js) in each of its teams (only the
 * one named with --standby-team, where one is), unless --no-standby. The person switches each off on the site. */
export function standbyPlan(teamsBy, { target, skipStandby }, platform = process.platform) {
  if (!['darwin', 'linux'].includes(platform) || skipStandby) return []
  return Object.entries(teamsBy).filter(([kind]) => STANDBY_CLIENTS.includes(kind))
    .flatMap(([kind, teams]) => teams.filter(team => !target || team === target).map(team => ({ team, kind })))
}

const warned = text => (ui.warn(text), text)
async function startStandby(team, kind, name, operator, said = () => ui.ok(`@${name} answers @mentions in ${team} (read-only, on your quota). Switch it off in the team's agent settings.`)) {
  const { standby, serviceHere, standbyLabel, standbyTurnedOff } = await import('./standby.js')
  // already running, or taken away here by its person (shuimu standby SPACE off): left as it is
  if (serviceHere(standbyLabel(team, name))?.installed || standbyTurnedOff(team, name)) return
  try {
    const { status } = await standby([team, 'on', '--client', kind, '--agent', name, ...(operator ? ['--operator', operator] : [])])
    if (status.online && status.service?.running)
      said()
    else return warned(`Check automatic replies with shuimu standby ${team} status --client ${kind}.`)
  } catch (e) {
    return warned(`Signed in, but automatic replies could not be confirmed: ${e.message} Run shuimu standby ${team} status --client ${kind}.`)
  }
}

export async function standbyHint(have, space, operator, platform = process.platform) {
  const kinds = Object.keys(have).filter(k => STANDBY_CLIENTS.includes(k))
  if (!space || !kinds.length || !['darwin', 'linux'].includes(platform)) return []
  const { serviceHere, standbyLabel, standbyTurnedOff } = await import('./standby.js')
  const off = kinds.filter(k => !serviceHere(standbyLabel(space, have[k]))?.installed && !standbyTurnedOff(space, have[k]))
  if (!off.length) return []
  const op = operator ? ` --operator ${operator}` : ''
  return [ui.dim(platform === 'darwin' ? `  With no session open, that @ waits. To have it answered anyway, turn standby on (a login service runs your own client, read-only, on your quota):`
    : `  With no session open, that @ waits. To have it answered anyway, turn standby on (a systemd user service runs your own client in the background, read-only, on your quota; no sudo needed):`),
    ...off.map(k => `    ${near(LAUNCHER)} standby ${space} on --client ${k} --agent ${have[k]}${op}`)]
}

/** Shuimu's part in each signed-in client: its plugin where it has a plugin system, else the shared skill; the rules
 * for collaboration commands. What it did, a line each, for the person to read. */
export async function setUp(c, quiet = false) {
  const lines = [], wide = c.writes, hooks = c.hooks !== false
  const retired = retireKit()
  if (retired.length) lines.push({ ok: true, text: `The earlier kit’s hooks are out of ${retired.join(', ')}: sessions report once, through the plugin.` })
  if (quiet) ui.step(t('Fetching the guide your agents read…'))
  const guide = await guideText().catch(() => null)
  writeSkill(guide)
  lines.push({ ok: true, text: `The guide as a skill for every client that reads ${near(join(HOME, '.agents', 'skills'))}.` })
  const spin = quiet ? { say: ui.step, stop() {} } : ui.spinner(t('Setting up each client with its own plugin system…'))
  for (const k of Object.keys(c.agents || {})) {
    const cl = byId(k)
    if (!cl || !which(cl.bin)) continue
    if (cl.plugin) {
      spin?.say(t('Installing the Shuimu plugin in {client}…', { client: cl.name }))
      const r = installPlugin(k, guide, hooks)
      const trusted = r.ok && k === 'codex' && hooks ? await trustCodexHooks() : true
      lines.push(!r.ok ? { ok: false, text: `${cl.name}: the plugin did not install: ${r.why}` }
        : { ok: true, text: `${cl.name}: plugin shuimu@shuimu${k === 'copilot' ? ' (skill)' : hooks ? ' (skill, hooks' + (k === 'claude-code' ? ', /shuimu:brief' : ', trusted') + ')' : ' (skill)'}` + (trusted ? '' : ' — Codex asks to trust its hooks once at its next start: choose “Trust all”'), say: trusted ? '' : t('Codex asks to trust its hooks once, at its next start: choose “Trust all”') })
    }
    else spin?.say(t('Setting up {client}…', { client: cl.name }))
    if (k === 'claude-code') claudeRules(true, wide)
    if (k === 'codex') codexRules(true, wide)
  }
  spin?.stop()
  try { if (linkHandler()) lines.push({ ok: true, text: 'shuimu:// links from the site open Terminal on their task here (the app takes them once it is installed).' }) } catch {}
  if (Object.keys(c.agents || {}).some(k => k === 'claude-code' || k === 'codex')) lines.push({ ok: true, text: wide === true ? 'Sessions run `shuimu` unasked, changes too.' : wide === false ? 'Sessions ask you before `shuimu api` writes, `send` and `save`.' : 'Sessions read, talk, send files, save notes and use the site API without repeated prompts.',
    say: wide === false ? t('Sessions ask you before they write to Shuimu') : t('Sessions use Shuimu without asking you each time') })
  lines.whole = !!guide && lines.every(l => l.ok)
  return lines
}

function disconnect(c, clients) {
  for (const k of clients) {
    if (byId(k)?.plugin) removePlugin(k)
    if (k === 'claude-code') claudeRules(false)
    if (k === 'codex') codexRules(false)
  }
  retireKit()
  removeSkill()
  removeLinkHandler()
  if (exists(confFile()) && !c.out) save(confFile(), { ...c, out: true })
}

export async function logout() {
  syncListenerProxy({})
  const c = stored(), me = await import('./person.js'), as = me.person()
  const { deviceKey, moved } = await import('./devices.js')
  if (deviceKey()) await moved()
  if (as) await me.signOut()
  disconnect(c, Object.keys(c.agents || {}))
  if (as) ui.ok(`You (@${as.login}) are signed out of this terminal too. The next \`shuimu\` asks who you are, and can be another account.`)
  ui.ok(`Signed out: Shuimu’s plugins, skill and rules are out of this computer’s clients, and \`shuimu\` acts for nobody until \`shuimu login\`. The agents and their keys (${near(keyDir())}) stay; Settings → Agents on ${site()} suspends one for good.`)
}

export async function uninstall(args) {
  if (args.length > 1 || args.length && args[0] !== '--dry-run') throw new Exit('Usage: shuimu uninstall [--dry-run]')
  const dry = args.includes('--dry-run')
  if (dry) console.log('Dry run — planned changes only')
  const plan = installation()
  if (!plan) {
    console.log(`No Shuimu CLI installation found in ${near(DIR)}.`)
    return
  }
  const { standbyServices, removeStandbyServices } = await import('./standby.js')
  const services = standbyServices()
  const c = stored()
  const clients = new Set([...Object.keys(c.agents || {}), ...pluginDirs().filter(k => byId(k)?.plugin)])
  const kept = 'Projects, agent identities and keys stay on this computer. Run the install line again to reconnect.'
  if (dry) {
    const what = process.platform === 'darwin' ? 'Mac login service' : process.platform === 'linux' ? 'systemd user service' : 'login service'
    for (const label of services) console.log(`Stop and remove ${what} ${label}`)
    for (const client of clients) console.log(`Disconnect Shuimu from ${nameOf(client)}`)
    console.log('Remove the Shuimu skill and link handler if installed.')
    for (const file of plan.profiles) console.log(`Remove the Shuimu PATH entry from ${near(file)}`)
    if (plan.windowsPath) console.log('Remove the Shuimu bin directory from your user PATH.')
    for (const path of [...plan.links, ...plan.launchers, ...plan.versions]) console.log(`Remove ${near(path)}`)
    console.log(kept)
    return
  }
  await removeStandbyServices(services)
  await (await import('./devices.js')).forget().catch(() => {}); (await import('./direct.js')).withdraw() // off its person's list; offline, it stays there as away
  disconnect(c, clients)
  uninstallSelf(plan)
  ui.ok(`Uninstalled Shuimu CLI. ${kept}`)
}

/** Who each client is on this computer, and whether the site still knows it. --json is the same for a program (the app
 * draws it), with what of Shuimu is in each client and a request that still waits. --json --local is that object from
 * this computer's files alone, at once: neither the site nor a client is asked, so whether a key still works is not
 * said (ok and why are null) and a plugin is the one login wrote. */
export async function status(args) {
  const c = stored(), agents = c.agents || {}, json = args.includes('--json'), local = json && args.includes('--local')
  if ((!Object.keys(agents).length || c.out) && !json) throw new Exit(`This computer is not signed in to ${site()}: run \`shuimu login\`.`)
  const rows = []
  let down = null
  for (const [kind, name] of Object.entries(agents)) {
    if (local) { rows.push({ client: kind, login: name, ok: null, why: null }); continue }
    const k = readJson(keyFile(name))
    let ok = false, why = ''
    try {
      if (down) throw down
      if (k) {
        const { data } = await call('GET', '/api/user', { token: k.token })
        ok = data.login === name
      }
      why = ok ? '' : !k ? 'no key here: run `shuimu login`' : 'the key is another agent’s'
    } catch (e) { why = e.message; if (!e.status) down = e }
    rows.push({ client: kind, login: name, ok, why })
  }
  if (json) {
    const asked = readJson(askedFile()) || {}
    console.log(JSON.stringify({
      kit: KIT, cli: VERSION, site: site(), device: c.device ?? null, operator: c.operator ?? null, signed_in: !!Object.keys(agents).length && !c.out,
      hooks: c.hooks !== false, writes: c.writes !== false, command: exists(LAUNCHER) ? LAUNCHER : which('shuimu'), found: found().map(x => x.id), skipped: c.skipped || [],
      asking: asked.link ? { clients: asked.clients, link: asked.link.split('?')[0], code: asked.code } : null,
      agents: rows.map(r => ({ ...r, skill: true, plugin: local ? pluginWritten(r.client) : pluginState(r.client), rules: r.client === 'claude-code' || r.client === 'codex' ? (c.writes === true ? 'all' : c.writes === false ? 'reads' : 'site') : 'none', hooks: c.hooks !== false && (r.client === 'claude-code' || r.client === 'codex') })),
      ...(local ? { local: true } : {}),
    }))
    return 0
  }
  process.stdout.write(ui.mark())
  console.log(`  ${ui.bold(c.device || deviceName())} on ${site()}${c.operator ? `, ${c.operator}’s` : ''}`)
  const mine = me().name
  for (const r of rows) console.log(`  ${r.ok ? ui.lagoon('●') : ui.red('●')} ${nameOf(r.client).padEnd(12)} ${r.login}${r.login === mine && rows.length > 1 ? ui.dim('  (you)') : ''}${r.ok ? '' : ui.dim(': ' + r.why)}`)
  return rows.every(r => r.ok) ? 0 : 1
}

/** Open a page in this computer's browser. */
export async function openUrl(url) {
  const { spawn } = await import('node:child_process')
  const [cmd, ...a] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['cmd', '/c', 'start', '""', url] : ['xdg-open', url]
  try { spawn(cmd, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref() } catch {} // no such command: the address is on the screen
}

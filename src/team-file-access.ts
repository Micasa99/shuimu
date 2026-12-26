// Keep rules in the private drive tree. A rename and its permissions share one atomic Git ref update.
// Dot paths cannot be addressed by the drive API. Always authorize against HEAD, even for old blobs.
import { fail, type User } from './core.ts'
import { all } from './db.ts'
import * as git from './git.ts'

const manifest = '.team-access.json'
const levels = ['none', 'view', 'edit'] as const
type Level = typeof levels[number]
type Member = { id: number; login: string; at: number; role: string; display: string }
type Grant = { id: number; at: number; access: Level }
type Rule = { path: string; everyone: Level; members: Grant[] }
const inside = (path: string, folder: string) => path === folder || path.startsWith(folder + '/')
const overlaps = (a: string, b: string) => inside(a, b) || inside(b, a)
const forMember = (rule: Rule, member: Member) =>
  rule.members.find(g => g.id === member.id && g.at === member.at)?.access ?? rule.everyone
const invalid = () => fail(422, 'Choose valid team members and access levels.')
const level = (value: unknown): Level => levels.find(l => value === l) ?? invalid()

async function readRules(dir: string, tip: string | null): Promise<Rule[]> {
  if (!tip) return []
  const entry = (await git.tree(dir, tip, '') ?? fail(503, 'Drive unavailable.')).find(f => f.name === manifest)
  if (!entry) return []
  const text = await git.text(dir, tip, manifest) ?? fail(503, 'Access rules unavailable.')
  return JSON.parse(text)
}
async function saveRules(dir: string, tree: string, rules: Rule[]) {
  const content = JSON.stringify(rules)
  if (Buffer.byteLength(content) > 5000000) return fail(413, 'Too many access rules.')
  return git.treeWithFiles(dir, tree, [{ path: manifest, content: rules.length ? content : null }])
}

export async function driveAccess(id: number, actor: User, dir: string, tip: string | null, at = tip, follow = false) {
  const [rules, people] = await Promise.all([readRules(dir, tip), all<Member>(`SELECT u.id, u.name AS login, m.at, m.role,
      coalesce(nullif(p.display_name, ''),u.name) AS display FROM org_members m JOIN users u ON u.id=m.user_id
      LEFT JOIN profiles p ON p.user_id=u.id WHERE m.org_id=? AND m.state='active' AND u.suspended=0 ORDER BY u.name`, id)])
  const who = people.find(p => p.id === (actor.owner_id ?? actor.id))
  if (!who || actor.suspended) return fail(404, 'Team member not found.')
  const admin = who.role === 'admin' && actor.kind === 'human'
  // A deleted path may have been renamed or reused with different rules. An old SHA must not bypass them.
  const removed = new Set<string>()
  if (at && tip && at !== tip && (follow || who.role !== 'admin')) {
    const changes = await git.git(dir, ['log', '--format=', '-z', '--name-only', '--no-renames', '--diff-filter=D', at + '..' + tip])
    for (const path of changes.split('\0')) if (path) removed.add(path.replace(/\/\.gitkeep$/, ''))
  }
  const access = (path: string, person = who): Level => {
    // Even an admin's live link must not open a replacement at the old path.
    if (removed.has(path) && (follow || person.role !== 'admin')) return 'none'
    if (person.role === 'admin') return 'edit'
    let result: Level = 'edit'
    for (const rule of rules) if (inside(path, rule.path)) {
      const limit = forMember(rule, person)
      if (limit === 'none') return 'none'
      if (limit === 'view') result = 'view'
    }
    return result
  }
  const readable = (path: string) => access(path) !== 'none'
  const writable = (path: string) => access(path) === 'edit'
  const restricted = (path: string) => rules.some(r => overlaps(path, r.path))
  const canMove = (path: string) => writable(path) && rules.every(r => !inside(r.path, path) || writable(r.path))
  function requireRead(path: string) {
    if (!readable(path)) fail(404, 'File not found.')
  }
  function requireWrite(path: string) {
    requireRead(path)
    if (!writable(path)) fail(403, 'Read-only file.')
  }
  function shareable(path: string, recipient: number | null) {
    const member = people.find(p => p.id === recipient)
    return rules.filter(r => overlaps(path, r.path)).every(r => writable(r.path) &&
      !!member && access(r.path, member) !== 'none')
  }
  function describe(path: string) {
    if (!admin) return fail(403, 'Only team admins can manage access.')
    const rule = rules.find(r => r.path === path)
    const parent = path.slice(0, Math.max(0, path.lastIndexOf('/')))
    return { base: tip, everyone: rule?.everyone ?? 'inherit',
      members: people.filter(p => p.role !== 'admin').map(p => ({
        login: p.login, display: p.display, ceiling: access(parent, p),
        access: rule?.members.find(g => g.id === p.id && g.at === p.at)?.access ?? 'inherit',
      })) }
  }
  async function change(path: string, data: Record<string, unknown>) {
    if (!admin) return fail(403, 'Only team admins can manage access.')
    if (!tip || data.base !== tip) return fail(409, 'Refresh before changing permissions.')
    const next = rules.filter(r => r.path !== path)
    if (data.inherit === true) {
      if ('members' in data || 'everyone' in data) return invalid()
    } else {
      const everyone = level(data.everyone), members: Grant[] = []
      if (!Array.isArray(data.members)) return invalid()
      for (const entry of data.members) {
        const person = people.find(p => p.login === entry?.login && p.role !== 'admin')
        if (!person || members.some(g => g.id === person.id)) return invalid()
        members.push({ id: person.id, at: person.at, access: level(entry.access) })
      }
      next.push({ path, everyone, members })
    }
    return saveRules(dir, tip, next)
  }
  function relocate(path: string, target: string | null) {
    if (!canMove(path)) return fail(403, 'Cannot modify a restricted subtree.')
    if (target) {
      // Editors may not move content out of a protected parent to widen its audience.
      if (!admin && rules.some(r => path !== r.path && inside(path, r.path) && !inside(target, r.path)))
        return fail(403, 'Move within the protected folder.')
    }
    return (tree: string) => !rules.some(r => inside(r.path, path)) ? tree :
      saveRules(dir, tree, rules.flatMap(r => !inside(r.path, path) ? [r]
        : target ? [{ ...r, path: target + r.path.slice(path.length) }] : []))
  }
  return { admin, access, readable, writable, canMove, requireRead, requireWrite, restricted, shareable, describe, change, relocate,
    custom: (path: string) => rules.some(r => r.path === path),
    visibleToAll: (path: string) => rules.every(r => !inside(path, r.path) ||
      (r.everyone !== 'none' && r.members.every(g => g.access !== 'none'))),
    recipient: (path: string, user: number) => {
      const member = people.find(p => p.id === user)
      return member && access(path, member) !== 'none'
    },
  }
}

// The strictest of two rules for every member, as if both still applied.
function strictest(a: Rule, b: Rule): Rule {
  const lower = (x: Level, y: Level) => levels.indexOf(x) <= levels.indexOf(y) ? x : y
  const of = (rule: Rule, g: Grant) => rule.members.find(m => m.id === g.id && m.at === g.at)?.access ?? rule.everyone
  const grants = [...a.members, ...b.members].filter((g, i, list) => list.findIndex(m => m.id === g.id && m.at === g.at) === i)
  return { path: b.path, everyone: lower(a.everyone, b.everyone), members: grants.map(g => ({ id: g.id, at: g.at, access: lower(of(a, g), of(b, g)) })) }
}

// The site moves a layout without a member's say (team-files.ts layoutTeamDrive). Rules move with their paths, and a
// rule of a folder a path leaves goes along with it, so a move never widens who can read it.
export async function moveRules(dir: string, tip: string, tree: string, moves: [string, string][]) {
  let rules = await readRules(dir, tip)
  const before = JSON.stringify(rules), restricted = new Set<string>()
  for (const [from, to] of moves) {
    if (rules.some(r => overlaps(from, r.path))) restricted.add(from)
    const parents = rules.filter(r => r.path !== from && inside(from, r.path) && !inside(to, r.path))
    rules = rules.map(r => inside(r.path, from) ? { ...r, path: to + r.path.slice(from.length) } : r)
    if (parents.length) {
      const own = rules.find(r => r.path === to)
      const carried = [...parents, ...own ? [own] : []].reduce((a, b) => strictest(a, b))
      rules = [...rules.filter(r => r.path !== to), { ...carried, path: to }]
    }
  }
  return { tree: JSON.stringify(rules) === before ? tree : await saveRules(dir, tree, rules), restricted }
}

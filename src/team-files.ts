// A space's profile repository is public. Keep member files in a separate, private Git history.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DATA, all, one, run, transaction } from './db.ts'
import { canRead, fail, issueByNumber, listRepos, repoByName, roleIn, userByName, signature, type Repo, type User } from './core.ts'
import * as git from './git.ts'
import { body, json, send, sendJson, sendBytes, MIME, type Ctx, type Router } from './http.ts'
import { checkDriveUpload, checkDriveUploads, driveStorage, recordDriveCommit } from './team-drive-storage.ts'
import { driveAccess, moveRules } from './team-file-access.ts'
import { deliverToChat } from './team-actions.ts'
import { directNote } from './talk.ts'
import { chatMember, roomVisible } from './team-chat.ts'
import { askPersonal } from './team-personal.ts'
import { requireRunning } from './team-control.ts'
import { attemptKnowledgeId, projectMemory } from './team-memory.ts'
import { words } from './research-next.ts'

const dirOf = (id: number) => join(DATA, 'team-files', id + '.git')
const tipOf = async (dir: string) => existsSync(join(dir, 'HEAD')) ? git.resolve(dir, 'HEAD') : null
const limit = 25 * 1024 * 1024
const searchTextLimit = 256 * 1024
// Reuse only the text from large image notes. A blob ID changes whenever its content changes.
const captions = new Map<string, string>()
// The root README.md indexes the drive; agents receive it with every issue. Older drives kept it as CONTEXT.md.
const context = 'README.md'
const legacyContext = 'CONTEXT.md'
// Older drives kept projects under 项目/ and an empty 团队通用/ beside them (layoutTeamDrive moves them).
const legacyProjects = '项目', legacyCommon = '团队通用'
const knowledgeFolders = { insight: 'insights', attempt: 'pitfalls', reference: 'references', skill: 'skills' } as const
const previousKnowledgeFolders = { insight: '认知', attempt: '踩坑', reference: '参考资料', skill: 'skills' } as const
const knowledgeFolderNames: string[] = Object.values(knowledgeFolders)
const reservedKnowledgeFolders = new Set([...knowledgeFolderNames, ...Object.values(previousKnowledgeFolders)])
// A project's folder is its repository name (Chinese titles become pinyin there), right under the root.
export const projectKnowledgeFolder = (repo: Pick<Repo, 'name'>) => repo.name
const endpoint = (org: string) => `/api/spaces/${org}/team-files`
const link = (org: string, sha: string, name: string) => `${endpoint(org)}?at=${sha}&name=${encodeURIComponent(name)}`
function filename(input: unknown) {
  if (typeof input !== 'string' || Buffer.byteLength(input) > 2048) return fail(422, 'Invalid path.')
  const parts = input.normalize('NFC').split('/')
  if (parts.some(p => !p || p.trim() !== p || /^[.-]|["\\:\p{Cc}]/u.test(p) || Buffer.byteLength(p) > 240))
    return fail(422, 'Invalid path.')
  return input.toUpperCase() === context.toUpperCase() ? context : parts.join('/')
}

async function version(dir: string, at?: string | null) {
  const tip = await tipOf(dir)
  if (at == null || at === tip) return tip
  if (!tip || !/^[a-f0-9]{40}$/.test(at) || !await git.resolve(dir, at) || !await git.isAncestor(dir, at, tip))
    return fail(404, 'Version not found.')
  return at
}

// The default recursive index also accompanies issues. Browsing a folder reads its direct children only.
export async function teamFiles(id: number, org: string, actor: User, folder?: string, at?: string | null) {
  return (await readLibrary(id, org, actor, folder, at)).lib
}

async function readLibrary(id: number, org: string, actor: User, folder?: string, at?: string | null) {
  const dir = dirOf(id), sha = await version(dir, at)
  const access = await driveAccess(id, actor, dir, at ? await tipOf(dir) : sha, sha)
  const folders: string[] = [], files: { name: string; size: number; url: string }[] = []
  const largeNotes = new Map<string, string>()
  if (folder) {
    folder = filename(folder)
    access.requireRead(folder)
  }
  if (folder && !sha) return fail(404, 'Folder not found.')
  if (sha) {
    const entries = folder === undefined
      ? (await git.git(dir, ['ls-tree', '-rtzl', sha])).split('\0').filter(Boolean).map(line => {
        const [info, name] = line.split('\t'), [, type, sha, size] = info.split(/\s+/)
        return { name, type, sha, size: Number(size) }
      })
      : await git.tree(dir, sha, folder) ?? fail(404, 'Folder not found.')
    for (const entry of entries) {
      const name = folder ? folder + '/' + entry.name : entry.name
      if (entry.name.startsWith('.') || name.includes('/.') || !access.readable(name)) continue
      if (entry.type === 'tree') folders.push(name)
      else {
        files.push({ name, size: entry.size, url: link(org, sha, name) })
        if (entry.size > searchTextLimit && /\.(md|markdown)$/i.test(name)) largeNotes.set(name, entry.sha)
      }
    }
  }
  const text = sha && files.some(f => f.name === context) ? await git.text(dir, sha, context) : null
  const readonly = [...folders, ...files.map(f => f.name)].filter(n => !access.writable(n))
  return { access, largeNotes, lib: { sha, folders, files, context: text ?? null, readonly } }
}

// The drive is already versioned. Search its readable snapshot without a second index.
async function searchFiles(id: number, org: string, actor: User, query: string, shared: boolean, automatic = false, project?: string, projectOnly = !automatic) {
  const { access, lib, largeNotes } = await readLibrary(id, org, actor)
  const { sha } = lib
  const projectRoot = project && projectKnowledgeFolder({ name: project })
  const inProject = (name: string) => !projectRoot || !projectOnly || name === projectRoot || name.startsWith(projectRoot + '/')
  const allowed = lib.files.filter(f => inProject(f.name) && (!shared || access.visibleToAll(f.name)))
  const lower = query.trim().normalize('NFC').toLowerCase()
  const terms = automatic ? [...words(lower.replace(/@[\w-]+/g, ''))].slice(0, 32) : [lower]
  const docs = allowed.filter(f => largeNotes.has(f.name) ||
    (f.size <= searchTextLimit && /\.(?:md|markdown|txt|csv|tsv|json|ya?ml)$/i.test(f.name)))
  const matches: (typeof allowed[number] & { excerpt: string; rank: number })[] = []
  const size = automatic ? 1400 : 180
  const consider = (file: typeof allowed[number], body = '') => {
    const path = file.name.toLowerCase(), text = body.toLowerCase()
    const inName = terms.filter(w => path.includes(w))
    const hits = terms.filter(w => text.includes(w))
    const exact = automatic && (lower.includes(leaf(path)) || lower.includes('file=' + encodeURIComponent(path).toLowerCase()))
    if (!exact && !inName.length && !hits.length) return
    // Avoid citing a document just because one common character pair occurred in a long request.
    if (automatic && !exact && !inName.length && hits.length === 1 && terms.length > 1 && !/[a-z]{4}/.test(hits[0])) return
    const start = Math.max(0, (hits.length ? text.indexOf(hits[0]) : 0) - Math.floor(size / 3))
    const excerpt = (start ? '…' : '') + body.slice(start, start + size)
      .replace(/\[#(\d+)\]\(\/spaces\/[\w-]+\/chat\?message=\1\)/g, '').trim() + (start + size < body.length ? '…' : '')
    matches.push({ ...file, url: file.url + (shared ? '&shared=1' : ''), excerpt,
      rank: (exact ? 200 : 0) + inName.length * 4 + hits.length + (projectRoot && file.name.startsWith(projectRoot + '/') ? 16 : 0) })
  }
  if (sha) {
    const names = new Set(docs.map(f => f.name))
    if (!automatic) for (const file of allowed) if (!names.has(file.name)) consider(file)
    // Check the current ACL before consulting cached captions. Read oversized blobs one at a time.
    for (let i = 0; i < docs.length;) {
      let bytes = 0, start = i
      while (i < docs.length && i - start < 256 && (i === start || bytes + docs[i].size <= 4 * 1024 * 1024)) bytes += docs[i++].size
      const batch = docs.slice(start, i).filter(f => {
        const blob = largeNotes.get(f.name)
        if (!blob || !captions.has(blob)) return true
        consider(f, captions.get(blob))
        return false
      })
      const bodies = await git.texts(dirOf(id), sha, batch.map(f => f.name), limit)
      for (const f of batch) {
        const body = bodies.get(f.name) ?? ''
        const text = body.includes('\0') ? '' : body.replace(/^!\[Image\]\(data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*\)\r?$/gm, '')
        const blob = largeNotes.get(f.name)
        if (!blob) { consider(f, text); continue }
        // Copy the small result so a substring cannot retain the full attachment in memory.
        const caption = Buffer.byteLength(text) <= searchTextLimit ? Buffer.from(text).toString() : ''
        if (captions.size >= 128) captions.delete(captions.keys().next().value!)
        captions.set(blob, caption)
        consider(f, caption)
      }
    }
  }
  const files = matches.sort((a, b) => b.rank - a.rank).slice(0, automatic ? 3 : 50).map(({rank, ...file}) => file)
  return { sha, files, total: matches.length,
    folders: automatic ? [] : lib.folders.filter(name => inProject(name) && (!shared || access.visibleToAll(name)) && name.toLowerCase().includes(lower)).slice(0, 50) }
}

// A session's brief names the few notes that match what it starts on (team-experience.ts): by the same words, from what
// this actor may read of the space's files, the project's own knowledge first.
export async function matchingTeamFiles(org: User, actor: User, text: string, project?: string, limit = 3, projectOnly = false) {
  if (!existsSync(join(dirOf(org.id), 'HEAD'))) return []
  return (await searchFiles(org.id, org.name, actor, text, false, true, project, projectOnly)).files.slice(0, limit)
}

// A Personal Agent's answer is inert text: no link in it is followed. The team files it names by their whole path are
// found here instead, among those everyone in the space may read, pinned to the version the answer was written at.
export async function citedTeamFiles(org: User, actor: User, text: string, limit = 4) {
  if (!existsSync(join(dirOf(org.id), 'HEAD'))) return []
  const { access, lib } = await readLibrary(org.id, org.name, actor)
  return lib.files.filter(f => access.visibleToAll(f.name) && text.includes(f.name) && leaf(f.name) !== '.gitkeep')
    .sort((a, b) => text.indexOf(a.name) - text.indexOf(b.name)).slice(0, limit).map(f => ({ name: f.name, url: f.url + '&shared=1' }))
}

export async function groupDocuments(org: User, actor: User, text: string, project?: string) {
  if (!existsSync(join(dirOf(org.id), 'HEAD'))) return []
  return (await searchFiles(org.id, org.name, actor, text, true, true, project)).files
}

async function repositorySkills(repo: Repo) {
  const sha = repo.head_sha
  if (!sha) return []
  const paths = (await git.git(repo.dir, ['ls-tree', '-r', '-z', '--name-only', sha, '--', '.agents/skills', '.claude/skills', 'skills'])).split('\0')
  return paths.filter(name => /^(?:\.(?:agents|claude)\/)?skills\/[^/]+\/SKILL\.md$/.test(name)).map(name => ({
    name, sha, source: 'repository' as const, url: `/${repo.owner}/${repo.name}/blob/${sha}/${name.split('/').map(encodeURIComponent).join('/')}`,
  }))
}

// The drive and project Git stay separate. A task gets the current project index and versioned skill links.
export async function projectKnowledge(repo: Repo, actor: User, shared = false) {
  const [{ access, lib }, codeSkills] = await Promise.all([readLibrary(repo.owner_id, repo.owner, actor), repositorySkills(repo)])
  const root = projectKnowledgeFolder(repo)
  const visible = (name: string) => access.readable(name) && (!shared || access.visibleToAll(name))
  const documents = lib.files.filter(file => file.name.startsWith(root + '/') && visible(file.name))
    .map(file => shared ? { ...file, url: file.url + '&shared=1' } : file)
  const directories = Object.entries(knowledgeFolders).map(([kind, name]) => {
    const path = root + '/' + name
    return { kind, path, exists: lib.folders.includes(path), writable: access.writable(path), blocked: lib.files.some(file => file.name === path) }
  }).filter(directory => visible(directory.path))
  const topicParents = new Set([...directories.filter(directory => directory.kind !== 'skill').map(directory => directory.path),
    ...Object.entries(previousKnowledgeFolders).filter(([kind]) => kind !== 'skill').map(([, name]) => root + '/' + name)])
  const topics = [...new Set(lib.folders.filter(path => visible(path) &&
    (parentOf(path) === root && !reservedKnowledgeFolders.has(leaf(path)) || topicParents.has(parentOf(path)))).map(leaf))]
  const skills = documents.filter(file => file.name.startsWith(root + '/skills/') && /\/SKILL\.md$/.test(file.name))
    .map(file => ({ ...file, sha: lib.sha, source: 'team' as const }))
  return { root, sha: lib.sha, exists: lib.folders.includes(root) && visible(root), writable: access.writable(root), directories,
    needs_setup: visible(root) && access.writable(root) && directories.some(directory => directory.writable && !directory.exists && !directory.blocked), topics, documents, skills: [...skills, ...codeSkills] }
}

// For old project folders, the brief can still point to already reported task handoffs until the knowledge folders exist.
export async function hasProjectKnowledgeFolders(repo: Repo) {
  const dir = dirOf(repo.owner_id), sha = await tipOf(dir)
  const entries = sha && await git.tree(dir, sha, projectKnowledgeFolder(repo))
  return !!entries && (['insight', 'attempt'] as const).every(kind => entries.some(entry => entry.type === 'tree' &&
    (entry.name === knowledgeFolders[kind] || entry.name === previousKnowledgeFolders[kind])))
}

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const leaf = (name: string) => name.split('/').at(-1)!
const lookup = async (dir: string, sha: string | null, name: string) =>
  sha ? (await git.tree(dir, sha, parentOf(name)))?.find(f => f.name === leaf(name)) : undefined

// Reuse the original blobs, including empty directory placeholders. Commit the entire move at once.
async function relocate(dir: string, sha: string, name: string, target: string | null) {
  if (name === context || target === context || target?.startsWith(name + '/')) return fail(409, 'Invalid destination.')
  const entry = await lookup(dir, sha, name)
  if (!entry) return fail(404, 'File not found.')
  if (target && (await lookup(dir, sha, target) || !await git.tree(dir, sha, parentOf(target)))) return fail(409, 'Check destination.')
  const blobs = entry.type === 'tree'
    ? (await git.git(dir, ['ls-tree', '-rz', sha, '--', ':(literal)' + name])).split('\0').filter(Boolean).map(line => {
      const [info, path] = line.split('\t')
      return { path, blob: info.split(' ')[2] }
    }) : [{ path: name, blob: entry.sha }]
  return git.treeWithEntries(dir, sha, blobs.flatMap(({path, blob}) => {
    const to = target && target + path.slice(name.length)
    if (to && Buffer.byteLength(to) > 2048) return fail(422, 'Invalid path.')
    return [{ path, blob: null }, ...(to ? [{ path: to, blob }] : [])]
  }))
}

async function readFile(c: Ctx, dir: string, sha: string, name: string) {
  const file = await git.blob(dir, sha, name, limit)
  if (!file?.data) return fail(404, 'File not found.')
  const q = c.url.searchParams
  if (q.has('download')) return send(c, 200, file.data, 'application/octet-stream', {
    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(leaf(name)).replace(/'/g, '%27')}`,
  })
  if (q.has('preview') || c.p.code) {
    const ext = name.split('.').at(-1)!.toLowerCase()
    const inline = /^(png|jpe?g|webp|gif|pdf|mp[34]|webm|ogg|wav|m4a)$/.test(ext)
    return sendBytes(c, file.data, inline ? MIME[ext] : 'application/octet-stream', {
      'content-security-policy': "default-src 'none'; frame-ancestors 'self'",
      'cross-origin-resource-policy': 'same-origin',
    })
  }
  sendJson(c, { name, sha, encoding: 'base64', content: file.data.toString('base64') })
}

// Resolve attachments from the authorized message, never from client-supplied image IDs or URLs.
async function noteBody(org: User, actor: User, source: number, data: Record<string, unknown>, text: string) {
  const kind = data.source_kind ?? 'room'
  const missing = () => fail(404, 'Message not found.')
  const confirm = () => {
    if (actor.kind !== 'human' || data.confirm_share !== true) fail(403, 'Confirm copying this private message to team files.')
  }
  const count = data.image_count
  if (count !== undefined && (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > 4))
    return fail(422, 'Invalid image count.')
  let images: { mime: string; data: Uint8Array }[] = []
  let link = ''
  if (kind === 'room') {
    const row = await one<{ restricted: boolean; personal: boolean }>(`SELECT g.member_ids IS NOT NULL AS restricted,
      m.personal_owner_id IS NOT NULL AS personal FROM team_messages m JOIN team_groups g ON g.id=m.group_id
      WHERE m.id=? AND g.org_id=? AND ${roomVisible}`, source, org.id, actor.id) ?? missing()
    if (row.restricted) confirm()
    else link = `[#${source}](/spaces/${org.name}/chat?message=${source})`
    if (row.personal && actor.kind !== 'human') return missing()
    if (count !== undefined) images = await all('SELECT mime, data FROM team_chat_images WHERE message_id = ? ORDER BY id', source)
  } else if (kind === 'direct') {
    confirm()
    const message = await directNote(actor.name, source) ?? missing()
    if (!await roleIn(await userByName(message.peer), org.id)) return missing()
    images = message.images
  } else if (kind === 'question' || kind === 'answer' || kind === 'quote') {
    confirm()
    const row = await one<{ answer: boolean; quote: boolean }>(`SELECT answer IS NOT NULL AS answer, quote IS NOT NULL AS quote
      FROM team_personal_questions WHERE id = ? AND org_id = ? AND room_message_id IS NULL AND ? IN (owner_id, asker_id)`,
      source, org.id, actor.id) ?? missing()
    if (kind !== 'question' && !row[kind]) return missing()
    if (kind !== 'quote') images = await all('SELECT mime, data FROM team_chat_images WHERE question_id = ? AND answer = (? = 1) ORDER BY id',
      source, kind === 'answer')
  } else return fail(422, 'Unknown message type.')
  if (images.length !== (count ?? 0)) return fail(409, 'Message images changed. Reopen the message.')
  if (!text && !images.length) return fail(422, 'Send a message excerpt or an image.')
  // One self-contained Markdown file keeps images under the same permissions, quota and history as the excerpt.
  const pictures = images.map(i => `![Image](data:${i.mime};base64,${Buffer.from(i.data).toString('base64')})`)
  return [text, ...pictures, link].filter(Boolean).join('\n\n') + '\n'
}

async function knowledgeProject(org: User, actor: User, name: unknown) {
  const repo = typeof name === 'string' && await repoByName(org.name, name)
  if (!repo || repo.owner_id !== org.id || repo.name === org.name || !await canRead(actor, repo)) return fail(404, 'Project not found.')
  return repo
}

function knowledgePart(value: unknown) {
  const part = filename(value)
  if (part.includes('/') || Buffer.byteLength(part) > 240) return fail(422, 'Choose one topic or file name.')
  return part
}

type Project = Pick<Repo, 'name' | 'description'> & { owner: string }
const projectIntro = (repo: Project) => `# ${repo.description || repo.name}\n\n[Project repository](/${repo.owner}/${repo.name})\n\n`
const guideFor = (repo: Project, folders: Record<keyof typeof knowledgeFolders, string>) => projectIntro(repo) +
  `- ${folders.insight}/: verified project understanding, current plans, constraints and rationale by topic.\n- ${folders.attempt}/: failed approaches, causes, fixes and how they were verified.\n- ${folders.reference}/: supporting documents and references by topic.\n- ${folders.skill}/: reusable methods in ${folders.skill}/<name>/SKILL.md.\n\nRead the relevant project files before starting work. When you learn a durable project fact or pitfall, add a concise note with its evidence before handing off. Keep raw session transcripts, private messages and secrets out of shared knowledge.\n`
const projectGuide = (repo: Project) => guideFor(repo, knowledgeFolders)
// Guides the site wrote before; one nobody edited is brought up to date.
const oldProjectGuides = (repo: Project) => [guideFor(repo, previousKnowledgeFolders),
  projectIntro(repo) + "Keep the current plan and decisions in each topic's README.md, attempts in 尝试记录.md, and supporting material in 参考资料/. Reusable Skills are in skills/.\n"]

const projectLine = (repo: Project) => `- [${repo.name}/](${encodeURI(repo.name)}/)${repo.description && repo.description !== repo.name ? ' — ' + repo.description : ''}\n`
const rootIndex = (org: User, projects: Project[]) => `# ${org.name} team knowledge\n\n` +
  `Shared by all of this team's projects. Agents receive this file with every issue.\n\n` +
  `Each project has a folder named after its repository:\n\n- README.md: what the project is and where its knowledge is.\n` +
  `- ${knowledgeFolders.insight}/: verified understanding, current plans, constraints and rationale by topic.\n` +
  `- ${knowledgeFolders.attempt}/: failed approaches, causes, fixes and how they were verified.\n` +
  `- ${knowledgeFolders.reference}/: supporting documents and references by topic.\n` +
  `- ${knowledgeFolders.skill}/: reusable methods in ${knowledgeFolders.skill}/<name>/SKILL.md.\n\n## Projects\n\n` + projects.map(projectLine).join('')
// List the projects a README does not link yet at the end of its Projects section, or in a new one.
function indexProjects(text: string, projects: Project[]) {
  const missing = projects.filter(repo => !text.includes(`](${encodeURI(repo.name)}/)`))
  if (!missing.length) return text
  const lines = missing.map(projectLine).join('')
  const heading = /^## Projects[ \t]*$/m.exec(text)
  if (!heading) return text.trimEnd() + '\n\n## Projects\n\n' + lines
  const after = heading.index + heading[0].length, next = text.slice(after).search(/^#{1,2} /m)
  const end = next < 0 ? text.length : after + next
  return text.slice(0, end).trimEnd() + '\n' + lines + (end < text.length ? '\n' + text.slice(end) : '')
}

const teamProjects = async (org: User): Promise<Project[]> =>
  (await listRepos({ owner: org, everyone: true, limit: -1 })).filter(repo => repo.name !== org.name)
    .sort((a, b) => a.created_at - b.created_at)

// Every team's drive has one layout: README.md at the root indexes the projects, each in a folder named after its
// repository with its own README.md and the knowledge folders. The site keeps it so, as the team: it adds what is
// missing and moves an older layout (CONTEXT.md, 项目/<name>, Chinese knowledge folders) with its access rules and the
// tasks' live links, in one commit. It never edits what a member wrote, beyond listing a new project in the index.
export async function layoutTeamDrive(org: User, projects?: Project[]) {
  projects ??= await teamProjects(org)
  const dir = dirOf(org.id), parent = await tipOf(dir)
  if (!parent && !projects.length) return null
  const blobs = new Map<string, string>()
  if (parent) for (const line of (await git.git(dir, ['ls-tree', '-rz', parent])).split('\0')) {
    const [info, path] = line.split('\t')
    if (path) blobs.set(path, info.split(' ')[2])
  }
  const isFolder = (path: string) => [...blobs.keys()].some(name => name.startsWith(path + '/'))
  // A team without projects keeps its drive as members left it.
  if (!projects.length && !blobs.has(legacyContext) && !isFolder(legacyProjects) && !isFolder(legacyCommon)) return parent
  const entries: { path: string; blob: string | null }[] = [], moves: [string, string][] = [], files = new Map<string, string>()
  function move(from: string, to: string) {
    if (blobs.has(to)) return
    moves.push([from, to])
    for (const [path, blob] of [...blobs]) if (path.startsWith(from + '/') && !blobs.has(to + path.slice(from.length))) {
      blobs.delete(path)
      blobs.set(to + path.slice(from.length), blob)
      entries.push({ path, blob: null }, { path: to + path.slice(from.length), blob })
    }
  }
  const index = blobs.has(context) ? await git.text(dir, parent!, context) ?? null : null
  let notes = ''
  if (!blobs.has(context) && blobs.has(legacyContext) && !isFolder(context)) {
    notes = (await git.text(dir, parent!, legacyContext) ?? '').trim()
    moves.push([legacyContext, context])
    blobs.delete(legacyContext)
    entries.push({ path: legacyContext, blob: null })
  }
  const reserved = new Set([context, legacyContext, legacyProjects, legacyCommon].map(name => name.toUpperCase()))
  const listed = projects.filter(repo => {
    try { filename(repo.name) } catch { return false }
    return !reserved.has(repo.name.toUpperCase()) && !blobs.has(repo.name)
  })
  for (const repo of listed) {
    const root = repo.name
    if (isFolder(legacyProjects + '/' + root)) move(legacyProjects + '/' + root, root)
    for (const kind of Object.keys(knowledgeFolders) as (keyof typeof knowledgeFolders)[])
      if (previousKnowledgeFolders[kind] !== knowledgeFolders[kind] && isFolder(root + '/' + previousKnowledgeFolders[kind]))
        move(root + '/' + previousKnowledgeFolders[kind], root + '/' + knowledgeFolders[kind])
    const readme = root + '/README.md', guide = projectGuide({ ...repo, owner: org.name })
    if (!blobs.has(readme) && !isFolder(readme)) files.set(readme, guide)
    else if (blobs.has(readme)) {
      const text = await git.git(dir, ['cat-file', 'blob', blobs.get(readme)!])
      if (oldProjectGuides({ ...repo, owner: org.name }).includes(text)) files.set(readme, guide)
    }
    for (const name of knowledgeFolderNames)
      if (!isFolder(root + '/' + name) && !blobs.has(root + '/' + name)) files.set(root + '/' + name + '/.gitkeep', '')
  }
  // Folders the old layout left empty go.
  for (const folder of [legacyProjects, legacyCommon]) {
    const inside = [...blobs.keys()].filter(path => path.startsWith(folder + '/'))
    if (inside.length && inside.every(path => leaf(path) === '.gitkeep')) for (const path of inside) {
      blobs.delete(path)
      entries.push({ path, blob: null })
    }
  }
  // A README.md that is not text stays as it is.
  const indexed = listed.map(repo => ({ ...repo, owner: org.name }))
  const text = index !== null ? indexProjects(index, indexed) : blobs.has(context) ? null
    : rootIndex(org, indexed) + (notes && '\n## Team notes\n\n' + notes + '\n')
  if (text !== null && text !== index && Buffer.byteLength(text) <= 64000) files.set(context, text)
  if (!entries.length && !files.size) return parent
  const added = [...files].map(([path, content]) => ({ path, content: Buffer.from(content) }))
  const uploads = await checkDriveUploads(dir, parent, added.map(file => file.content))
  if (!parent) await git.init(dir)
  const staged = await git.treeWithFiles(dir, await git.treeWithEntries(dir, parent, entries), added)
  const { tree, restricted } = parent ? await moveRules(dir, parent, staged, moves) : { tree: staged, restricted: new Set<string>() }
  return transaction(async () => {
    for (const [from, to] of moves) {
      await run(`UPDATE team_issue_files SET path = ? || substr(path, length(?::text) + 1)
        WHERE org_id = ? AND sha IS NULL AND (path = ? OR starts_with(path, ? || '/'))`, to, from, org.id, from, from)
    }
    return commitDrive(dir, parent, tree, 'Update ' + context, org, uploads)
  })
}

async function saveProjectKnowledge(org: User, actor: User, repo: Repo, form: Record<string, unknown>, shared = false) {
  const dir = dirOf(org.id), parent = await tipOf(dir), root = projectKnowledgeFolder(repo)
  if (form.base !== (parent ?? '')) return fail(409, 'Team files changed. Refresh before saving.')
  const access = await driveAccess(org.id, actor, dir, parent)
  access.requireWrite(root)
  if (shared && !access.visibleToAll(root)) return fail(403, 'Choose a location visible to the whole team.')
  const files = new Map<string, Buffer>()
  async function addMissing(path: string, text: string) {
    if (access.writable(path) && (!shared || access.visibleToAll(path)) && !await lookup(dir, parent, path)) files.set(path, Buffer.from(text))
  }
  const readme = root + '/README.md', guide = projectGuide(repo)
  await addMissing(readme, guide)
  if (parent && access.writable(readme) && (!shared || access.visibleToAll(readme))) {
    const previous = await git.text(dir, parent, readme)
    if (previous != null && previous !== guide && oldProjectGuides(repo).includes(previous)) files.set(readme, Buffer.from(guide))
  }
  for (const name of knowledgeFolderNames) {
    const folder = root + '/' + name
    if (!await lookup(dir, parent, folder)) await addMissing(folder + '/.gitkeep', '')
  }

  let name = root
  const initialize = form.action === 'initialize', record = form.action === 'record'
  if (form.action !== undefined && !initialize && !record) return fail(422, 'Unknown knowledge action.')
  if (!initialize) {
    const kind = form.kind, topic = knowledgePart(form.topic)
    if (form.replace === true && kind !== 'decision') return fail(422, 'Only a current plan can be replaced here.')
    if (kind === 'decision' || kind === 'insight') name += '/' + knowledgeFolders.insight + '/' + topic + '/' + (kind === 'decision' ? 'README.md' : '认知记录.md')
    else if (kind === 'attempt') name += '/' + knowledgeFolders.attempt + '/' + topic + '/尝试记录.md'
    else if (kind === 'reference') name += '/' + knowledgeFolders.reference + '/' + topic + '/' + knowledgePart(form.title).replace(/\.md$/i, '') + '.md'
    else if (kind === 'skill') {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(topic) || topic.length > 64) return fail(422, 'Use a lowercase skill name with hyphens.')
      name += '/' + knowledgeFolders.skill + '/' + topic + '/SKILL.md'
    } else return fail(422, 'Choose a knowledge type.')
    name = filename(name)
    access.requireWrite(name)
    if (shared && !access.visibleToAll(name)) return fail(403, 'Choose a location visible to the whole team.')
    const text = typeof form.content === 'string' ? form.content.trim() : ''
    if (text.includes('\0')) return fail(422, 'Send Markdown text.')
    let note: string
    if (record) {
      if (!text || kind === 'decision' || form.source_message !== undefined || form.source_attempt !== undefined)
        return fail(422, 'Record your own project knowledge without a source message or team decision.')
      let evidence = ''
      if (form.source_issue !== undefined) {
        const number = form.source_issue
        if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) return fail(422, 'Choose a valid source issue.')
        const issue = await issueByNumber(repo, number) ?? fail(404, 'Issue not found.')
        evidence = `\n\n[Evidence #${number}](/${repo.owner}/${repo.name}/${issue.head ? 'pull' : 'issues'}/${number})`
      }
      note = `${text}${evidence}\n\nRecorded by @${actor.name}.\n`
    } else if (form.source_attempt != null) {
      if (kind !== 'attempt' || form.source_message !== undefined || typeof form.source_attempt !== 'string' || !text) return fail(422, 'Choose one failed attempt.')
      const attempt = (await projectMemory(repo)).find(item => item.kind !== 'handoff' && attemptKnowledgeId(item) === form.source_attempt)
        ?? fail(404, 'Attempt not found.')
      note = `${text}\n\n[Evidence](${attempt.url})\n`
    } else {
      const source = form.source_message
      if (typeof source !== 'number' || !Number.isSafeInteger(source) || source < 1) return fail(422, 'Choose a source message.')
      note = await noteBody(org, actor, source, form, text)
    }
    const entry = await lookup(dir, parent, name)
    if (entry?.type === 'tree') return fail(409, 'A folder already exists at this path.')
    const previous = entry && parent ? (await git.blob(dir, parent, name, limit))?.data : undefined
    if (entry && (!previous || previous.includes(0) || !Buffer.from(previous.toString()).equals(previous))) return fail(409, 'Choose a UTF-8 Markdown file.')
    if (previous?.toString().includes(note.trim()) && form.replace !== true)
      return { name, sha: parent!, url: link(org.name, parent!, name) + (shared ? '&shared=1' : '') }
    if (kind === 'decision' || kind === 'attempt' || kind === 'insight') {
      const heading = `## ${kind === 'decision' ? 'Decision' : kind === 'insight' ? 'Insight' : 'Attempt'} · ${new Date().toISOString().slice(0, 10)}\n\n`
      const replace = kind === 'decision' && form.replace === true
      note = `${previous && !replace ? previous.toString().trimEnd() + '\n\n' : ''}${replace ? '' : heading}${note}`
    } else if (entry) return fail(409, 'A file with this name already exists. Open it to edit.')
    if (kind === 'skill') {
      const description = typeof form.title === 'string' && form.title.trim() ? form.title.trim().slice(0, 1024) : topic
      note = `---\nname: ${topic}\ndescription: ${JSON.stringify(description)}\n---\n\n${note}`
    }
    const content = Buffer.from(note)
    if (content.length > limit) return fail(413, 'File too large.')
    files.set(name, content)
  }
  // Nested paths are created with the saved note, in a single ref update. Never replace an ancestor file.
  for (const path of files.keys()) {
    access.requireWrite(path)
    for (let folder = parentOf(path); folder; folder = parentOf(folder)) {
      const entry = await lookup(dir, parent, folder)
      if (entry && entry.type !== 'tree') return fail(409, 'A parent path is a file.')
    }
  }
  if (!files.size && parent) return { name, sha: parent }
  const additions = [...files].map(([path, content]) => ({ path, content }))
  const uploads = await checkDriveUploads(dir, parent, additions.map(file => file.content))
  if (!parent) await git.init(dir)
  const tree = await git.treeWithFiles(dir, parent, additions)
  const sha = await commitDrive(dir, parent, tree, (initialize ? 'Create ' : 'Update ') + name, actor, uploads)
  return { name, sha, ...(initialize ? {} : { url: link(org.name, sha, name) + (shared ? '&shared=1' : '') }) }
}

export function teamFileRoutes(r: Router) {
  const path = endpoint(':space')
  shareRoutes(r, path)
  r.on('GET', path + '/knowledge', async c => {
    const { org, actor } = await chatMember(c)
    c.res.setHeader('cache-control', 'private, no-store')
    sendJson(c, await projectKnowledge(await knowledgeProject(org, actor, c.url.searchParams.get('repo')), actor, c.url.searchParams.has('shared')))
  })
  r.on('POST', path + '/knowledge', async c => {
    const { org, actor } = await chatMember(c)
    if (c.viaToken ? actor.kind !== 'agent' : actor.kind !== 'human') return fail(403, 'Use a team member session or an agent token.')
    if (c.req.headers['content-type']?.split(';')[0] !== 'application/json') return fail(415, 'Send JSON.')
    await requireRunning(org.id)
    const form = await json(c)
    if (form.viewer !== undefined && form.viewer !== actor.id) return fail(409, 'Account changed. Reopen the conversation.')
    const repo = await knowledgeProject(org, actor, form.repo)
    sendJson(c, await saveProjectKnowledge(org, actor, repo, form, c.url.searchParams.has('shared')), 201)
  })
  r.on('GET', path, async c => {
    const { org, actor } = await chatMember(c), q = c.url.searchParams
    c.res.setHeader('cache-control', 'private, no-store')
    const dir = dirOf(org.id)
    if (!q.has('name') && (q.has('q') || q.has('shared'))) {
      const query = q.get('q') ?? ''
      if (query.length > 240) return fail(422, 'Search with up to 240 characters.')
      const project = q.has('repo') ? await knowledgeProject(org, actor, q.get('repo')) : undefined
      return sendJson(c, await searchFiles(org.id, org.name, actor, query, q.has('shared'), false, project?.name))
    }
    if (!q.has('name')) {
      const { lib, access } = await readLibrary(org.id, org.name, actor, q.get('folder') ?? undefined, q.get('at'))
      const limited = q.has('destinations') ? [...lib.folders, ...lib.files.map(f => f.name)].filter(n => !access.visibleToAll(n)) : undefined
      return sendJson(c, { ...lib, limited, storage: await driveStorage(dir, q.has('at') ? await tipOf(dir) : lib.sha) })
    }
    const follow = q.has('since')
    if (follow && q.has('at')) return fail(422, 'Choose a fixed or a live version.')
    const sha = await version(dir, q.get(follow ? 'since' : 'at'))
    if (!sha) return fail(404, 'Version not found.')
    const name = filename(q.get('name'))
    const tip = await tipOf(dir)
    const access = await driveAccess(org.id, actor, dir, tip, sha, follow)
    access.requireRead(name)
    if (q.has('shared') && !access.visibleToAll(name)) return fail(404, 'File not found.')
    return readFile(c, dir, follow && tip ? tip : sha, name)
  })
  r.on('POST', path, async c => {
    const { org, actor } = await chatMember(c), q = c.url.searchParams
    const structured = c.req.headers['content-type']?.split(';')[0] === 'application/json'
    if (c.viaToken ? actor.kind !== 'agent' || !structured : actor.kind !== 'human') return fail(403, 'Use a team member session or an agent JSON request.')
    await requireRunning(org.id)
    const form = structured ? await json(c) : null
    if (form?.viewer !== undefined && form.viewer !== actor.id) return fail(409, 'Account changed. Reopen the conversation.')
    const folder = form?.folder != null, name = filename(folder ? form.folder : form ? form.name : q.get('name'))
    const dir = dirOf(org.id), parent = await tipOf(dir)
    const access = await driveAccess(org.id, actor, dir, parent)
    access.requireWrite(name)
    if (q.has('shared') && !access.visibleToAll(name)) return fail(404, 'File not found.')
    const base = form ? form.base : q.get('base')
    const move = form?.move != null, remove = form?.remove === true
    const destination = move ? filename(form!.move) : null
    const source = form?.source_message
    if (source !== undefined && (typeof source !== 'number' || !Number.isSafeInteger(source) || source < 1 || folder || move || remove || !/\.md$/i.test(name)
        || form?.encoding || typeof form?.content !== 'string' || form.content.includes('\0')))
      return fail(422, 'Send a team message number and Markdown text.')
    if (form?.append && (source === undefined || form.edit === true)) return fail(422, 'Append a sourced note or edit the file.')
    if (base !== (parent ?? '')) {
      // An unrelated upload need not invalidate an editor's open copy.
      const edit = form ? form.edit === true : q.has('edit')
      const original = edit && !folder && !move && !remove && typeof base === 'string' && base && await version(dir, base)
      const previous = original && await lookup(dir, original, name)
      if (!previous || previous.type !== 'blob' || previous.sha !== (await lookup(dir, parent, name))?.sha)
        return fail(409, 'Team files changed. Refresh before saving.')
    }
    let tree: string, subject: string, upload: { id: string; size: number } | undefined
    if (move || remove) {
      if (!parent || folder || (move && remove)) return fail(422, 'Invalid operation.')
      const to = destination
      if (to) access.requireWrite(to)
      const rules = access.relocate(name, to)
      tree = await rules(await relocate(dir, parent, name, to))
      subject = to ? 'MoveTo ' + to : 'Remove ' + name
    } else {
      const prefix = parentOf(name)
      const entries = parent ? await git.tree(dir, parent, prefix) : prefix ? null : []
      if (!entries) return fail(409, 'Create the parent folder first.')
      const existing = entries.find(f => f.name === leaf(name))
      if ((folder && (existing || name === context)) || existing?.type === 'tree' || (existing && q.has('create')))
        return fail(409, 'A file or folder already exists.')
      const max = name === context ? 64000 : limit
      let content = folder ? Buffer.alloc(0) : !form ? await body(c, max)
        : typeof form.content === 'string' ? Buffer.from(form.content, form.encoding === 'base64' ? 'base64' : 'utf8') : fail(422, 'Send file content.')
      if (source !== undefined) {
        let prefix = ''
        if (form?.append === true) {
          const current = parent && existing && (await git.blob(dir, parent, name, max))?.data
          if (!current || current.includes(0) || !Buffer.from(current.toString()).equals(current))
            return fail(409, 'Choose an existing UTF-8 Markdown file.')
          prefix = current.toString() + '\n\n'
        } else if (existing && form?.edit !== true) return fail(409, 'Choose a new name or append to the existing file.')
        content = Buffer.from(prefix + await noteBody(org, actor, source, form!, content.toString().trim()))
      }
      if (!folder && form?.encoding === 'base64' && content.toString('base64') !== form.content) return fail(422, 'Invalid base64 content.')
      if (content.length > max) return fail(413, 'File too large.')
      if (name === context && (content.includes(0) || !Buffer.from(content.toString()).equals(content))) return fail(422, 'Use UTF-8 for README.md.')
      if (!folder) {
        upload = await checkDriveUpload(dir, parent, content)
        if (existing?.sha === upload.id) {
          if (await tipOf(dir) !== parent) return fail(409, 'Team files changed. Refresh before saving.')
          return sendJson(c, { name, sha: parent, url: link(org.name, parent!, name) }, 201)
        }
      }
      if (!parent) await git.init(dir)
      tree = await git.treeWithFiles(dir, parent, [{ path: folder ? name + '/.gitkeep' : name, content }])
      subject = (folder ? 'Create ' : 'Update ') + name
    }
    const publish = () => commitDrive(dir, parent, tree, subject, actor, upload)
    const closeLinks = (move || remove) && (access.restricted(name) || destination && access.restricted(destination))
    const sha = move || remove ? await transaction(async () => {
      // Keep the historical path for deliveries. Live links move with the file or folder.
      const where = "WHERE org_id = ? AND sha IS NULL AND (path = ? OR starts_with(path, ? || '/'))"
      if (destination) await run(`UPDATE team_issue_files SET path = ? || substr(path, length(?::text) + 1) ${where}`,
        destination, name, org.id, name, name)
      else await run(`DELETE FROM team_issue_files ${where}`, org.id, name, name)
      return publish()
    }) : await publish()
    sendJson(c, { name, sha, ...(!folder && !move && !remove ? { url: link(org.name, sha, name) } : {}) }, 201)
  })
}

async function commitDrive(dir: string, parent: string | null, tree: string, subject: string, actor: User, upload?: { id: string; size: number } | { id: string; size: number }[]) {
  const sha = await git.commitTree(dir, tree, parent ? [parent] : [], subject + '\n', signature(actor))
  try { await git.updateRef(dir, 'refs/heads/main', sha, parent ?? git.ZERO) }
  catch (error) {
    if (await tipOf(dir) !== parent) return fail(409, 'Team files changed. Refresh before saving.')
    throw error
  }
  recordDriveCommit(dir, parent, sha, upload)
  return sha
}

// Keep link secrets out of the database. Every request rechecks the issuer and the recipient.
function shareRoutes(r: Router, path: string) {
  async function member(c: Ctx) {
    const { org, actor } = await chatMember(c)
    if (c.viaToken || actor.kind !== 'human') return fail(403, 'Sign in as a team member.')
    return { org, actor }
  }
  // Catch a stale picker after an account switch. Only the session identifies the sender.
  async function submission(c: Ctx) {
    const data = await json(c)
    const { org, actor } = await member(c)
    if (data.viewer !== undefined && data.viewer !== actor.id) return fail(409, 'Account changed. Reopen the conversation.')
    return { org, actor, data }
  }
  r.on('GET', path + '/access', async c => {
    const { org, actor } = await member(c)
    const dir = dirOf(org.id), tip = await tipOf(dir), name = filename(c.url.searchParams.get('name'))
    const access = await driveAccess(org.id, actor, dir, tip)
    const info = access.describe(name)
    if (!await lookup(dir, tip, name)) return fail(404, 'File not found.')
    c.res.setHeader('cache-control', 'private, no-store')
    sendJson(c, info)
  })
  r.on('POST', path + '/access', async c => {
    const { org, actor, data } = await submission(c)
    const dir = dirOf(org.id), name = filename(data.name)
    const sha = await transaction(async () => {
      await requireRunning(org.id)
      const tip = await tipOf(dir), access = await driveAccess(org.id, actor, dir, tip)
      if (!access.admin) return fail(403, 'Only team admins can manage access.')
      if (!await lookup(dir, tip, name)) return fail(404, 'File not found.')
      const tree = await access.change(name, data)
      return commitDrive(dir, tip, tree, 'Access ' + name, actor)
    })
    sendJson(c, { name, sha }, 201)
  })
  r.on('POST', path + '/send', async c => {
    const { org, actor, data } = await submission(c)
    await requireRunning(org.id)
    const name = filename(data.name), dir = dirOf(org.id), sha = await tipOf(dir)
    if (!sha || sha !== data.base) return fail(409, 'Refresh before sharing.')
    const access = await driveAccess(org.id, actor, dir, sha)
    access.requireWrite(name)
    if (access.restricted(name)) {
      const target = data.personal ?? data.recipient
      if (typeof target === 'string') {
        const who = await userByName(target)
        if (!who || !access.recipient(name, who.owner_id ?? who.id)) return fail(403, 'No access for this recipient.')
      } else if (!access.visibleToAll(name)) return fail(403, 'Send restricted files directly to authorized members.')
    }
    const entry = await lookup(dir, sha, name) ?? fail(404, 'File not found.')
    const note = typeof data.note === 'string' ? data.note.trim() : ''
    if (note.length > 500 || note.includes('\0')) return fail(422, 'Invalid note.')
    const folder = entry.type === 'tree'
    const url = `/spaces/${org.name}/chat?${folder ? 'folder' : 'file'}=${encodeURIComponent(name)}`
    const body = (folder ? '📁 ' : '📄 ') + leaf(name) + '\n' + url + (note ? '\n' + note : '')
    if (data.personal != null) {
      const login = data.personal
      if (typeof login !== 'string' || data.recipient != null || data.group != null || data.subgroup != null)
        return fail(422, 'Choose one recipient.')
      if (body.length > 1000) return fail(422, 'Write up to 1000 characters.')
      const id = await transaction(async () => {
        const owner = await userByName(login)
        if (!owner || owner.kind !== 'human' || owner.id === actor.id || !await roleIn(owner, org.id) || !await roleIn(actor, org.id))
          return fail(404, 'Team member not found.')
        await requireRunning(org.id)
        return askPersonal(org.id, owner.id, actor.id, body, false)
      })
      return sendJson(c, { id }, 201)
    }
    return deliverToChat(c, org, actor, data, { id: null, body })
  })
}

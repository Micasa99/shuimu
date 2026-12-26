// References to platform objects (docs/design.md §6.1): owner/repo, owner/repo#12, owner/repo@<sha>, and #12 in a channel
// that references a repository. Text inside code is not read for them.
export type Ref = { repo: string; number?: number; sha?: string }

// The grammar, shared by the index (refsIn), mentions (community.ts) and the links in rendered text (render.ts).
const NAME = '[A-Za-z0-9][A-Za-z0-9._-]*'
export const FULL = new RegExp(`(?<![\\w./@:#-])(${NAME})/(${NAME})(?:#(\\d+)|@([0-9a-f]{7,40}))?(?![\\w/@-])`, 'g')
export const LOCAL = /(?<![\w/&#-])#(\d+)\b/g
export const MENTION = /(?<![\w/@.])@([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)/g
// Text with its code taken out (fenced blocks, ``` or ~~~, and inline code): nothing in code is a reference or a mention.
export const plain = (text: string) => text.replace(/(```|~~~)[\s\S]*?\1/g, ' ').replace(/`[^`\n]*`/g, ' ')
const ONE = new RegExp(`^(${NAME})/(${NAME})(?:#(\\d+)|@([0-9a-f]{7,40}))?$`)

export const refText = (r: Ref) => r.repo + (r.number ? `#${r.number}` : r.sha ? `@${r.sha}` : '')
export const make = (owner: string, name: string, n?: string, sha?: string): Ref | null => {
  const repo = `${owner}/${name.replace(/\.+$/, '')}`
  return repo.endsWith('/') ? null : { repo, ...(n ? { number: Number(n) } : {}), ...(sha ? { sha } : {}) }
}

// One reference given on its own (a thread's, an ask's, a channel's), or null.
export function parseRef(s: string): Ref | null {
  const m = ONE.exec(s.trim())
  return m ? make(m[1], m[2], m[3], m[4]) : null
}

// The references a message makes, each once, in order. `here` is the channel's repository, for #12.
export function refsIn(text: string, here?: string | null): Ref[] {
  const bare = plain(text)
  const out = new Map<string, Ref>()
  for (const m of bare.matchAll(FULL)) {
    const r = make(m[1], m[2], m[3], m[4])
    if (r) out.set(refText(r), r)
  }
  if (here) for (const m of bare.matchAll(LOCAL)) out.set(`${here}#${m[1]}`, { repo: here, number: Number(m[1]) })
  return [...out.values()]
}

// 草稿的附件。开放以前没有仓库，文件先放在数据目录的 drafts/<题目>/<哪一段>/ 下，只有一起写的人和主办方拿得到；开放时和题面一起写进仓库。
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cleanPath, fail } from './core.ts'
import { DATA } from './db.ts'

// 开放以后在仓库里的位置，和提交表打包出来的三个目录一致
export const DIRS = { problem: '01_problem/baseline', context: '02_context', checks: '03_verify/checks' } as const
export type Part = keyof typeof DIRS
export type Kept = { part: Part; name: string; size: number }
const MB = 1024 * 1024, room = (id: string) => join(DATA, 'drafts', id)
export const isPart = (x: string): x is Part => Object.hasOwn(DIRS, x)
export async function draftFiles(id: string): Promise<Kept[]> {
  const list = await Promise.all((Object.keys(DIRS) as Part[]).map(async part => Promise.all((await readdir(join(room(id), part)).catch(() => [] as string[])).sort().map(async name => ({ part, name, size: (await stat(join(room(id), part, name))).size })))))
  return list.flat()
}
// 只认已经在的文件名，不拿地址里的字去拼路径
export async function draftFile(id: string, part: string, name: string) {
  const f = (await draftFiles(id)).find(x => x.part === part && x.name === name)
  return f ? readFile(join(room(id), f.part, f.name)) : undefined
}
export async function keepFiles(id: string, part: Part, files: { name: string; data: Buffer }[]) {
  if (!files.length) return
  const here = await draftFiles(id), names = files.map(f => { const n = f.name.normalize('NFC').split(/[\\/]/).at(-1)!.trim(); return n.length <= 120 && !n.startsWith('.') && cleanPath(n) === n ? n : fail(422, `文件名「${f.name}」用不了，请改名后再传。`) })
  const after = here.filter(x => !(x.part === part && names.includes(x.name)))
  if (files.some(f => f.data.length > 20 * MB)) fail(413, '每件附件不超过 20 MB。更大的数据请在正文里写清从哪里取。')
  if (after.filter(x => x.part === part).length + new Set(names).size > 5) fail(422, '每一段最多放 5 件附件。')
  if ([...after.map(x => x.size), ...files.map(f => f.data.length)].reduce((a, b) => a + b, 0) > 40 * MB) fail(413, '三段的附件合起来不超过 40 MB。')
  await mkdir(join(room(id), part), { recursive: true })
  for (const [i, f] of files.entries()) await writeFile(join(room(id), part, names[i]), f.data)
}
export const dropFile = async (id: string, part: string, name: string) => { const f = (await draftFiles(id)).find(x => x.part === part && x.name === name); if (f) await rm(join(room(id), f.part, f.name)) }
export const dropFiles = (id: string) => rm(room(id), { recursive: true, force: true })
export const toCommit = async (id: string) => Promise.all((await draftFiles(id)).map(async f => ({ path: `${DIRS[f.part]}/${f.name}`, content: await readFile(join(room(id), f.part, f.name)) })))

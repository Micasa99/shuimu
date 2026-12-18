// Server-only. A Seafile upload link and its temporary upload URL both grant access.
// Never expose either in errors, records or browser responses.
import { lstatSync, readFileSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'

const origin = 'https://cloud.tsinghua.edu.cn'
const configPath = () => process.env.SHUIMU_CLOUD_CONFIG ?? join(homedir(), '.config/shuimu-submission/cloud.json')

// Configuration presence only. Invalid or unreadable settings must never silently
// downgrade an intended cloud submission to a different storage provider.
export function cloudMode() {
  const env = process.env
  if (env.SB_CLOUD_TOKEN !== undefined || env.SB_CLOUD_DIR !== undefined) return 'seafile'
  if (env.SHUIMU_CLOUD_FOLDER !== undefined) return 'folder'
  if (env.SHUIMU_CLOUD_CONFIG !== undefined) return 'seafile'
  try { lstatSync(configPath()) } catch (e) {
    if (e.code === 'ENOENT') return 'none'
  }
  return 'seafile'
}

function check(ok) {
  if (!ok) throw new Error('Invalid archive or response')
}

function config(mode) {
  const { SB_CLOUD_TOKEN, SB_CLOUD_DIR, SHUIMU_CLOUD_FOLDER } = process.env
  if (mode === 'folder') {
    check(isAbsolute(SHUIMU_CLOUD_FOLDER))
    return { folder: SHUIMU_CLOUD_FOLDER }
  }
  let token = SB_CLOUD_TOKEN
  let parent = SB_CLOUD_DIR ?? '/'
  if (token === undefined && SB_CLOUD_DIR === undefined) {
    const path = configPath()
    check(isAbsolute(path) && lstatSync(path).isFile())
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    check(typeof parsed.uploadLink === 'string')
    const link = new URL(parsed.uploadLink)
    check(link.origin === origin && !link.username && !link.password && !link.search && !link.hash)
    token = /^\/u\/d\/([A-Za-z0-9_-]+)\/?$/.exec(link.pathname)?.[1]
    parent = parsed.parentDir === undefined ? '/' : parsed.parentDir
  }
  check(typeof token === 'string' && /^[A-Za-z0-9_-]{1,512}$/.test(token))
  check(typeof parent === 'string' && parent.startsWith('/') && !/[\p{Cc}\\]/u.test(parent))
  check(!parent.split('/').some(s => s === '.' || s === '..'))
  return { token, parent }
}

function checkedFiles(receipt, files) {
  check(typeof receipt === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(receipt))
  check(Array.isArray(files) && files.length > 0)
  const paths = new Set()
  return files.map(({ path, bytes }) => {
    check(bytes instanceof Uint8Array && typeof path === 'string')
    const key = path.normalize('NFC')
    const parts = key.split('/')
    check(parts.length >= 2 && ['01_problem','02_context','03_verify'].includes(parts[0]))
    check(parts.every(part => part && part !== '.' && part !== '..' &&
      !/[\p{Cc}\\:"<>|?*]/u.test(part) && Buffer.byteLength(part) <= 255))
    const lower = key.toLowerCase()
    check(!paths.has(lower))
    paths.add(lower)
    return { path:key, name:parts.at(-1), bytes }
  })
}

async function request(url, body) {
  const result = await fetch(url, {
    method:body ? 'POST' : 'GET', body, redirect:'error', credentials:'omit',
    signal:AbortSignal.timeout(body ? 180000 : 15000)
  })
  check(result.ok && !result.redirected)
  return result.json()
}

async function upload({ token, parent }, receipt, files) {
  const info = await request(origin + '/api/v2.1/upload-links/' + token + '/upload/')
  const url = new URL(info.upload_link)
  check(url.origin === origin && !url.username && !url.password && !url.hash &&
    /^\/seafhttp\/upload-api\/[A-Za-z0-9_-]+\/?$/.test(url.pathname))
  url.searchParams.set('ret-json', '1')
  // Receipt is derived from the full submission including its attachments.
  // A retry reuses the same directory and filenames, even after partial failure.
  for (const { path, name, bytes } of files) {
    const data = new FormData()
    data.set('parent_dir', parent)
    data.set('relative_path', receipt + '/' + dirname(path))
    data.set('replace', '1')
    data.set('file', new Blob([bytes], { type:'application/octet-stream' }), name)
    const rows = await request(url.href, data)
    check(Array.isArray(rows) && rows.length === 1)
    const [file] = rows
    check(typeof file.id === 'string' && file.id && file.name?.normalize('NFC') === name &&
      file.size === bytes.byteLength)
  }
}

// Publish a complete directory in one rename. Never replace a previously
// published submission with different files or traverse symlinks on retry.
async function syncFolder({ folder }, receipt, files) {
  const root = await realpath(folder)
  const destination = join(root, receipt)
  const existing = await lstat(destination).catch(err => {
    if (err.code !== 'ENOENT') throw err
  })
  if (existing) {
    check(existing.isDirectory())
    for (const { path, bytes } of files) {
      const target = join(destination, path)
      check(await realpath(target) === target && (await lstat(target)).isFile())
      check((await readFile(target)).equals(bytes))
    }
    return
  }
  const stage = await mkdtemp(join(root, '.shuimu-'))
  try {
    for (const { path, bytes } of files) {
      const target = join(stage, path)
      await mkdir(dirname(target), { recursive:true, mode:0o700 })
      await writeFile(target, bytes, { flag:'wx', mode:0o600 })
    }
    await rename(stage, destination)
  } finally {
    await rm(stage, { recursive:true, force:true })
  }
}

export async function archive(receipt, files) {
  const mode = cloudMode()
  if (mode === 'none') return null
  try {
    const entries = checkedFiles(receipt, files)
    const write = mode === 'folder' ? syncFolder : upload
    await write(config(mode), receipt, entries)
    return { path:receipt + '/' }
  } catch {
    throw new Error('未能确认云盘归档，请检查云盘配置、目录权限和网络。')
  }
}

if (import.meta.main) {
  const mode = cloudMode()
  try {
    if (mode !== 'none') config(mode)
    console.log({ none:'未配置清华云盘。', folder:'已设置本机同步目录路径。', seafile:'仅上传链接和目录格式有效。' }[mode])
    console.log('本次只检查配置格式，没有访问云盘。')
  } catch {
    console.error('云盘配置无效或不可读。请检查 CLOUD.md 中的配置格式。')
    process.exitCode = 1
  }
}

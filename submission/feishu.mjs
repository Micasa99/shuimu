import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { errorOf, labels, options } from '../public/submit/form.js'
import { archive, cloudMode } from './cloud.mjs'
import { makePackage } from '../public/submit/package.js'

const run = promisify(execFile)
const settings = process.env.SHUIMU_CONFIG || join(homedir(), '.config/shuimu-submission/base.json')
const trial = process.env.SHUIMU_TRIAL === '1'
const retry = '暂未确认飞书收件。请保留原内容和附件，稍后重试，系统会先核对已有记录。'
async function config() {
  const { profile, base, table } = JSON.parse(await readFile(settings, 'utf8'))
  if (!/^[a-zA-Z0-9_-]+$/.test(profile || '') || !/^[a-zA-Z0-9]+$/.test(base || '') || !/^tbl\w+$/.test(table || '')) throw new Error()
  return { profile, base, table }
}
export async function configured() {
  return config().then(() => true, () => false)
}
function failure(status, publicMessage, field) {
  return Object.assign(new Error(publicMessage), { status, publicMessage, field })
}
function knownData(payload) {
  return Object.fromEntries(Object.keys(labels).map(k => {
    const v = payload[k] ?? (['compute','verify'].includes(k) ? [] : '')
    const error = errorOf(k, v)
    if (error) throw failure(422, error, k)
    return [k, Array.isArray(v) ? options[k].filter(x => v.includes(x)) : (v || '').trim()]
  }))
}

// The CLI keeps authentication in the OS user profile. No shell or submitted text in argv.
async function lark(cwd) {
  const { profile, base, table } = await config()
  return async (cmd, ...args) => {
    try {
      const { stdout } = await run('lark-cli', ['base', '+' + cmd, '--profile', profile, '--as', 'user',
        '--base-token', base, '--table-id', table, '--format', 'json', ...args], {
        cwd, timeout: cmd === 'record-upload-attachment' ? 240000 : 40000, maxBuffer: 2 ** 20,
        env: {...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(SHUIMU|SB)_/.test(k))), LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1', LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1'}
      })
      const out = JSON.parse(stdout)
      if (out.ok !== true || out.identity !== 'user' || out.data.ignored_fields?.length) throw new Error()
      return out.data
    } catch (e) {
      let kind = 'response'
      try {
        const error = JSON.parse(e.stderr).error
        kind = [error.type, error.subtype, error.code].filter(Boolean).join(' ')
      } catch { if (e.killed) kind = 'timeout' }
      console.error('飞书操作未成功', cmd, kind)
      throw failure(502, retry)
    }
  }
}

const projection = ['收件编号', '收件状态', '征题材料包', '云盘目录']
const projectionFlags = projection.flatMap(s => ['--field-id', s])
function parseRow(result, receipt) {
  if (!Array.isArray(result.data) || result.has_more || result.data.length > 1) throw failure(502, retry)
  if (!projection.every(name => result.fields?.includes(name))) throw failure(502, retry)
  if (!result.data.length) return null
  if (!projection.every(name => result.fields.indexOf(name) in result.data[0])) throw failure(502, retry)
  const [id] = result.record_id_list
  const [key, status, files, folder] = projection.map(field => result.data[0][result.fields.indexOf(field)])
  if (!id || key !== receipt) throw failure(502, retry)
  if (files != null && !Array.isArray(files)) throw failure(502, retry)
  const attached = files?.some(f => f.name === receipt + '.zip') || false
  if (files?.length && !attached) throw failure(502, retry)
  return { id, complete: [status].flat().includes('已收齐'), attached, folder }
}

// One writer per service. A failed attachment can resume on the same row, even after restart.
let lastWrite = Promise.resolve()
export async function submit(payload, files = {}, user) {
  if (!user?.id || payload.userId !== user.id) throw failure(401, '请重新登录。')
  const data = knownData(payload)
  const storage = cloudMode()
  if (storage !== payload.storage) throw failure(409, '附件接收位置有变化，请重新打开预览并确认。')
  const hasFiles = Object.values(files).some(group => [group].flat().length)
  if (storage === 'none' && hasFiles && payload.allowFeishu !== true) throw failure(422, '请确认使用飞书接收附件，或移除文件后提交。')
  const {blob, manifest} = await makePackage(data, files)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const hash = createHash('sha256').update(JSON.stringify([user.id,storage,data])).update(bytes).digest('hex')
  const receipt = (trial ? 'DEMO-' : 'SM-') + hash.slice(0, 20).toUpperCase()
  const op = lastWrite.then(() => store({data, bytes, receipt, manifest, storage, user}))
  lastWrite = op.catch(() => {})
  return op
}
async function store({data, bytes, receipt, manifest, storage, user}) {
  const cwd = await mkdtemp(join(tmpdir(), 'shuimu-'))
  try {
    const base = await lark(cwd)
    const filter = JSON.stringify({logic:'and', conditions:[['收件编号','==',receipt]]})
    const lookup = async () => parseRow(await base('record-list', ...projectionFlags, '--filter-json', filter, '--limit','2'),receipt)
    const write = async (fields, id) => {
      await writeFile(join(cwd,'row.json'),JSON.stringify(fields),{mode:0o600})
      return base('record-upsert', ...(id ? ['--record-id', id] : []), '--json','@row.json')
    }
    let row = await lookup()
    if (!row) {
      const fields = Object.fromEntries(Object.entries(data).filter(([,v])=>v.length).map(([k,v]) => [labels[k],v]))
      fields.登录标识 = user.provider + '-' + user.id
      fields.院系与课题组 = [data.department, data.lab].filter(Boolean).join(' · ')
      fields.文件清单 = manifest.map(f => f.path).join('\n')
      const created = await write({...fields, 收件编号:receipt, 收件状态:'材料上传中', 筛选状态:trial?'联调示例':'待评估'})
      const id = created.record?.id || created.record?.record_id
      row = id ? {id, attached:false, complete:false} : await lookup()
      if (!row) throw failure(502, retry)
    }
    const read = async () => parseRow(await base('record-get','--record-id',row.id,...projectionFlags),receipt)
    const cloud = storage !== 'none'
    const folder = (storage === 'folder' ? '同步目录/' : '清华云盘/') + receipt + '/'
    if (cloud && row.folder !== folder) {
      try {
        if (storage !== cloudMode() || !(await archive(receipt,manifest))?.path) throw new Error()
      } catch {
        throw failure(502, '飞书已记录文字，云盘未确认收齐。请保留原文与文件，待筹备组核对云盘配置后重试。')
      }
      await write({云盘目录:folder},row.id)
      if ((await read())?.folder !== folder) throw failure(502,retry)
    }
    if (!cloud && !row.attached) {
      const filename = receipt + '.zip'
      await writeFile(join(cwd, filename), bytes, { mode:0o600 })
      await base('record-upload-attachment','--record-id',row.id,'--field-id','征题材料包','--file',filename)
      if (!(await read())?.attached) throw failure(502,retry)
    }
    if (!row.complete) {
      await write({收件状态:'已收齐'},row.id)
      const check = await read()
      if (!check?.complete || (cloud ? check.folder!==folder : !check.attached)) throw failure(502, retry)
    }
    return {receipt, storage}
  } finally {
    await rm(cwd, { recursive:true, force:true })
  }
}

// Optional operator check. Reads only field definitions, never submitted records.
if (import.meta.main) {
  const { fields } = await import('./schema.mjs')
  try {
    const base = await lark(import.meta.dirname)
    const actual = (await base('field-list')).fields
    for (const expected of fields) {
      const found = actual.find(f => f.name === expected.name)
      if (found?.type !== expected.type || !!found.multiple !== !!expected.multiple ||
        expected.options?.some(o => !found.options?.some(item => item.name === o.name))) {
        console.error('请核对飞书字段', expected.name)
        process.exitCode = 1
      }
    }
    if (!process.exitCode) console.log('飞书表格可读，' + fields.length + ' 个字段与征题表一致。')
  } catch {
    console.error('未能读取飞书表结构，请检查服务端配置和飞书登录状态。')
    process.exitCode = 1
  }
}

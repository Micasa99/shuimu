import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { archive, cloudMode } from './cloud.mjs'

const token = 'testing-shared-token'
const origin = 'https://cloud.tsinghua.edu.cn'
const uploadLink = origin + '/u/d/' + token + '/'
const target = origin + '/seafhttp/upload-api/testing-short-token'
const receipt = 'SM-CLOUD-TEST'
const files = [
  { path:'01_problem/README.md', bytes:Buffer.from('# 声学') },
  { path:'01_problem/baseline/样本 1.dat', bytes:new Uint8Array([0, 254, 17]) },
  { path:'02_context/SETUP.md', bytes:Buffer.from('现场') },
  { path:'03_verify/VERIFY.md', bytes:Buffer.from('如何检验') }
]
function redacted(error) {
  assert.match(error.message, /未能确认云盘归档/)
  assert.doesNotMatch(error.stack, /testing-|tsinghua|声学|PRIVATE/)
  assert.equal(error.cause, undefined)
  return true
}

async function isolate(t) {
  const home = await mkdtemp(join(tmpdir(), 'test-shuimu-cloud-'))
  const path = join(home, '.config/shuimu-submission/cloud.json')
  const keys = ['HOME', 'SB_CLOUD_TOKEN', 'SB_CLOUD_DIR', 'SHUIMU_CLOUD_FOLDER', 'SHUIMU_CLOUD_CONFIG']
  const old = keys.map(key => [key, process.env[key]])
  for (const key of keys) delete process.env[key]
  process.env.HOME = home
  t.after(async () => {
    for (const [key, value] of old) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(home, { recursive:true, force:true })
  })
  // Every test replaces fetch before invoking the module. No traffic leaves this process.
  const calls = []
  const mock = t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    if (init.method === 'GET') return Response.json({ upload_link:target })
    const file = init.body.get('file')
    return Response.json([{ name:file.name, size:file.size, id:'file-id' }])
  })
  await mkdir(join(home, '.config/shuimu-submission'), { recursive:true })
  const set = async (data = { uploadLink }) => writeFile(path, JSON.stringify(data))
  return { home, path, set, calls, mock }
}

test('未设置不联网，空配置、坏链接、不可读或指定路径失效时拒绝降级', async t => {
  const { calls, path, set } = await isolate(t)
  assert.equal(cloudMode(), 'none')
  assert.equal(await archive(receipt, files), null)
  await writeFile(path, '{"uploadLink":"PRIVATE')
  assert.equal(cloudMode(), 'seafile')
  await assert.rejects(archive(receipt, files), redacted)
  for (const data of [
    {}, { uploadLink:uploadLink.replace('https:', 'http:') },
    { uploadLink:uploadLink.replace('.cn/', '.cn.example.org/') },
    { uploadLink:uploadLink.replace('u/d/', 'd/') },
    { uploadLink, parentDir:'relative/path' }, { uploadLink, parentDir:'/a/../b' }
  ]) {
    await set(data)
    await assert.rejects(archive(receipt, files), redacted)
  }
  process.env.SHUIMU_CLOUD_CONFIG = path + '.missing'
  assert.equal(cloudMode(), 'seafile')
  await assert.rejects(archive(receipt, files), redacted)
  assert.equal(calls.length, 0)
})

test('Seafile 按收件编号和目录发送 UTF-8 文件名及原始字节，返回相对路径', async t => {
  const { set, calls } = await isolate(t)
  await set({ uploadLink, parentDir:'/挑战赛/征题' })
  assert.equal(cloudMode(), 'seafile')
  assert.equal(calls.length, 0)
  const result = await archive(receipt, files)
  assert.deepEqual(result, { path:receipt + '/' })
  assert.equal(calls.length, files.length + 1)
  assert.equal(calls[0].url, origin + '/api/v2.1/upload-links/' + token + '/upload/')
  assert.equal(calls[0].init.method, 'GET')
  assert.ok(calls.every(({ init }) => init.redirect === 'error' && init.credentials === 'omit'))
  for (const [idx, entry] of files.entries()) {
    const { url, init } = calls[idx + 1]
    assert.equal(url, target + '?ret-json=1')
    const path = entry.path.split('/')
    const name = path.pop()
    assert.equal(init.method, 'POST')
    assert.equal(init.body.get('parent_dir'), '/挑战赛/征题')
    assert.equal(init.body.get('relative_path'), receipt + '/' + path.join('/'))
    assert.equal(init.body.get('replace'), '1')
    const file = init.body.get('file')
    assert.equal(file.name, name)
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), new Uint8Array(entry.bytes))
  }
  await archive(receipt, files)
  assert.equal(calls[1].init.body.get('relative_path'), calls[files.length + 2].init.body.get('relative_path'))
})

test('环境变量可覆盖本机配置，错误变量不回退', async t => {
  const { calls } = await isolate(t)
  process.env.SB_CLOUD_TOKEN = ''
  assert.equal(cloudMode(), 'seafile')
  await assert.rejects(archive(receipt, files), redacted)
  process.env.SB_CLOUD_TOKEN = token
  await archive(receipt, files)
  assert.equal(calls.length, 5)
  assert.equal(calls[1].init.body.get('parent_dir'), '/')
})

test('凭据和材料仅发往清华云盘指定 HTTPS 接口，外部地址、重定向与错误回执均失败', async t => {
  const { set, mock } = await isolate(t)
  await set()
  for (const url of [
    'https://other.example/seafhttp/upload-api/testing-short-token',
    target.replace('https:', 'http:'),
    target.replace('https://', 'https://PRIVATE@'),
    target.replace('upload-api/', 'other/')
  ]) {
    let count = 0
    mock.mock.mockImplementation(async () => { count++; return Response.json({ upload_link:url }) })
    await assert.rejects(archive(receipt, files), redacted)
    assert.equal(count, 1)
  }
  for (const bad of [
    () => Response.redirect('https://other.example/PRIVATE', 302),
    () => new Response('PRIVATE', { status:401 }),
    () => new Response('登录页 PRIVATE'),
    () => Response.json([{ name:'README.md', size:0, id:'id' }]),
    () => Response.json([{ name:'README (1).md', size:files[0].bytes.length, id:'id' }]),
    () => { throw new Error('failed ' + target) }
  ]) {
    mock.mock.mockImplementation(async (url, init) => init.method === 'GET' ? Response.json({ upload_link:target }) : bad())
    await assert.rejects(archive(receipt, files), redacted)
  }
})

test('上传前拦截越界路径、控制符和重名，避免半份投稿', async t => {
  const { set, calls } = await isolate(t)
  await set()
  for (const path of ['outside.txt', '01_problem/../oops', '02_context/\\bad', '03_verify/\0', '01_problem/readme.md']) {
    await assert.rejects(archive(receipt, [...files, { path, bytes:new Uint8Array() }]), redacted)
  }
  await assert.rejects(archive('../outside', files), redacted)
  assert.equal(calls.length, 0)
})

test('本机同步目录整份写入，重试复用，已有目录和符号链接不可被覆盖', async t => {
  const { home, calls } = await isolate(t)
  const folder = join(home, '同步')
  process.env.SHUIMU_CLOUD_FOLDER = folder
  assert.equal(cloudMode(), 'folder')
  await assert.rejects(archive(receipt, files), redacted)
  await mkdir(folder)
  for (let i = 0; i < 2; i++) assert.deepEqual(await archive(receipt, files), { path:receipt + '/' })
  assert.deepEqual(await readdir(folder), [receipt])
  for (const item of files) assert.ok((await readFile(join(folder, receipt, item.path))).equals(item.bytes))
  await assert.rejects(archive(receipt, [{ ...files[0], bytes:Buffer.from('other') }]), redacted)
  assert.deepEqual(await readFile(join(folder, receipt, files[0].path)), files[0].bytes)
  await symlink(join(folder, receipt), join(folder, 'Symlink'))
  await assert.rejects(archive('Symlink', files), redacted)
  assert.equal(calls.length, 0)
})

test('三段文档及各段附件按材料包清单写入，保留原文和重名文件，联系人仅在表中', async t => {
  const { home, calls } = await isolate(t)
  const { makePackage } = await import('../public/submit/package.js')
  const folder = join(home, 'test-sync')
  await mkdir(folder)
  process.env.SHUIMU_CLOUD_FOLDER = folder
  const { manifest } = await makePackage({
    title:'任意研究问题', domain:'数学', problem:'让排版保持 **原样**', context:'CPU 两小时', checks:'专家复核',
    contact:'PRIVATE', email:'PRIVATE@example.invalid'
  }, {
    baselineFile:[new File(['1'], '样本.txt'), new File(['2'], '样本.txt')],
    contextFile:[new File(['机型信息'], 'SETUP.md')],
    checksFile:[new File(['正例反例'], '用例.txt')]
  })
  const { path } = await archive(receipt, manifest)
  assert.equal(manifest.length, 7)
  for (const entry of manifest) {
    const bytes = await readFile(join(folder, path, entry.path))
    assert.ok(bytes.equals(entry.bytes))
    assert.doesNotMatch(bytes.toString(), /PRIVATE/)
  }
  assert.match(await readFile(join(folder, path, '01_problem/README.md'), 'utf8'), /\*\*原样\*\*/)
  assert.match(await readFile(join(folder, path, '02_context/SETUP.md'), 'utf8'), /CPU 两小时/)
  assert.equal(calls.length, 0)
})

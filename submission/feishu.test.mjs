import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

// Written as a standalone executable in a temporary directory. No real CLI or credentials.
function fakeLark() {
  const { readFileSync, writeFileSync } = require('node:fs')
  const assert = require('node:assert/strict')
  const { STATE, FAULT } = process.env
  const state = JSON.parse(readFileSync(STATE, 'utf8'))
  const [service, cmd, ...args] = process.argv.slice(2)
  const opt = k => args.includes(k) ? args[args.indexOf(k) + 1] : undefined
  assert.equal(service, 'base')
  assert.equal(opt('--profile'), 'test-only')
  assert.equal(opt('--as'), 'user')
  assert.equal(opt('--base-token'), 'fakeBase')
  assert.equal(opt('--table-id'), 'tblFake')
  assert.ok(!args.join(' ').includes('private@example.invalid'))
  const id = opt('--record-id')
  const row = state.rows.find(r => r.id === id)
  const event = { cmd, id }
  state.events.push(event)
  const save = () => writeFileSync(STATE, JSON.stringify(state))
  function fail() {
    save()
    console.error(JSON.stringify({ error: { type: 'simulated', message: 'PRIVATE_ERROR' } }))
    process.exit(1)
  }
  // Return columns in a different order and use the list representation of a select field.
  function project(rows) {
    return {
      fields: ['收件状态', '征题材料包', '收件编号', '云盘目录'],
      record_id_list: rows.map(r => r.id),
      data: rows.map(r => [[r.fields.收件状态], r.files, r.fields.收件编号, r.fields.云盘目录||null]),
      has_more: FAULT === 'ambiguous',
    }
  }
  let data
  if (cmd === '+record-list') {
    const [field, op, key] = JSON.parse(opt('--filter-json')).conditions[0]
    assert.deepEqual([field, op], ['收件编号', '=='])
    data = project(state.rows.filter(r => r.fields.收件编号 === key))
  } else if (cmd === '+record-get') {
    data = project([row])
  } else if (cmd === '+record-upsert') {
    const fields = JSON.parse(readFileSync(opt('--json').slice(1), 'utf8'))
    event.fields = fields
    if (id) Object.assign(row.fields, fields)
    else state.rows.push({ id: 'rec' + state.rows.length, fields, files: [] })
    data = { record: { id: id || state.rows.at(-1).id } }
  } else if (cmd === '+record-upload-attachment') {
    if (FAULT === 'before-upload') fail()
    assert.equal(opt('--field-id'), '征题材料包')
    const name = opt('--file')
    assert.equal(name, row.fields.收件编号 + '.zip')
    const zip = readFileSync(name)
    assert.equal(zip.readUInt32LE(), 0x04034b50)
    assert.ok(zip.includes('01_problem/baseline/sample.csv'))
    assert.ok(!zip.includes('private@example.invalid'))
    row.files.push({ name })
    if (FAULT === 'lost-ack') fail()
    data = {}
  } else throw new Error('Unexpected operation ' + cmd)
  save()
  console.log(JSON.stringify({ ok: true, identity: 'user', data }))
}

// Import the adapter only in a fresh child with a new HOME, a fake config, and no inherited PATH.
// Reusing the same fake table across child processes also exercises retries after a restart.
const client = `
  import { configured, submit } from ${JSON.stringify(new URL('./feishu.mjs', import.meta.url).href)}
  import { example } from ${JSON.stringify(new URL('../public/submit/example.js', import.meta.url).href)}
  import assert from 'node:assert/strict'
  assert.equal(await configured(), true)
  const jobs = JSON.parse(process.argv[1])
  const results = await Promise.all(jobs.map(async ({fields, csv = 'a,b'}) => {
    const input = { ...example, userId:'test', storage:'none', allowFeishu:true, department:'气象系', lab:'测试课题组', contact:'示例', email:'private@example.invalid', ...fields }
    try {
      return await submit(input, { baselineFile:[new File([csv], 'sample.csv')] }, {id:'test',provider:'feishu'})
    } catch (e) {
      if (!e.publicMessage) throw e
      return { status:e.status, field:e.field, message:e.publicMessage }
    }
  }))
  console.log(JSON.stringify(results))
`

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-test-'))
  t.after(() => rm(dir, { recursive:true, force:true }))
  const settings = join(dir, 'test.json')
  const state = join(dir, 'state.json')
  await writeFile(settings, JSON.stringify({ profile:'test-only', base:'fakeBase', table:'tblFake' }))
  await writeFile(state, JSON.stringify({ rows:[], events:[] }))
  await writeFile(join(dir, 'lark-cli'), '#!' + process.execPath + '\n(' + fakeLark.toString() + ')()', { mode:0o700 })
  return async (jobs = [{}], fault = '', extra={}) => {
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', client, JSON.stringify(jobs)], {
      cwd:dir, timeout:15000,
      env:{ HOME:dir, PATH:dir, TMPDIR:dir, SHUIMU_CONFIG:settings, STATE:state, FAULT:fault, ...extra },
    })
    assert.deepEqual((await readdir(dir)).filter(name => name.startsWith('shuimu-')), [])
    return { ...JSON.parse(await readFile(state, 'utf8')), results:JSON.parse(stdout) }
  }
}

test('concurrent equivalent submissions produce one receipt and cannot set review fields', async t => {
  const run = await fixture(t)
  const { results, rows, events } = await run([
    { fields:{ title:'  气压预测  ', compute:['GPU','普通电脑'], 筛选状态:'暂缓', 收件编号:'forged', 收件状态:'已收齐', 评估备注:'forged' } },
    { fields:{ title:'气压预测', compute:['普通电脑','GPU'] } },
  ])
  assert.match(results[0].receipt, /^SM-[A-F0-9]{20}$/)
  assert.deepEqual(results[0], results[1])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].files.length, 1)
  assert.equal(rows[0].fields.收件编号, results[0].receipt)
  assert.equal(rows[0].fields.筛选状态, '待评估')
  assert.equal(rows[0].fields.收件状态, '已收齐')
  assert.equal(rows[0].fields.评估备注, undefined)
  assert.equal(rows[0].fields.问题名称, '气压预测')
  assert.deepEqual(events.filter(e => e.fields).map(e => e.fields.收件状态), ['材料上传中', '已收齐'])
})

for (const fault of ['before-upload', 'lost-ack']) {
  test('retry after restart reuses the original row and never duplicates the attachment: ' + fault, async t => {
    const run = await fixture(t)
    const failed = await run([{}], fault)
    assert.equal(failed.results[0].status, 502)
    assert.doesNotMatch(failed.results[0].message, /PRIVATE_ERROR/)
    assert.equal(failed.rows[0].fields.收件状态, '材料上传中')
    assert.equal(failed.rows[0].files.length, fault === 'lost-ack' ? 1 : 0)
    const { rows, results, events } = await run()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].files.length, 1)
    assert.equal(rows[0].fields.收件状态, '已收齐')
    assert.equal(results[0].receipt, failed.rows[0].fields.收件编号)
    assert.equal(events.filter(e => e.cmd === '+record-upload-attachment').length, fault === 'lost-ack' ? 1 : 2)
  })
}

test('changing file bytes changes the receipt, a byte-identical retry is read-only', async t => {
  const run = await fixture(t)
  const { results, rows, events } = await run([{}, {csv:'a,c'}, {}])
  assert.equal(rows.length, 2)
  assert.notEqual(results[0].receipt, results[1].receipt)
  assert.equal(results[0].receipt, results[2].receipt)
  assert.equal(events.filter(e => e.fields).length, 4)
})

test('invalid fields fail locally, ambiguous lookups fail before any write', async t => {
  const run = await fixture(t)
  const invalid = [{email:'bad'}, {compute:['GPU','GPU']}, {verify:['made-up']}, {title:'  '},{checks:' '},{context:''}]
  const { events, results } = await run(invalid.map(fields => ({fields})))
  assert.deepEqual(events, [])
  assert.deepEqual(results.map(e => [e.status, e.field]), invalid.map(fields => [422, Object.keys(fields)[0]]))
  const ambiguous = await run([{}], 'ambiguous')
  assert.equal(ambiguous.results[0].status, 502)
  assert.deepEqual(ambiguous.events, [{cmd:'+record-list'}])
})


test('有云盘时飞书保存正文、身份和路径，云盘失败不会改传飞书附件',async t=>{
  const run = await fixture(t)
  const root=await mkdtemp(join(tmpdir(),'intake-cloud-test-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const jobs=[{fields:{storage:'folder',allowFeishu:false,登录标识:'forged',context:'**实际设备**',checks:'验证原文'}}]
  const failed=await run(jobs,'',{SHUIMU_CLOUD_FOLDER:join(root,'missing')})
  assert.equal(failed.results[0].status,502)
  assert.equal(failed.rows[0].fields.收件状态,'材料上传中')
  assert.equal(failed.rows[0].files.length,0)
  const {results,rows,events}=await run(jobs,'',{SHUIMU_CLOUD_FOLDER:root})
  assert.equal(rows.length,1)
  const [record]=rows, [{receipt}]=results
  assert.equal(record.fields.登录标识,'feishu-test')
  assert.equal(record.fields.收件状态,'已收齐')
  assert.equal(record.fields.实验室现场原文,'**实际设备**')
  assert.equal(record.fields.检验方式原文,'验证原文')
  assert.equal(record.fields.云盘目录,'同步目录/'+receipt+'/')
  assert.equal(await readFile(join(root,receipt,'01_problem/baseline/sample.csv'),'utf8'),'a,b')
  assert.equal(events.filter(e=>e.cmd==='+record-upload-attachment').length,0)
})
test('未确认飞书附件授权、账号切换或接收位置变更时不落表',async t=>{
  const run=await fixture(t)
  const {events,results}=await run([{fields:{allowFeishu:false}},{fields:{userId:'other'}},{fields:{storage:'seafile'}}])
  assert.deepEqual(events,[])
  assert.deepEqual(results.map(x=>x.status),[422,401,409])
})

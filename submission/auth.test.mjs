import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

// Tests only ever invoke a local stub. Never inherit the operator's CLI profile.
const stub = `#!${process.execPath}
const args = process.argv.slice(2)
if (!args.includes('work') || Object.keys(process.env).some(k => /^(SHUIMU_|SB_)/.test(k))) process.exit(1)
if (args[0] === 'auth' && args[1] === 'status' && args.includes('--verify')) {
  console.log(JSON.stringify({ identity:'user', verified:process.env.REJECT !== 'yes',
    identities:{user:{status:'ready',verified:true,tokenStatus:'valid',openId:'private-id',userName:'Alice'}} }))
} else if (args[0] === 'contact' && args[1] === '+search-user' && args.includes('me')) {
  console.log(JSON.stringify({ ok:true, identity:'user', data:{users:[
    {open_id:'someone-else',localized_name:'not Alice'},
    {open_id:'private-id',localized_name:'甲', enterprise_email:'alice@example.org'},
  ]}}))
} else process.exit(1)
`
async function isolate(t, env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'shuimu-auth-'))
  const previous = process.env
  process.env = { HOME:dir, PATH:dir, SB_CLOUD_TOKEN:'fake', SHUIMU_GATEWAY_SECRET:'isolated', ...env }
  t.after(async () => {
    process.env = previous
    await rm(dir, {recursive:true, force:true})
  })
  await writeFile(join(dir, 'lark-cli'), stub, {mode:0o700})
  return import('./auth.mjs?' + randomBytes(8).toString('hex'))
}
const request = (url, headers={}, method=url==='/api/session'?'GET':'POST') => ({
  method, url, headers, socket:{remoteAddress:'127.0.0.1',localPort:4391}
})
async function auth(api, req) {
  const result = {}
  const handled = await api.handleAuth(req, {
    setHeader(name, val) {result[name]=val},
    writeHead(status) {result.status=status},
    end(data) {Object.assign(result, JSON.parse(data))}
  }, req.url)
  assert.equal(handled, true)
  return result
}

test('local login verifies the CLI user, filters optional data, rotates and revokes sessions', async t => {
  const api=await isolate(t)
  const {user:before,mode}=await auth(api,request('/api/session'))
  assert.equal(before,null)
  assert.equal(mode,'local')
  const login=await auth(api,request('/api/login',{'x-shuimu-identity':'untrusted'}))
  assert.equal(login.status,200)
  assert.equal(login.user.provider,'feishu')
  assert.equal(login.user.name,'甲')
  assert.equal(login.user.email,'alice@example.org')
  assert.equal(login.user.department,'')
  assert.equal(JSON.stringify(login).includes('private-id'),false)
  assert.match(login['Set-Cookie'],/HttpOnly; SameSite=Strict; Max-Age=3600/)
  const headers={cookie:login['Set-Cookie'].split(';')[0]}
  assert.equal(api.currentUser(request('/api/submissions',headers)).id,login.user.id)
  const prefs = join(process.env.HOME,'.config/shuimu-submission')
  await mkdir(prefs,{recursive:true})
  await writeFile(join(prefs,'profile.json'),JSON.stringify({id:login.user.id,department:'测试院系',email:'other@example.org'}))
  const next=await auth(api,request('/api/login',headers))
  assert.equal(next.user.department,'测试院系')
  assert.equal(next.user.email,login.user.email)
  assert.equal(next.user.id,login.user.id)
  assert.equal(api.currentUser(request('/api/submissions',headers)),null)
  const active = {cookie:next['Set-Cookie'].split(';')[0]}
  const out=await auth(api,request('/api/logout',active))
  assert.match(out['Set-Cookie'],/Max-Age=0/)
  assert.equal(api.currentUser(request('/api/submissions',active)),null)
  process.env.REJECT='yes'
  assert.equal((await auth(api,request('/api/login'))).status,401)
  assert.equal((await auth(api,request('/api/login',{},'GET'))).status,405)
  assert.equal(await api.handleAuth({}, {}, '/anything'),false)
})
test('local origin requires a loopback peer, exact host, and no proxy forwarding headers', async t => {
  const {matchesOrigin}=await isolate(t)
  const host='127.0.0.1:4391'
  const base={host,origin:'http://'+host}
  const check = h => matchesOrigin(request('/api/login',h))
  assert.equal(check(base),true)
  assert.equal(matchesOrigin(request('/api/session',{host})),true)
  for(const h of [{host},{host,origin:'null'},{...base,host:'other.test'},{...base,forwarded:'for=127.0.0.1'},
    {...base,'x-forwarded-host':host}]) assert.equal(check(h),false)
  const remote=request('/api/session',{host})
  remote.socket.remoteAddress='192.0.2.1'
  assert.equal(matchesOrigin(remote),false)
})
test('campus proxy signatures are bound to the user, route and time, and cannot be replayed', async t => {
  const origin='https://science.example.org'
  const secret=randomBytes(32).toString('hex')
  const api=await isolate(t,{SHUIMU_AUTH_MODE:'campus', SHUIMU_PUBLIC_ORIGIN:origin, SHUIMU_GATEWAY_SECRET:secret})
  const signed=(url,sub='user1',age=0)=>{
    const req=request(url,{host:'science.example.org',origin})
    const claims={sub,name:'乙',department:'工程系',iat:Math.floor(Date.now()/1000)-age,nonce:randomBytes(16).toString('hex')}
    const data=Buffer.from(JSON.stringify(claims)).toString('base64url')
    req.headers['x-shuimu-identity']=data
    req.headers['x-shuimu-signature']=createHmac('sha256',secret).update(['shuimu-v1',origin,req.method,url,data].join('\n')).digest('hex')
    return req
  }
  const login=signed('/api/login')
  assert.equal(api.matchesOrigin(login),true)
  assert.equal(api.matchesOrigin(request('/api/login',{host:'science.example.org',origin:'https://elsewhere.example.org'})),false)
  const result=await auth(api,login)
  assert.equal(result.user.provider,'campus')
  assert.equal(result.user.department,'工程系')
  assert.match(result['Set-Cookie'],/; Secure/)
  for (const req of [structuredClone(login), signed('/api/login','user1',60), request('/api/login'),
    {...signed('/api/logout'),url:'/api/login'}]) assert.equal((await auth(api,req)).status,401)
  const cookie=result['Set-Cookie'].split(';')[0]
  const own=signed('/api/session')
  own.headers.cookie=cookie
  assert.equal((await auth(api,own)).user.id,result.user.id)
  assert.equal(api.currentUser(own).id,result.user.id)
  const other=signed('/api/submissions','user2')
  other.headers.cookie=cookie
  assert.equal(api.currentUser(other),null)
  assert.equal(api.currentUser(request('/api/submissions',{cookie})),null)
})
test('explicit campus mode never degrades to local login',async t=>{
  await assert.rejects(isolate(t,{SHUIMU_AUTH_MODE:'campus'}),/SHUIMU_GATEWAY_SECRET/)
})

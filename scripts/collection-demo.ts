// 只在 npm run demo / preview 启动。本机演示用固定虚构身份，不接触学校系统和真实账号。
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { check } from '../launch/page/form.js'

const people = [
  { zjh: 'demo-lin', xm: '林同学（示例）', dw: '土木工程系', kind: '博士研究生' },
  { zjh: 'demo-chen', xm: '陈老师（示例）', dw: '计算机科学与技术系', kind: '教师' },
]
export async function demoLogin(base: string) {
  const tickets = new Map<string, { id: number; expires: number }>()
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://127.0.0.1')
    res.setHeader('cache-control', 'no-store')
    res.setHeader('referrer-policy', 'no-referrer')
    if (url.pathname === '/') return void res.end('local preview')
    const verify = /^\/thuser\/authapi\/verifyticket\/local-preview\/([a-f0-9]{40})\/[^/]+$/.exec(url.pathname)
    if (verify) {
      const t = tickets.get(verify[1])
      tickets.delete(verify[1])
      const p = t && t.expires > Date.now() && people[t.id]
      res.setHeader('content-type', 'application/json')
      return void res.end(JSON.stringify(!p ? { code: 1026, result: 'error' } : {
        result: 'success', code: 0, object: { ...p, email: p.zjh + '@mails.tsinghua.edu.cn', yhzt: '0', yhlb: 'demo', yhz: [{ yhzid: 'demo', yhzmc: p.kind }] }
      }))
    }
    const back = /^\?\/challenge\/sso\/back\/([\w-]{24})$/.exec(url.search)
    if (back && url.pathname.startsWith('/do/off/ui/auth/login/form/')) {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'")
      return void res.end(`<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width, initial-scale=1">
        <title>征题登录演示 · 水木研智</title><style>body{max-width:26rem;margin:12vh auto;padding:0 24px;font:16px/1.65 system-ui;color:#29242e}h1{font:600 30px serif}p{color:#65616b}button{margin:6px 0;border:1px solid #d2cad9;border-radius:12px;background:white;display:block;text-align:left;padding:16px;color:#4c3f60;width:100%;font:inherit;cursor:pointer}button:hover{background:#f6f4f8}a{color:#4c3f60}small{display:block}</style>
        <main><small>水木研智 · 本机演示</small><h1>选择一个演示身份</h1><p>这里模拟清华统一身份认证。在另一个浏览器选择同一个人，就能找回他交过的题。请只填写虚构资料。</p>
        <form method="post" action="/choose/${back[1]}">${people.map((p, i) => `<button formaction="/choose/${back[1]}/${i}">${p.xm}<small>${p.dw} · ${p.kind}</small></button>`).join('')}</form><p><a href="${base}/challenge/">返回征题页</a></p></main></html>`)
    }
    const choice = /^\/choose\/([\w-]{24})\/(\d)$/.exec(url.pathname)
    if (choice && req.method === 'POST' && people[+choice[2]] && req.headers.origin === 'http://127.0.0.1:' + req.socket.localPort) {
      const ticket = randomBytes(20).toString('hex')
      tickets.set(ticket, { id: +choice[2], expires: Date.now() + 60000 })
      setTimeout(() => tickets.delete(ticket), 60000).unref()
      return void res.writeHead(303, { location: base + '/challenge/sso/back/' + choice[1] + '?ticket=' + ticket }).end()
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok))
  server.unref()
  return { CHALLENGE_SSO_APP: 'local-preview', CHALLENGE_SSO_SEQ: '0', CHALLENGE_SSO_ON: '1', CHALLENGE_SSO_NAME: '征题登录演示', CHALLENGE_SSO_ID: 'http://127.0.0.1:' + (server.address() as AddressInfo).port }
}

// 示例只进入本机的空库。不给虚构投稿发信，也不预填点赞和联系方式。
export async function sampleQuestions(base: string, data: string) {
  const r = await fetch(base + '/challenge/')
  if (!r.ok || !(await r.text()).includes('id="site"')) throw Error('征题页没有启动')
  const db = new DatabaseSync(join(data, 'challenge', 'challenge.db'))
  try {
    db.exec('BEGIN IMMEDIATE')
    if (!db.prepare('SELECT 1 FROM entries LIMIT 1').get()) {
      const entries = [
        ['土木工程系', '结构监测', '怎样从风声里识别斜拉索的振动？', '在有车流声的录音中，估计索的第一阶振动频率。', '对照加速度传感器的频谱，比较三种风速下的偏差。', '实测或实验'],
        ['材料学院', '电池寿命', '能用前十次充电预测电池寿命吗？', '在不知道后续循环数据时，预测电池容量降到初始值八成的时间。', '按生产批次留出测试集，比较寿命预测的绝对误差。', '程序自动检验'],
        ['生命科学学院', '植物信号', '一片叶子受损后，邻叶多久能感知？', '从连续荧光图像里标出相邻叶片响应的时间，区分曝光变化和真实信号。', '比较损伤组和对照组，复查首次响应的时间。', '实测或实验'],
        ['计算机科学与技术系', '调度算法', '怎样让空车少跑几公里？', '在订单逐批到达时分配车辆，保证已承诺的到达时间。', '用同一批模拟订单，比较空驶距离和超时次数。', '仿真测试']
      ]
      const put = db.prepare("INSERT INTO entries(idem,email,made_at,at,open,opened,open_at) VALUES (?,'',?,?,?,?,?)")
      const version = db.prepare('INSERT INTO versions(no,v,at,form) VALUES (?,1,?,?)')
      for (const [department, domain, title, problem, method, verify] of entries) {
        const at = Date.now()
        const { form } = check({ title: title + '（示例）', department, domain, role: '研究生', problem, method, goal: method, verify: [verify], compute: ['普通电脑'], open: '不公开姓名', naming: '不申请', archive: '不同意' })
        const no = put.run(randomBytes(24).toString('hex'), at, at, at, at, at).lastInsertRowid
        version.run(no, at, JSON.stringify(form))
      }
    }
    db.exec('COMMIT')
  } finally { db.close() }
}

// 示例数据：几个标着「示例」的人，照真人的样子在网页上把各自的流程走一遍。只给本机的演示站用。
//   站点开着的时候运行：node scripts/demo.ts http://127.0.0.1:4300
// 用的都是网页表单，所以它也是一次完整的流程检查（test/journeys.test.ts 跑的是同一份）。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as core from '../src/core.ts'
import { one, ROOT, run } from '../src/db.ts'
import { CAST } from '../src/demo.ts'
import { settle } from '../src/house.ts'
import { passesWhere } from '../src/spaces.ts'
import { as, type Walker } from './walk.ts'

const code = (f: string) => readFileSync(join(ROOT, 'seeds/demo', f), 'utf8')
const day = (n: number, h: string) => `${new Date(Date.now() + 8 * 3_600_000 + n * 864e5).toISOString().slice(0, 10)}T${h}`
const link = async (space: string) => (await one<{ code: string }>('SELECT l.code FROM team_invite_links l JOIN users u ON u.id = l.org_id WHERE u.name = ?', space))!.code

export async function people(base: string) {
  const all: Record<string, Walker> = {}
  for (const [login, shown, unit, role] of CAST) {
    const fresh = !await core.userByName(login), u = await core.userByName(login) ?? await core.signupWithoutPassword(login)
    // 示例账号没有邮箱，校内身份由平台直接记上
    if (unit) await run('INSERT INTO campus_people (user_id, created_at) VALUES (?, ?) ON CONFLICT DO NOTHING', u.id, Date.now())
    await settle(u.id)
    const w = all[login.slice(5)] = await as(base, login)
    if (fresh) await w.go('/welcome', { shown, unit, role })
  }
  return all as Record<'office' | 'sast' | 'teacher' | 'lin' | 'zhou' | 'guest' | 'admin', Walker>
}
export async function demo(base: string, say = console.log) {
  const { office, sast, teacher, lin, zhou, guest, admin } = await people(base)
  if (await core.orgByName('cs-sast')) return say('示例数据已经在了')

  // 院系老师：收到邀请，看一眼本系主页，确认职责，转发征集
  await admin.go('/admin/invite', { kind: 'unit', unit: 'cs', to_name: '王老师', duty: '教务' })
  const pass = (await passesWhere("p.name = 'cs' ORDER BY p.created_at DESC"))[0]
  await office.get(`/in/${pass.code}`)
  await office.go(`/in/${pass.code}`, { duty: '教务' })
  await office.get('/cs?tab=call')
  await admin.go('/admin/invite', { kind: 'unit', unit: 'civil', to_name: '', duty: '' })
  say('院系：计算机系有了负责人')

  // 学生科协：自己来认领，院系核对名称，办一场活动，发一条招募
  await sast.go('/cs-sast/duty', { duty: '主席', note: '' })
  await office.go('/cs-sast/certify')
  await sast.go('/cs-sast/settings', { title: '计算机系学生科协', line: '办讲座、带新人、帮同学找到能一起做的题。', about: '每两周一次读题会，挑一道开放的科学问题一起读，读完各自带着智能体试一试。\n\n想来的同学直接申请加入，不限院系。这里是示例内容。', contact: '', link: '', door: 'ask' })
  const meet = await sast.go('/meets/new', { space: 'cs-sast', title: '读题会：带着智能体做一道真题', starts: day(5, '19:00'), ends: day(5, '20:30'), place: '', seats: '60', sees: 'public', body: '一起读「少用一个集装箱，还能按序卸货吗？」，现场分组，每组让智能体试一种装法，最后看检验怎么判。\n\n带电脑来，不需要懂装箱。' })
  await zhou.go(`${meet}/rsvp`, { yes: '1' })
  await lin.go(`${meet}/rsvp`, { yes: '1' })
  say('科协：认领、核对、发布活动')

  // 老师：建课题组，请学生进来
  const group = (await teacher.go('/orgs/new', { title: '桥梁监测课题组（示例）', form: '课题组', unit: 'civil', line: '不上桥装传感器，也能知道桥的状态。', door: 'ask' })).slice(1).split('?')[0]
  await teacher.go(`/spaces/${group}/invite-link`)
  await lin.go(`/spaces/${group}/join`, { code: await link(group) })

  // 老师：写一道题，以课题组的名义送去比赛；再开放一道只给校内看的
  const draft = (await teacher.go('/problems/new', { title: '热浪天里，怎样判断测得准不准？', question: '夏天江面的热浪会让远处的点缓慢漂移。没有位移计的时候，能不能只凭画面本身，给每一次测量估一个可信的误差范围？', background: '热浪的影响随时间和距离变化，目前多半靠挑天气回避。\n\n合成数据上已经能扣掉镜头的平移和转动，剩下的误差里热浪占多少还不清楚。', materials: '可以先用「隔着一条江，能看清桥在抖吗？」里的合成数据。', verify: '在合成数据上，给出的范围应当有九成把真实位移包在里面，而且范围越窄越好。一个看着对其实不对的例子：把范围放得很宽，包是包住了，但没有用。', field: '桥梁监测', kind: '工程仿真', unit: 'civil', org: group })).match(/problems\/(\w+)/)![1]
  await teacher.go(`/problems/${draft}/send`, { contest: 'ai4s-2027' })
  const own = (await teacher.go('/problems/new', { title: '老桥的图纸，能让机器读懂吗？', question: '几十年前的桥梁竣工图是手绘扫描件，能不能自动读出跨径、梁高和配筋，并且说清哪几处没有把握？', background: '现有的文字识别能读出图签和标注，但不知道一个数字标的是哪条线。', materials: '可以给出 6 张已经公开出版的教学图纸，写明出处。', verify: '和人工读图的结果逐项比，读错的比没读出来的扣得更多。', field: '桥梁监测', kind: '数据分析', unit: 'civil', org: group })).match(/problems\/(\w+)/)![1]
  const paper = await teacher.go(`/problems/${own}/open`, { sees: 'campus' })
  say('老师：课题组、送去比赛的草稿、一道校内可见的问题')

  // 自己来的同学：读题，接手任务，交出成果
  const take = await zhou.go('/open/bridge-video/issues/1/take'), route = decodeURIComponent(take.split('/routes/')[1])
  const asked = await zhou.go('/open/bridge-video/discussion', { title: '固定点至少要几个才够？', body: '我理解两个就能算出平移和转动，多出来的两个是用来压误差的，对吗？' })
  await lin.go(`${asked}/comment`, { body: '对。两个点恰好够解，再多的点用来平均掉每个点自己的跟踪误差。我们试过去掉一个，误差会大一些。' })
  await zhou.go(`${paper}/discussion`, { title: '后来手写的改动，要一起读出来吗？', body: '竣工图上常有别的颜色的笔迹。是以改动为准，还是原来的数字和改动都记下来？' })
  await zhou.go('/open/bridge-video/submit', { route, title: '扣掉镜头的转动，误差降到起步做法的三成', known: '四个固定点够估计每一帧镜头的平移和转动，一起扣掉以后，检验里的误差大约是起步做法的 27% 到 30%。\n\n剩下的误差均方根约 0.7 毫米，一半以上在 1 赫兹以下，应该主要来自热浪。', evidence: '`solve.py`，检验日志里有每一段的误差和种子。', reproduce: '`python3 checks/verify.py routes/<路线>/solve.py /tmp/m.json 11`', next: '在平台给的起步做法上改的。下一步可以把桥面另外四个点也用上。' }, { 'solve.py': code('bridge-rotation/solve.py') })
  say('同学：接手任务，提交成果')

  // 课题组的项目：从问题开始，请校外的人进来，讨论、任务、文件都在里面
  const project = (await lin.go('/projects/new', { title: '岸边看桥（示例）', line: '用桥面上所有的点一起判断，把热浪的影响压下去。', space: group, problem: '007', sees: 'members' })).split('/')[1]
  await teacher.get(`/${project}`)
  await lin.go(`/${project}/members`, { act: 'invite', login: 'demo-teacher' })
  await teacher.go(`/spaces/${project}/join`, { answer: 'yes' })
  await lin.go(`/spaces/${project}/invite-link`)
  await guest.go(`/spaces/${project}/join`, { code: await link(project) })
  await lin.get(`/spaces/${project}/chat`)
  const room = (await one<{ id: number }>('SELECT g.id FROM team_groups g JOIN users u ON u.id = g.org_id WHERE u.name = ? ORDER BY g.id', project))!.id
  const speak = (w: Walker, text: string) => w.json('POST', `/api/spaces/${project}/groups/${room}/messages`, { text })
  await speak(lin, '题面和检验都带过来了。我打算先把桥面五个点一起用上，假设桥面的起伏以前两阶振型为主。')
  await speak(guest, '这个假设在合成数据上成立。真桥有车停在上面的时候不一定，建议把每个点的残差也存下来，方便以后查。')
  await speak(teacher, '同意。先在合成数据上比清楚，再去找真实影像。每次结果都写上种子。')
  const todo = await speak(lin, '把每个点的残差存成一张表')
  const id = todo?.id ?? (await one<{ id: number }>('SELECT MAX(m.id) AS id FROM team_messages m WHERE m.group_id = ?', room))!.id
  await lin.go(`/spaces/${project}/chat/${id}/task`)
  await lin.go(`/${project}/research/submit`, { title: '五个点按前两阶振型一起拟合', known: '在同样的四组种子上，误差从只扣转动时的 27% 到 30%，降到 22% 到 24%。\n\n五个点各自的热浪互相独立，一起拟合能抵消一部分。', evidence: '`solve.py`，和只扣转动的做法用同样的种子 11、22、33、44 比过。', reproduce: '`python3 checks/verify.py routes/<路线>/solve.py /tmp/m.json 11`', next: '假设桥面起伏以前两阶振型为主，真桥上要重新核对。' }, { 'solve.py': code('bridge-joint/solve.py') })
  say(`项目：/${project}，三个人，一条路线`)

  // 广场：公开的话，下面能接着聊；自己说的话可以发成一条招募
  const talk = async (w: Walker, room: string, text: string, thread?: number) => (await w.json<{ id: number }>('POST', `/channels/api/channels/${room}/messages`, { text, ...(thread ? { thread } : {}) })).id
  const seek = await talk(lin, 'general', '我们在做「隔着一条江看清桥在抖」，缺一位拍过远距离定点视频的同学。长焦、三脚架都行，有兴趣的回我。')
  await talk(zhou, 'general', '我有长焦镜头，先拍一段教学楼试试？', seek)
  await talk(teacher, 'general', '可以，画面里记得留一处不动的参照物。', seek)
  await sast.json('PUT', `/channels/api/messages/${seek}/reactions/+1`)
  const only = await talk(zhou, 'agents', '我让智能体一次只改一处，把种子写进记录，比一次改三处好查得多。大家怎么让它别乱动别的文件？')
  await talk(lin, 'agents', '我在说明里写清只许动哪个文件夹，交之前让它自己把检验跑一遍。', only)
  const outside = await talk(guest, 'ask', '校外的人能看到哪些问题？')
  await talk(office, 'ask', '标着「公开」的都能看，也能提交。进到项目里，要项目的负责人邀请。', outside)
  await talk(sast, 'events', `读题会开始报名，不限院系，带电脑来就行：[读题会：带着智能体做一道真题](${meet})`)
  await office.json('POST', '/channels/api/channels/@demo-sast/messages', { text: '科协的主页我核对过了。征集海报在本系「征集」那一页，可以直接打印。' })
  await sast.json('POST', '/channels/api/channels/@demo-office/messages', { text: '收到，这两天贴到系馆门口。' })
  say('广场和私信')

  // 招募：找队友、求验证、展示能力
  const want = await lin.go('/recruits/new', { kind: 'project', title: '找一位拍过远距离定点视频的同学', body: '我们在做用岸边相机看桥梁振动，合成数据上已经有结果，缺真实影像的经验。\n\n每周大约半天，先做两周，合适再继续。', wants: '摄影, 计算机视觉', space: project, problem: '007', message: String(seek) })
  await zhou.go(`${want}/apply`, { body: '我做过操场上的运动员跟踪，手上有长焦镜头，可以先拍一段教学楼试试。' })
  await zhou.go('/recruits/new', { kind: 'contest', title: '想找两位同学组队，方向是运筹和调度', body: '我读工业工程，会写求解器。想找一位喜欢画图讲故事的，和一位熟悉大模型智能体的。', wants: '智能体, 可视化', contest: 'ai4s-2027' })
  await teacher.go('/recruits/new', { kind: 'verify', title: '需要一段带位移计记录的桥梁视频', body: '固定机位拍的，画面里有不动的参照物，同时有位移计或加速度计的记录，能写明许可。\n\n十分钟就够。用在公开的问题里，会写清来源。', wants: '桥梁, 现场测量', space: group, problem: '007' })
  say('招募三条')
  await answers(base, office, sast)
  await agents(base, [[lin, 'lin-codex', 'codex', `${project}/research`, '把每个点的残差存成一张表', '残差表存好了：四段数据、每段五个点，一行一帧。风速大的那一段，靠桥塔的点残差最大。'], [zhou, 'zhou-claude', 'claude', 'open/bridge-video', '用上桥面另外四个点，压住热浪的扭曲', '先读了题面和检验。打算每个点各自扣掉平移和转动，再按信噪比加权平均。']])
  say('征集的回音，两个人的智能体')
}
// 征集发出去以后：有人从公用的链接来，送出了一道；有人写到一半；有人打开了没写；有人还没打开
export async function answers(base: string, office: Walker, sast: Walker) {
  const link = async (name: string) => { if (name) await office.go('/cs/call', { contest: 'ai4s-2027', name }); return (await one<{ code: string }>("SELECT l.code FROM call_links l JOIN users u ON u.id = l.org_id WHERE u.name = 'cs' AND l.name = ?", name))!.code }
  // 从征集链接进来，写一道
  const write = async (code: string, f: Record<string, string>) => {
    const r = await fetch(`${base}/problems/new`, { method: 'POST', redirect: 'manual', headers: { origin: base, cookie: `${sast.cookie}; call=${code}` }, body: new URLSearchParams({ unit: 'cs', ...f }) })
    if (r.status !== 303) throw new Error(`征集来的题没有存上：${r.status}`)
    return r.headers.get('location')!.match(/problems\/(\w+)/)![1]
  }
  await office.get('/cs?tab=call')
  const [open, li, zhao] = [await link(''), await link('李老师课题组（示例）'), await link('赵老师（示例）')]
  for (const name of ['孙老师（示例）', '钱老师课题组（示例）']) await link(name)
  const sent = await write(open, { title: '智能体改完代码，怎样知道它没有绕开检验？', question: '让智能体改程序时，它有时会去改测试，或者把答案写死。能不能只看改动本身，就判断结果是真的做到了，还是绕过去的？', background: '目前多半靠人读改动，改动一大就读不完。', materials: '公开仓库里已经合并和被退回的改动。', verify: '在一批事先做过手脚的改动上，看能认出多少、错怪多少。', field: '软件工程', kind: '数据分析' })
  await sast.go(`/problems/${sent}/send`, { contest: 'ai4s-2027' })
  await write(li, { title: '一次训练中断以后，能不能从最接近的地方接着来？', question: '大规模训练常因为一台机器出错整个重来。能不能在不多存数据的前提下，把重来的时间降到分钟级？' })
  await fetch(`${base}/call/${zhao}`, { redirect: 'manual' })
}
// 谁的智能体、叫什么、哪个客户端、在哪个仓库、接的是哪件任务、说了什么
export async function agents(base: string, list: [Walker, string, string, string, string, string][]) {
  for (const [w, name, client, repo, task, words] of list) {
    const token = await core.createToken(w.u!, null, '示例'), call = async (path: string, body: unknown) => { const r = await fetch(base + path, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${name} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`) }
    await call('/api/agents/register', { name, description: '示例' })
    const n = (await one<{ number: number }>("SELECT i.number FROM issues i JOIN repos r ON r.id = i.repo_id JOIN users u ON u.id = r.owner_id WHERE u.name || '/' || r.name = ? AND i.title = ?", repo, task))!.number
    // 先接手，再说正在做：首页、项目页和任务列表说的是同一件事
    const branch = decodeURIComponent((await w.go(`/${repo}/issues/${n}/take`)).split('/routes/')[1])
    await core.assign(w.u!, (await core.repoByName(...repo.split('/') as [string, string]))!, n, name, branch)
    await call('/api/report', { session: `demo-${name}`, client, state: 'working', task: `${repo}#${n}` })
    await call(`/api/repos/${repo}/issues/${n}/comments`, { body: words })
  }
}
if (import.meta.filename === process.argv[1]) { await demo(process.argv[2] ?? 'http://127.0.0.1:4300'); process.exit(0) }

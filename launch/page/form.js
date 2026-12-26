// 收什么。栏名、选项、哪几栏可以空着，都照《先导赛题目提交表》V5-2 的七个部分：
//   一 出题人信息 → who　二 科研问题 → ask、hard　三 已有尝试、五 可用资源 → scene　四 目标与验证 → solved　六 参与意愿、七 署名与授权 → sign
//   表外多了四样点选：数据能不能给、算力与设备、检验方式、验证周期，都可以不选，是帮人想清楚该写什么、帮评审判断能不能办的
// 先写一句问题、留下名字，这道题就记下了；表上该填的都有了，才算写完整。
// 网页画栏目、服务端校验、导出表格，用的都是这一份。读 Word 提交表的 word.js 也从这里取栏名。
export const labels = {
  title: '题目名称', problem: '具体问题', domain: '专业关键词',
  stuck: '遇到的困难', tried: '工具与表现', data: '数据与文献', power: '算力条件',
  goal: '预期结果', method: '验证方法', compute: '算力与设备', share: '数据能不能给', verify: '检验方式', cycle: '验证周期',
  contact: '姓名', role: '身份', department: '所在院系', lab: '所属实验室', phone: '联系电话', email: '电子邮箱', advisor: '指导教师', agent: '代交人',
  open: '个人署名', naming: '单位冠名', unit: '单位全称', archive: '题库留档',
  help: '命题与答疑', committee: '学术委员会', invite: '邀请同行', peers: '姓名及单位', nation: '全国赛联络'
}
export const options = {
  stuck: ['单个智能体能力不足', '多个智能体协作不畅', '计算或推理出错', '结果难以复现', '其他'],
  compute: ['普通电脑', 'CPU 集群', 'GPU', '国产加速卡', '实验仪器', '其他'],
  share: ['可以公开', '签协议后可以给', '只能在我们这边用', '还没有数据'],
  verify: ['程序自动检验', '仿真测试', '实测或实验', '专家评审', '和已知结论对照', '其他'],
  cycle: ['1 小时内', '当天', '2 至 3 天', '4 至 7 天', '一周以上', '尚不确定'],
  role: ['教师', '博士后', '研究生', '本科生'],
  open: ['公开姓名', '不公开姓名'],
  naming: ['申请实验室冠名', '申请院系冠名', '不申请'],
  archive: ['同意将未入选题目存入内部题库', '不同意'],
  help: ['完善题目', '开题讲解', '赛中答疑'],
  committee: ['愿意，可参加评审', '愿意，仅提供咨询', '暂不加入'],
  invite: ['我直接邀请', '我推荐人选，请组委会邀请'],
  nation: ['同意组委会就全国赛评审事宜与我联系']
}
export const many = ['stuck', 'compute', 'verify', 'help', 'invite', 'nation']
// must：不填交不了。其余都可以空着，截止前用自己的链接回来补。rows 是多行正文。
// 联系方式紧跟着问题：两步就收下，后面写到一半走掉的也找得到人；身份定了，后面该问什么也就定了。
// 没有账号，也不收验证码：一屏四样。邮箱点开确认信就算校内身份；接了统一认证（../sso.ts）的，登录带得回来的几栏先替他填好。
export const steps = [
  { key: 'ask', head: '你想问什么？', say: '一句话就行，像问身边的人那样问。', fields: [
    { key: 'title', rows: 2, must: true, bare: true }] },
  { key: 'who', head: '怎么联系你？', say: '留下名字，这道题就先记下了。联系方式只有组委会看得到。', fields: [
    { key: 'contact', line: true, must: true, auto: 'name' },
    { key: 'role', pick: true, must: true },
    { key: 'department', ask: '院系', line: true, must: true, auto: 'organization', list: 'units', hint: '打几个字就能找到' },
    { key: 'email', ask: '清华邮箱', line: true, must: true, auto: 'email', type: 'email' },
    { key: 'phone', ask: '手机或微信', line: true, hint: '选填' },
    { key: 'lab', ask: '实验室', line: true, fold: true, hint: '选填' }, { key: 'advisor', line: true, fold: true, hint: '选填，姓名和单位', for: ['研究生', '本科生'] },
    { key: 'agent', ask: '替别人交', line: true, fold: true, hint: '你的姓名和邮箱，上面写出题人的' }] }
]
// 说清楚的四块，照提交表的次序。tab 是电脑上的页签，brief 是手机上的，也是“还差哪几块”里的叫法。
// help 写在栏名旁边，hint 是没写时的样子，start 是点一下就接上去的起手句，opt 可以空着，inside 是摆在另一栏里面的点选，eg 取示例题的哪一段
const STAFF = ['教师', '博士后'], APPLY = ['申请实验室冠名', '申请院系冠名']
export const parts = [
  { key: 'hard', tab: '题面', brief: '题面', head: '难在哪里？', eg: 'problem', fields: [
    { key: 'problem', rows: 7, help: '研究背景、已有条件，和要解决的核心问题', hint: '几句就行。我们想知道……已经有……最难的是……', start: ['我们想知道', '已经有', '最难的是'] },
    { key: 'domain', line: true, help: '学科和方法，好分到合适的赛道', hint: '例如 结构监测、计算机视觉' }] },
  { key: 'scene', tab: '已有基础', brief: '基础', head: '试过什么，手上有什么？', say: '没试过、没有的，照实说就行。', eg: 'site', fields: [
    { key: 'stuck', pick: true, help: '用 AI 工具时碰到的，可多选' },
    { key: 'tried', rows: 3, help: '用过哪些 AI 工具或方法，卡在哪一步', hint: '用过……，结果……，举一个例子最好', start: ['用过', '结果是', '卡在'], none: '还没试过' },
    { key: 'share', pick: true, inside: 'data' }, { key: 'data', rows: 3, opt: true, help: '来源、规模和参考文献，可以贴链接；能不能给参赛的人用', start: ['来源：', '规模：', '参考文献：'] },
    { key: 'compute', pick: true, inside: 'power' }, { key: 'power', rows: 2, opt: true, help: '能提供的设备、额度，和需要的支持；用不到就空着' }] },
  { key: 'solved', tab: '检验方式', brief: '检验', head: '怎样才算解决？', eg: 'check', fields: [
    { key: 'goal', rows: 4, help: '希望团队交出什么成果，达到什么水平', hint: '交出……，达到……就算成', start: ['交出', '达到'] },
    { key: 'verify', pick: true, inside: 'method' }, { key: 'method', rows: 4, help: '比较基准、评价指标，或者人工核验的办法', hint: '和什么比，看哪个指标，差多少算过', start: ['比较基准：', '评价指标：', '由谁核对：'] },
    { key: 'cycle', pick: true, opt: true, help: '核对一次结果大约要多久' }] },
  { key: 'sign', tab: '署名授权', brief: '署名', head: '署名和授权', say: '前三项各选一个，不影响遴选。发布以前会先找你确认。', fields: [
    { key: 'open', ask: '题卡上、入选以后的题目上，写你的名字吗？', pick: true },
    { key: 'naming', ask: '要申请单位冠名吗？', pick: true }, { key: 'unit', line: true, hint: '须经单位确认', when: f => APPLY.includes(f.naming) },
    { key: 'archive', ask: '没有选上的话，存进内部题库吗？', pick: true, help: '仅供内部查阅，以后用作赛题会另行征得你的同意' },
    { key: 'help', ask: '还愿意帮忙做什么？', pick: true, extra: true, help: '可多选' },
    { key: 'committee', ask: '愿意加入本届学术委员会吗？', pick: true, extra: true, for: STAFF },
    { key: 'invite', ask: '邀请同领域的老师加入？', pick: true, extra: true, for: STAFF, help: '加入本届学术委员会' }, { key: 'peers', line: true, extra: true, hint: '姓名及单位，可以在附件里另附名单', when: f => !!f.invite?.length },
    { key: 'nation', ask: '以后办全国赛，评审的事可以找你吗？', pick: true, extra: true }] }
]
// 选了哪种检验方式，验证方法那一栏就提示该写什么
export const ways = { 程序自动检验: '输入什么、输出什么，用什么指标，大约多久跑完', 仿真测试: '用什么仿真环境，看哪几个量，差多少算过', 实测或实验: '在哪里测、测几次，看到什么读数或现象算成', 专家评审: '请谁来看，按什么标准判断，意见不一致怎么办', 和已知结论对照: '拿哪些已经有定论的来比，对上多少算过' }
// 这一栏现在问不问：有的只问老师或学生，有的要先选了前一项
export const asked = (f, form) => (!f.for || f.for.includes(form.role)) && (!f.when || f.when(form))
// 导出和抄送仍照提交表的顺序：题目在前，联系方式在后
export const fields = [steps[0], ...parts, steps[1]].flatMap(s => s.fields)
export const limits = { title: 80, problem: 6000, domain: 100, goal: 3000, method: 3000, data: 3000, power: 2000, tried: 2000,
  contact: 40, department: 60, email: 120, phone: 60, lab: 100, advisor: 100, agent: 100, peers: 300, unit: 100 }
export const campus = address => /^[^\s@<>"',;:()\\]+@(?:[\w-]+\.)*tsinghua\.edu\.cn$/i.test(address)
const mailbox = address => /^[^\s@<>"',;:()\\]+@(?:[\w-]+\.)+[a-z]{2,}$/i.test(address)
// 向校外放开时，身份里多一项“校外人士”：院系那栏写单位或学校，邮箱不限清华。这一项头一小时叫过“社会各界”，那时交的也认
const OUT = '校外人士'
export const isOut = role => role === OUT || role === '社会各界', openUp = () => { if (!options.role.includes(OUT)) options.role.push(OUT) }
export const nameOf = (k, role) => (isOut(role) && { department: '单位或学校', email: '邮箱' }[k]) || fields.find(f => f.key === k)?.ask || labels[k]

// 一栏哪里不对；没问题就是空字符串
export function errorOf(k, v, role) {
  const f = fields.find(x => x.key === k)
  if (options[k]) return f.must && !v?.length ? '请选一项' : ''
  const s = String(v ?? '').trim()
  if (!s) return f.must ? (k === 'title' ? '先写一句问题' : `请写上${k === 'phone' ? labels[k] : nameOf(k, role)}`) : ''
  if (s.length > limits[k]) return `最多 ${limits[k]} 字，现在 ${s.length} 字`
  if (k === 'email' && !isOut(role) && !campus(s)) return '请用清华邮箱，结尾是 tsinghua.edu.cn' + (options.role.includes(OUT) ? '。不是清华师生的，把上面的身份改选「校外人士」' : '')
  if (k === 'email' && !mailbox(s)) return '邮箱好像没写完整'
  return ''
}
// 只留认识的栏目，去掉首尾空白和控制字符；勾选只认表里的选项。返回干净的表和每一栏的错。
/** @returns {{form: Record<string, any>, errors: Record<string, string>}} */
export function check(raw) {
  const form = {}, errors = {}
  for (const { key: k, rows } of fields) {
    let v = raw?.[k]
    if (options[k]) {
      const on = [v].flat().filter(x => options[k].includes(x))
      v = many.includes(k) ? [...new Set(on)] : on[0] ?? ''
    } else {
      v = typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\u200b\ufeff]/g, '').trim() : ''
      if (!rows || k === 'title') v = v.replace(/(.)\s*\n\s*/g, (_, c) => /[\u3000-\u9fff\uff00-\uffef]/.test(c) ? c : c + ' ')   // 中文断行接起来不加空格
      if (k === 'email') v = v.toLowerCase()
    }
    const e = errorOf(k, v, form.role)
    if (e) errors[k] = e
    if (v.length) form[k] = v
  }
  for (const f of fields) if (!asked(f, form)) { delete form[f.key]; delete errors[f.key] }     // 换过身份、改过选择以后，不该再留着的
  return { form, errors }
}
// 写完整要有的几栏，和缺了时说的话。已有尝试那两栏有一样就行，只勾“其他”等于没说；申请了冠名，就要写上单位全称
const NEED = { problem: '写几句难在哪里，一两句也行', domain: '写两三个关键词，好分到合适的赛道', tried: '写一句，或者点选遇到的困难；没试过就点“还没试过”', goal: '写一句想看到什么结果', method: '写一句拿什么来检验', open: '请选一个', naming: '请选一个', unit: '写上单位全称', archive: '请选一个' }
const empty = v => !(typeof v === 'string' ? v.trim() : v?.length)
export const needs = form => Object.fromEntries(parts.flatMap(s => s.fields).filter(f => NEED[f.key] && asked(f, form) && empty(form[f.key]) && !(f.key === 'tried' && form.stuck?.some(x => x !== '其他'))).map(f => [f.key, NEED[f.key]]))
// 还差哪几段；都有了才算写完整：才刻题卡、配图，才能挂到画廊。gap 是接着该写哪一页
const short = form => { const n = needs(form); return parts.filter(s => s.fields.some(f => n[f.key])) }
export const lacking = form => short(form).map(s => s.tab), gap = form => short(form)[0]?.key ?? ''
// 整张表排成文字：给组委会的信、复制全文都用它
export const plain = form => fields.filter(f => form[f.key]?.length).map(f => `【${labels[f.key]}】${f.rows > 2 ? '\n' : ''}${[form[f.key]].flat().join('、')}`).join('\n')

// AI 帮手（talk.js、../talk.ts，配了模型才有）只问研究本身的几栏；署名、授权和联系方式不交给它
export const TALK = parts.slice(0, 3).flatMap(s => s.fields)

// 写在各栏里的图：哪几栏能放，一道题最多几张，压到多大。域名前面一次只放行 1 MB，压小了一个请求就送完
export const pics = { fields: ['problem', 'tried', 'data', 'goal', 'method'], most: 12, each: 9e5, side: 2000 }

// 附件：填好的 Word 表、论文、数据样本。域名前面的负载均衡一次只放行 1 MB，所以切成小块传。
export const upload = { each: 20 * 1024 ** 2, all: 40 * 1024 ** 2, most: 6, piece: 512 * 1024,
  kinds: ['docx', 'doc', 'wps', 'pdf', 'pptx', 'ppt', 'xlsx', 'xls', 'csv', 'txt', 'md', 'zip', 'png', 'jpg', 'jpeg', 'webp', 'heic', 'tex', 'bib', 'json', 'ipynb', 'py', 'mat'] }
export const kindOf = name => name.split('.').pop().toLowerCase()
export function refuse(name, size) {
  if (!upload.kinds.includes(kindOf(name))) return '收不了这种文件，可以换成 Word、PDF、图片、表格或 ZIP'
  if (size > upload.each) return `每份最多 ${upload.each / 1024 ** 2} MB，更大的请写上链接`
  return size ? '' : '这是一个空文件'
}

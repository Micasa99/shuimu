// 栏名、说明和选项照《先导赛题目提交表》V5-2：写作页的三段是表里的二至五，署名页是一、六、七。
// 这一份定义用在四处：画出栏目，检查漏填，合成仓库里的正文，读填好的 Word 表格（word.js）。
export const labels = {
  title:'题目名称', problem:'具体问题', domain:'专业关键词',
  stuck:'遇到的困难', tried:'工具与表现', data:'数据与文献', power:'算力条件',
  goal:'预期结果', method:'验证方法', cycle:'验证周期', compute:'算力与设备', verify:'检验方式',
  contact:'姓名', role:'身份', department:'所在院系', lab:'所属实验室', phone:'联系电话', email:'电子邮箱', advisor:'指导教师',
  open:'个人署名', naming:'单位冠名', unit:'单位全称', archive:'题库留档',
  help:'命题与答疑', committee:'学术委员会', invite:'邀请同行', peers:'姓名及单位', nation:'全国赛联络'
}
// 提交表写的是「入选后公开姓名」。这里一发布题卡就公开，所以照实写成「公开姓名」。
export const options = {
  stuck:['单个智能体能力不足','多个智能体协作不畅','计算或推理出错','结果难以复现','其他'],
  compute:['普通电脑','CPU 集群','GPU','国产加速卡','实验仪器','其他'],
  verify:['脚本自动检验','专用硬件实测','仿真测试','专家复核','线下实验','其他'],
  cycle:['1 小时内','当天','2 至 3 天','4 至 7 天','一周以上','尚不确定'],
  role:['教师','博士后','研究生','本科生'],
  open:['公开姓名','不公开姓名'],
  naming:['申请实验室冠名','申请院系冠名','不申请'],
  archive:['同意将未入选题目存入内部题库','不同意'],
  help:['完善题目','开题讲解','赛中答疑'],
  committee:['愿意，可参加评审','愿意，仅提供咨询','暂不加入'],
  invite:['我直接邀请','我推荐人选，请组委会邀请'],
  nation:['同意组委会就全国赛评审事宜与我联系']
}
export const many = ['stuck','compute','verify','help','invite','nation']
// 一栏：rows 是多行正文，line 是一行，pick 是可以点选的几项；正文和一行必填，note 写在栏名后面。
export const sections = [
  {key:'problem', heading:'题面', files:'baselineFile', attach:'论文、基线代码', path:'01_problem/README.md', dir:'01_problem', fields:[
    {key:'problem', rows:10, hint:'研究背景、已有条件，和希望团队解决的核心问题'},
    {key:'domain', line:true, hint:'学科和方法，供划分赛道参考'}]},
  {key:'context', heading:'实验室现场', files:'contextFile', attach:'数据样本、文献', path:'02_context/README.md', dir:'02_context', fields:[
    {key:'stuck', pick:'stuck', note:'可多选'},
    {key:'tried', rows:4, hint:'用过哪些 AI 工具或方法，举例说明困难。还没试过可以填「无」'},
    {key:'data', rows:4, hint:'来源、规模、访问条件和参考文献。可以贴链接，或附上已获授权的文件'},
    {key:'power', rows:3, pick:'compute', hint:'能提供的设备、额度、限制，和需要的支持'}]},
  {key:'checks', heading:'检验方式', files:'checksFile', attach:'测试样例、评分脚本', path:'03_verify/README.md', dir:'03_verify', fields:[
    {key:'goal', rows:4, hint:'希望团队交付什么成果，结果应达到什么水平'},
    {key:'method', rows:4, pick:'verify', hint:'比较基准、评价指标，或人工核验方法'},
    {key:'cycle', pick:'cycle', note:'选填', hint:'核对一次结果大约要多久'}]}
]
export const fields = sections.flatMap(s => s.fields)
export const signature = [
  {fields:[
    {key:'contact', line:true, auto:'name'},
    {key:'role', pick:'role'},
    {key:'department', line:true, auto:'organization', list:'departments'},
    {key:'lab', line:true, note:'选填'},
    {key:'phone', line:true, type:'tel', auto:'tel'},
    {key:'email', line:true, type:'email', auto:'email'},
    {key:'advisor', line:true, note:'选填', hint:'写姓名和单位'}]},
  {heading:'署名与授权', fields:[
    {key:'open', pick:'open', hint:'不公开时，题卡和仓库不写姓名，但仓库地址里仍有你的账号名'},
    {key:'naming', pick:'naming'},
    {key:'unit', line:true, hint:'须经单位确认'},
    {key:'archive', pick:'archive', hint:'仅供内部查阅。以后用作赛题，须另行征得授权'}]},
  {heading:'参与意愿', note:'选填', fields:[
    {key:'help', pick:'help', note:'可多选'},
    {key:'committee', pick:'committee', hint:'是否愿意加入本届学术委员会'},
    {key:'invite', pick:'invite', note:'可多选', hint:'同领域的教师或博士后，加入本届学术委员会'},
    {key:'peers', line:true},
    {key:'nation', pick:'nation'}]}
]
// 学生才问指导教师，教师和博士后才问学术委员会，申请冠名才要单位全称。没问到的不算漏填，也不提交。
export const asked = v => {
  const student = /生$/.test(v.role||''), teacher = !!v.role&&!student
  return {advisor:student, committee:teacher, invite:teacher, peers:teacher&&!!v.invite?.length, unit:/^申请/.test(v.naming||'')}
}
export const limits = {title:120, domain:100, problem:11000, tried:3400, data:3400, power:3400, goal:5000, method:5000,
  contact:80, department:120, lab:120, phone:40, email:254, advisor:120, unit:120, peers:500}
export const maxFile = 20*1024**2, maxText = 12000   // 一段合起来的长度，服务端也按这个数收
const optional = ['lab','advisor','committee','peers']
export function errorOf(k, v) {
  if(Array.isArray(v))return ''
  if(!v.trim())return optional.includes(k)?'':(options[k]?'请选择':'请填写')+labels[k]
  if(v.length>limits[k])return '请将'+labels[k]+'控制在 '+limits[k]+' 字以内'
  if(k==='email'&&!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(v.trim()))return '请填写有效的邮箱地址'
  if(k==='phone'&&!/\d{6}/.test(v.replace(/\D/g,'')))return '请填写有效的电话号码'
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v)||(/[\n\r]/.test(v)&&!fields.some(f=>f.key===k&&f.rows)))return '请去掉特殊控制字符或多余换行'
  return ''
}
export const written = (s, v) => s.fields.every(f => f.pick&&!f.rows || v[f.key]?.trim())
// 打字和从 Word 贴过来的文字，一个回车就是一段，段首常空两格。Markdown 要空一行才分段，空四格会变成代码。
// 代码块和独立公式照原样。
export const tidy = text => text.replace(/\r\n?/g,'\n').split(/(^```[^]*?^```[ \t]*$|\$\$[^]*?\$\$)/m).map((part,i) => i%2?part:part
  .replace(/^[\u3000\u00a0]+/gm,'')
  .replace(/(^|\n\n) {4,}(?=\p{Script=Han})/gu,'$1')
  .replace(/(\S)[ \t]*\n(?!\s|[|>#]|[-*+] |\d+[.)] )/g,'$1\n\n')).join('').trim()
// 一段合成一个文件的正文，每栏一个小标题；只有一栏正文的不加。
export function compose(s, v) {
  const parts = s.fields.map(f => [labels[f.key], f.rows?tidy(v[f.key]||''):f.key==='stuck'&&v.stuck?.length?v.stuck.join('、')+'。':'']).filter(p => p[1])
  return s.fields.filter(f => f.rows).length>1 ? parts.map(p => '## '+p.join('\n\n')).join('\n\n') : parts.map(p => p[1]).join('')
}
// 算力、检验方式和周期要给题库筛选，单独存；读的时候接在正文后面。doc 里的正文已经合成过。
export const full = (s, doc) => [doc[s.key], s.fields.filter(f => f.pick&&f.pick!=='stuck'&&doc[f.pick]?.length)
  .map(f => '- '+labels[f.pick]+'　'+[doc[f.pick]].flat().join('、')).join('\n')].filter(Boolean).join('\n\n')

// ---- 平台怎么存 -------------------------------------------------------------
// 草稿存四栏：question 是导语，background 是其余的背景，materials 和 verify 各是一段正文。「具体问题」的第一段就是导语；
// 现场和检验按栏目合成，每栏一个三级小标题，点选的几项各占一行「- 算力与设备　GPU」，目录按它们筛选。
// 读回来时，认不出的文字归进最接近的那一栏，不丢。
const [, scene, checks] = sections, lines = ['compute','verify','cycle'], home = {context:'data', checks:'method'}, leadMost = 300
// 栏目里自己写的标题降到四级，不和栏目名混在一起。代码块照原样
const low = text => text.split(/(^```[^]*?^```[ \t]*$)/m).map((t,i) => i%2?t:t.replace(/^#{1,3}(?= )/gm,'####')).join('')
const merge = (s, v) => [...s.fields.flatMap(f => { const t = f.rows?low(tidy(v[f.key]||'')):f.key==='stuck'?(v.stuck||[]).join('、'):''; return t?['### '+labels[f.key]+'\n\n'+t]:[] }),
  s.fields.filter(f => lines.includes(f.pick)&&v[f.pick]?.length).map(f => '- '+labels[f.pick]+'　'+[v[f.pick]].flat().join('、')).join('\n')].filter(Boolean).join('\n\n')
function part(s, text, v) {
  const code = [], whole = t => t.replace(/\0(\d+)\0/g,(_,i) => code[i]) // 代码块先收起来，里面的字不当栏目名
  const put = (k, t) => { if(t.trim())v[k] = [v[k],whole(t).trim()].filter(Boolean).join('\n\n') }
  const rest = text.replace(/\r\n?/g,'\n').replace(/^```[^]*?^```[ \t]*$/gm,t => '\0'+(code.push(t)-1)+'\0').replace(/^- (算力与设备|检验方式|验证周期)　(.+)$\n?/gm,(all,name,said) => {
    const k = lines.find(x => labels[x]===name), items = said.trim().split('、')
    if(!s.fields.some(f => f.pick===k)||!items.every(x => options[k].includes(x)))return all
    v[k] = many.includes(k)?items:items[0]
    return ''
  })
  const heads = s.fields.filter(f => f.rows||f.key==='stuck'), bits = rest.split(new RegExp('^### ('+heads.map(f => labels[f.key]).join('|')+')[ \\t]*$','m'))
  put(home[s.key],bits[0])
  for(let i=1;i<bits.length;i+=2){
    const f = heads.find(x => labels[x.key]===bits[i]), items = bits[i+1].trim().split('、')
    if(f.rows)put(f.key,bits[i+1]); else if(items.every(x => options.stuck.includes(x)))v.stuck = items; else put('tried',bits[i+1])
  }
}
export function store(v) {
  const [first='', ...rest] = low(tidy(v.problem||'')).split(/\n\s*\n/), end = first.length>leadMost?Math.max(...[...'。！？!?'].map(x => first.lastIndexOf(x,leadMost-1)))+1||leadMost:first.length
  return {question:first.slice(0,end).trim(), background:[first.slice(end).trim(),...rest].filter(Boolean).join('\n\n'), materials:merge(scene,v), verify:merge(checks,v)}
}
export function recall(p) {
  /** @type {Record<string, any>} */
  const v = {problem:[p.question,p.background].filter(Boolean).join('\n\n')}
  part(scene,p.materials||'',v); part(checks,p.verify||'',v)
  return v
}

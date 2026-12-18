export const labels = {
  title:'问题名称', domain:'研究领域', department:'院系', lab:'课题组', contact:'联系人', email:'联系邮箱',
  problem:'题面原文', context:'实验室现场原文', checks:'检验方式原文',
  compute:'算力与设备', verify:'检验方式', cycle:'验证周期'
}
export const options = {
  compute:['普通电脑','CPU 集群','GPU','国产加速卡','实验仪器','其他'],
  verify:['脚本自动检验','专用硬件实测','仿真测试','专家复核','线下实验','其他'],
  cycle:['1 小时内','当天','2 至 3 天','4 至 7 天','一周以上','尚不确定']
}
export const profileFields = ['contact','email','department','lab','domain']
export const sections = [
  {key:'problem', heading:'题面', files:'baselineFile', path:'01_problem/README.md', dir:'01_problem/baseline',
   hint:'可以从研究背景、想解决的问题和预期成果写起。\n例如，已有工作能做到什么程度，哪种情况还不行？也可以附上数据与代码。'},
  {key:'context', heading:'实验室现场', files:'contextFile', path:'02_context/SETUP.md', dir:'02_context',
   hint:'写下组里实际需要的条件，例如几张什么卡、哪台仪器、什么软件和多少人手。\n现在怎样用 AI，哪些地方帮得上忙，又卡在哪里？'},
  {key:'checks', heading:'检验方式', files:'checksFile', path:'03_verify/VERIFY.md', dir:'03_verify/checks',
   hint:'怎样判断结果有进展？例如误差降到多少、证明由谁复核、实验要等多久。\n脚本、仿真、证明或线下实验都可以。有测试样例也可以一起附上。'}
]
export const limits = {title:120, domain:100, department:120, lab:120, contact:80, email:254, problem:12000, context:12000, checks:12000}
export const maxFile = 20*1024**2
export function errorOf(k,v) {
  if(k==='compute'||k==='verify'){
    if(!Array.isArray(v)||v.some(x=>!options[k].includes(x))||new Set(v).size!==v.length)return '请重新选择'+labels[k]
    return ''
  }
  if(k==='cycle') return v && !options.cycle.includes(v)?'请重新选择验证周期':''
  if(typeof v!=='string'||(!v.trim()&&k!=='lab'))return '请填写'+(sections.find(s=>s.key===k)?.heading||labels[k])
  if(v.length>limits[k])return '请将'+labels[k]+'控制在 '+limits[k]+' 字以内'
  if(k==='email'&&!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(v.trim()))return '请填写有效的邮箱地址'
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v) || (!['problem','checks','context'].includes(k)&&/[\n\r]/.test(v)))return '请去掉特殊控制字符或多余换行'
  return ''
}

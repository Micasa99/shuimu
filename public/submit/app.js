import './plate.js'
import MarkdownIt from './vendor/markdown-it.mjs'
import {sections,profileFields,labels,limits,options,maxFile,errorOf} from './form.js'
import {makePackage} from './package.js'
import {example} from './example.js'
import {phone,setupPhone} from './phone.js'

const $ = (s,root=document) => root.querySelector(s)
const $$ = (s,root=document) => [...root.querySelectorAll(s)]
const node = (tag,text='',cls='') => Object.assign(document.createElement(tag),{textContent:text,className:cls})
const icon = name => `<svg aria-hidden="true"><use href="#${name}"/></svg>`
const bio=$('#bio'), dialog=$('dialog'), scrollBox=$('.scroll'), buttons=$('#buttons'), feedback=$('#feedback')
// Only the separate submission server opts in to authenticated requests.
const previewOnly=!document.documentElement.hasAttribute('data-service')
if(previewOnly && location.protocol!=='file:'){
  const home=$('.identity')
  home.href='../'
  home.setAttribute('aria-label','返回水木研智首页')
}
const requested=new URLSearchParams(location.search).get('demo')
const view=previewOnly && !['1','example'].includes(requested)?'login':requested
const demo=['login','1','example'].includes(view)
const demoNote='试写内容仅留在当前页面，不保存草稿，也不会提交给筹备组。'
const md = new MarkdownIt({html:false,breaks:true}).disable('image')
md.renderer.rules.link_open = (tokens,i,opts,env,self) => {
  const token=tokens[i]
  const href=token.attrGet('href')||''
  if (!/^https?:\/\//i.test(href)) token.attrs=[]
  else {token.attrSet('rel','noopener noreferrer');token.attrSet('target','_blank')}
  return self.renderToken(tokens,i,opts)
}
let user, profile={}, cloud='none', editing=false, active='problem', sending=false, sizeFrame, summary={}
let files={}, pending={}, compact
const input = k => bio.elements.namedItem(k)
const sectionInput = k => $('#'+k)
const draftKey=()=> 'shuimu:paper:2:'+user.id
const profileKey=()=> 'shuimu:byline:2:'+user.id
const show = (el, yes) => {el.hidden=!yes}
const connected = () => cloud==='seafile'?'确认提交后，正文写入飞书，三份原文和附件按收件编号传到清华云盘。':cloud==='folder'?'确认提交后，正文写入飞书，材料写入本机云盘同步目录。':'清华云盘尚未配置。正文可提交到飞书，附带文件时需另行确认接收位置。'
const names = ['计算机科学与技术系','电子工程系','数学科学系','物理系','化学系','生命科学学院','医学院','材料学院','机械工程系','自动化系','环境学院','地球系统科学系','建筑学院','水利水电工程系','人文学院','社会科学学院','经济管理学院','美术学院']
const domains = ['计算机科学','信息与通信工程','数学','物理学','化学','生命科学','医学','材料科学','机械工程','控制科学与工程','环境科学','地球科学','建筑学','水利工程','人文科学','社会科学','经济学','艺术与设计']
for (const [id,items] of [['departments',names],['domains',domains]]) for(const item of items) $('#'+id).append(new Option(item,item))
for (const [i,s] of sections.entries()){
  const el=node('section','','block')
  el.dataset.key=s.key
  el.innerHTML=`<h2><label for="${s.key}"><span>0${i+1}</span>${s.heading}</label></h2>
  <textarea rows="2" id="${s.key}" maxlength="${limits[s.key]}" aria-label="${s.heading}" placeholder="${s.hint}"></textarea>
  <div class="rendered" hidden></div>
  <div class="attached"></div>
  <div class="filepick"><label>${icon('clip')}添加附件<input type="file" multiple name="${s.files}" aria-label="添加${s.heading}附件"></label><span>或将文件拖入这一段</span></div>
  <p class="error" role="alert"></p>`
  $('#blocks').append(el)
  const body=$('textarea',el), picker=$('input',el)
  body.onfocus=()=>{active=s.key}
  body.oninput=()=>{$('.error',el).textContent=''}
  picker.onchange=()=>{addFiles(s,picker.files);picker.value=''}
  body.addEventListener('keydown',e=>{
    if(!(e.metaKey||e.ctrlKey))return
    const kind={b:'bold',i:'italic',k:'link'}[e.key.toLowerCase()]
    if(kind){e.preventDefault();format(kind)}
  })
  el.ondragover=e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();el.classList.add('drag')}}
  el.ondragleave=e=>{if(!el.contains(e.relatedTarget))el.classList.remove('drag')}
  el.ondrop=e=>{
    el.classList.remove('drag')
    if(e.dataTransfer.types.includes('Files')){e.preventDefault();addFiles(s,e.dataTransfer.files)}
  }
}
for(const e of ['dragover','drop'])addEventListener(e,ev=>{if(ev.dataTransfer.types.includes('Files'))ev.preventDefault()})
function block(s){return $('.block[data-key="'+s.key+'"]')}
function addFiles(s, list){
  const incoming=Array.from(list)
  const bytes=[...Object.values(files).flat(),...incoming].reduce((x,f)=>x+f.size,0)
  const error=$('.error',block(s))
  if(!incoming.length || incoming.some(f=>!f.size || f.size>maxFile))return error.textContent='请选择非空文件，每件不超过 20 MB。'
  if(incoming.length+files[s.files].length>5||bytes>maxFile*2)return error.textContent='每段最多 5 个文件，三段合计不超过 40 MB。'
  error.textContent=''
  for(const f of incoming){
    const index=pending[s.files].indexOf(f.name)
    if(index>=0)pending[s.files].splice(index,1)
    files[s.files].push(f)
  }
  presentFiles(s);save()
}
function presentFiles(s){
  const holder=$('.attached',block(s))
  holder.replaceChildren()
  for(const group of [pending,files]){
    group[s.files].forEach((f,i)=>{
      const row=node('div','','fileline'+(group===pending?' pending':''))
      const remove=node('button')
      remove.innerHTML=icon('close')
      remove.setAttribute('aria-label','移除 '+(f.name||f))
      remove.onclick=()=>{group[s.files].splice(i,1);presentFiles(s);save()}
      row.append(node('span',group===pending?'请重新选择或移除　'+f:f.name+'　'+(f.size<1048576?Math.ceil(f.size/1024)+' KB':(f.size/1048576).toFixed(1)+' MB')),remove)
      holder.append(row)
    })
  }
}
function fit(){
  if($('#doc').hidden)return
  if($('#doc').classList.contains('reading'))return
  const y=window.scrollY
  for(const item of $$('#doc textarea')){
    if(!item.getClientRects().length)continue
    item.style.height='auto'
    item.style.height=(item.scrollHeight+2)+'px'
  }
  if(y!==window.scrollY)window.scrollTo(0,y)
}
function scheduleFit(){cancelAnimationFrame(sizeFrame);sizeFrame=requestAnimationFrame(fit)}
addEventListener('resize',scheduleFit)
document.fonts.ready.then(scheduleFit)
function renderMode(enabled){
  $('#doc').classList.toggle('reading',enabled)
  $('#readMode').setAttribute('aria-pressed',String(enabled))
  $('#readMode span').textContent=enabled?'编辑':'预览'
  for(const s of sections){
    const el=sectionInput(s.key), view=$('.rendered',block(s))
    show(el,!enabled)
    show(view,enabled)
    if(enabled){
      if(el.value.trim())view.innerHTML=md.render(el.value)
      else view.replaceChildren(node('p','尚未撰写','fine'))
    }else view.replaceChildren()
  }
  scheduleFit()
}
$('#readMode').onclick=()=>renderMode(!$('#doc').classList.contains('reading'))
function format(kind){
  if($('#doc').classList.contains('reading'))renderMode(false)
  const el=sectionInput(active)
  const start=el.selectionStart,end=el.selectionEnd
  const value=el.value.slice(start,end)
  const [prefix,sample,suffix]={
    bold:['**','加粗文字','**'],italic:['_','斜体文字','_'],heading:['## ','小标题',''],
    bullet:['- ','列表项',''],quote:['> ','引文',''],code:['`','代码','`'],link:['[','链接文字','](https://)']
  }[kind]
  const line=['heading','bullet','quote'].includes(kind)
  const pos=line?el.value.slice(0,start).lastIndexOf('\n')+1:start
  const middle=line?(el.value.slice(pos,end)||sample).replaceAll('\n','\n'+prefix):(value||sample)
  el.focus()
  el.setRangeText(prefix+middle+suffix,pos,end,'end')
  const cursor=pos+prefix.length
  if(kind==='link'&&value)el.setSelectionRange(cursor+middle.length+2,cursor+middle.length+10)
  else el.setSelectionRange(cursor,cursor+middle.length)
  save()
}
$$('[data-format]').forEach(b=>b.onclick=()=>format(b.dataset.format))
function page(id){
  document.body.dataset.page=id
  for(const name of ['login','profile','doc','done'])show($('#'+name),name===id)
  show($('.contents'),id==='login')
  show($('#account'),!!user)
  $('#account span').textContent=user?.name||'我的账号'
  show($('#sideActions'),id==='doc')
  show($('.cardhint'),id==='profile')
  compact.writing()
  updateCard()
  scheduleFit()
  window.scrollTo(0,0)
}
function getProfile(){return Object.fromEntries(profileFields.map(k=>[k,input(k).value.trim()]))}
function updateCard(){
  const current=document.body.dataset.page
  const p=current==='profile'?getProfile():current==='login'?{}:profile
  const title=current==='login'?'':$('#title').value.trim()
  $('#title').classList.toggle('long',title.length>15)
  $('#cardTitle').textContent=title||'留给下一次发现'
  $('#cardTitle').classList.toggle('long',title.length>14)
  $('#topic').textContent=current==='login'?'2026':p.domain||'研究领域'
  $('#dept').textContent=current==='login'?'空版':[p.department,p.lab].filter(Boolean).join(' · ')
  $('#who').textContent=p.contact||''
  $$('.cuts i', $('#card')).forEach((line,i)=>{
    line.classList.toggle('cut',current!=='login' && !!sectionInput(sections[i].key).value.trim())
  })
  $('#author').textContent=[profile.contact,profile.department,profile.lab].filter(Boolean).join(phone.matches?' · ':'　·　')
  compact?.refresh(pending)
}
function read(key){
  try{return JSON.parse(localStorage.getItem(key))||{}}catch{return {}}
}
function write(key,data){
  try{localStorage.setItem(key,JSON.stringify(data));return true}catch{return false}
}
function remove(key){try{localStorage.removeItem(key)}catch{}}
function data(){
  return {...profile, ...summary,title:$('#title').value.trim(), ...Object.fromEntries(sections.map(s=>[s.key,sectionInput(s.key).value]))}
}
function save(){
  if(!user)return
  if(!demo){
    const names=Object.fromEntries(sections.map(({files:k})=>[k,[...pending[k],...files[k].map(f=>f.name)]]))
    const saved=write(draftKey(),{...data(),names,section:active})
    $('#draft span').textContent=saved?'草稿已存本机':'本机保存失败'
  }
  $('#docError').textContent=''
  updateCard();scheduleFit()
}
function loadDraft(draft={}){
  renderMode(false)
  $('#title').value=draft.title||''
  summary={cycle:draft.cycle||'',compute:draft.compute||[],verify:draft.verify||[]}
  for(const s of sections){
    sectionInput(s.key).value=draft[s.key]||''
    files[s.files]=[]
    pending[s.files]=draft.names?.[s.files]||[]
    $('.error',block(s)).textContent=''
    presentFiles(s)
  }
  active=sections.find(s=>s.key===draft.section)?.key||'problem'
  $('#docError').textContent=''
  $('#draft span').textContent=demo?'试写模式':draft.names?'已恢复本机草稿':'本机草稿'
  updateCard();scheduleFit()
}
$('#doc').oninput=e=>{if(e.target.tagName==='TEXTAREA')save()}
function defaults(){return {contact:user.name,email:user.email,department:user.department,lab:user.lab,domain:user.domain}}
function fillBio(values){
  for(const k of profileFields)input(k).value=values[k]||''
  clearBioError()
  updateCard()
}
function showBio(edit=false){
  editing=edit
  fillBio(profile)
  suggested=domains[names.indexOf(input('department').value)]||''
  const hasDraft=$('#title').value||sections.some(s=>sectionInput(s.key).value)
  $('#begin span').textContent=editing?'保存并返回':hasDraft?'继续撰写':'开始撰写'
  $('#undoBio').textContent=editing?'取消修改':demo?'恢复示例署名':'恢复登录信息'
  const source=user.provider==='campus'?'校园':'本机飞书'
  $('#prefill').textContent=demo?'已带入示例署名。请勿填写真实个人信息。'
    :editing?'修改只用于这道题的署名和联系信息。':'已带入'+source+'账号资料。可以修改，也可以代表课题组出题。'
  page('profile')
}
$('#undoBio').onclick=()=>editing?page('doc'):fillBio(defaults())
let suggested=''
function clearBioError(){
  $('#bioError').textContent=''
  $('.privacy').before($('#bioError'))
  for(const field of $$('[aria-invalid]',bio)){
    field.removeAttribute('aria-invalid')
    field.removeAttribute('aria-describedby')
  }
}
bio.oninput=e=>{
  if(e.target.name==='department'){
    const idx=names.indexOf(e.target.value)
    if((!input('domain').value || input('domain').value===suggested) && idx!==-1){
      suggested=domains[idx];input('domain').value=suggested
    }
  }
  clearBioError()
  updateCard()
}
bio.onsubmit=e=>{
  e.preventDefault()
  clearBioError()
  const values=getProfile()
  for(const key of profileFields){
    const err=errorOf(key,values[key])
    if(err){
      const field=input(key)
      field.setAttribute('aria-invalid','true')
      field.setAttribute('aria-describedby','bioError')
      $('#bioError').textContent=err
      if(phone.matches)field.closest('label').after($('#bioError'))
      field.focus()
      return
    }
  }
  profile=values
  if(!demo)write(profileKey(),profile)
  page('doc')
  save()
  if(!phone.matches && !$('#title').value)$('#title').focus({preventScroll:true})
}
async function api(path,post=false,body){
  if(demo)throw new Error(demoNote)
  let r
  try{r=await fetch('./api/'+path,{method:post?'POST':'GET',body,cache:'no-store'})}
  catch{throw new Error('无法连接收题服务，请保持当前页面并检查网络。')}
  const obj=await r.json().catch(()=>({}))
  if(!r.ok||!obj.ok)throw Object.assign(new Error(obj.message||'暂时没有收到确认，请稍后重试。'),{status:r.status})
  return obj
}
async function status(){
  const state=await api('status')
  cloud=state.cloud
  $('#storage').textContent=connected()
  return state
}
async function enter(account){
  await status()
  user=account
  const draft=read(draftKey())
  profile={...defaults(),...read(profileKey())}
  for(const k of profileFields)if(draft[k])profile[k]=draft[k]
  loadDraft(draft)
  if(draft.names && profileFields.every(k=>!errorOf(k,profile[k])))page('doc')
  else showBio()
}
// 试写和登录后的编辑使用同一张题卡，不读取账号、草稿或收题配置。
function tryWriting(guest=false){
  user=guest
    ? {name:'林岚',email:'lan@example.org',department:'海洋研究所',lab:'海气组',domain:'海洋科学'}
    : {name:'李明',email:'ming@example.org',department:'地球系统科学系',lab:'气象组',domain:example.domain}
  profile=defaults()
  loadDraft(view==='example'?example:{})
  if(view==='login')showBio()
  else page('doc')
}
function initDemo(){
  $('#storage').textContent=demoNote
  $('#draft svg use').setAttribute('href','#file')
  for(const label of $$('[data-action=review] span'))label.textContent='预览并下载'
  $('#guide').content.querySelector('[data-storage]').textContent=demoNote+'可以下载一份材料包，用于正式撰写。'
  if(view!=='login')return tryWriting()
  $('#loginHint').textContent='演示使用示例身份，无需输入密码，不会提交材料。'
  $('#signIn span').textContent='体验校内登录'
  $('#guest').textContent='体验校外合作者登录'
  $('#signIn').disabled=false
  $('#signIn').onclick=()=>tryWriting()
  show($('a.try'),false)
  show($('#guest'),true)
  $('#guest').onclick=()=>tryWriting(true)
}
async function init(){
  page('login')
  if(demo)return initDemo()
  try{
    const state=await api('session')
    $('#signIn span').textContent=state.mode==='local'?'使用本机飞书账号登录':'清华大学统一身份认证登录'
    if(state.user)await enter(state.user)
  }catch(e){$('#loginHint').textContent=e.message}
  $('#signIn').disabled=false
}
$('#signIn').onclick=async()=>{
  const button=$('#signIn')
  button.disabled=true
  $('#loginHint').textContent='正在核对账号信息…'
  try{await enter((await api('login',true)).user)}
  catch(e){$('#loginHint').textContent=e.message}
  finally{button.disabled=false}
}
async function logout(){
  await api('logout',true)
  user=null;profile={};suggested=''
  $('#download').onclick=null;$('.receipt span').textContent=''
  bio.reset();loadDraft();closeDialog()
  await init()
}
function closeDialog(){
  if(sending)return
  dialog.close()
  scrollBox.replaceChildren();buttons.replaceChildren()
}
function openDialog(title,kind){
  if(phone.matches && document.activeElement.matches('input,textarea'))document.activeElement.blur()
  dialog.className=kind
  $('#dialogTitle').textContent=title
  feedback.className=''
  feedback.textContent=''
  scrollBox.replaceChildren();buttons.replaceChildren()
  if(!dialog.open)dialog.showModal()
  scrollBox.scrollTop=0
}
function action(label,fn,primary=false){
  const button=node('button',label,primary?'primary':'')
  button.onclick=async()=>{
    try{await fn()}catch(e){feedback.textContent=e.message}
  }
  buttons.append(button)
  return button
}
$('#dismiss').onclick=closeDialog
dialog.oncancel=e=>{e.preventDefault();closeDialog()}
dialog.onclick=e=>{if(e.target===dialog && !sending){
  const b=dialog.getBoundingClientRect()
  if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)closeDialog()
}}
function editPart(key){
  closeDialog()
  if(key==='author'){showBio(true);return}
  renderMode(false)
  if(key!=='title' && active!==key){
    active=key
    save()
  }else updateCard()
  fit()
  const field=sectionInput(key)
  const part=sections.find(s=>s.key===key)
  if(part && pending[part.files].length){
    const row=$('.pending',block(part))
    row.scrollIntoView({block:'center'})
    $('input',block(part)).focus({preventScroll:true})
    return
  }
  field.focus({preventScroll:true})
  field.scrollIntoView({block:'start'})
}
function editButton(key,label){
  const button=node('button',label,'phoneOnly editPart')
  button.setAttribute('aria-label',label+' · '+(sections.find(s=>s.key===key)?.heading||labels[key]||'署名'))
  button.onclick=()=>editPart(key)
  return button
}
function summaryView(doc,showFiles){
  const article=node('article','','rich')
  const title=node('h1',doc.title||'还没写标题')
  const byline=node('p',[doc.domain,doc.department,doc.lab,doc.contact,doc.email].filter(Boolean).join(' · '),'fine')
  if(showFiles){
    title.append(editButton('title',doc.title?'修改':'去写'))
    byline.append(editButton('author','修改署名'))
  }
  article.append(title,byline)
  for(const [i,s] of sections.entries()){
    const h=node('h2')
    h.append(node('span','0'+(i+1)),document.createTextNode(s.heading))
    if(showFiles)h.append(editButton(s.key,doc[s.key].trim()?'修改':'去写'))
    const body=node('div','','body')
    if(doc[s.key].trim())body.innerHTML=md.render(doc[s.key])
    else body.append(node('p','尚未填写','fine'))
    article.append(h,body)
    if(showFiles){
      for(const f of files[s.files])article.append(node('div',f.name,'fileline'))
      for(const name of pending[s.files])article.append(node('div','需重新选择 · '+name,'fileline pending'))
    }
  }
  scrollBox.append(article)
}
function tags(){
  const extra=node('details')
  extra.innerHTML='<summary>补充算力、检验方式和周期（选填）</summary>'
  for(const k of ['compute','verify']){
    const fieldset=node('fieldset')
    fieldset.append(node('legend',labels[k]))
    for(const option of options[k]){
      const label=node('label'),checkbox=node('input')
      checkbox.type='checkbox';checkbox.checked=summary[k].includes(option)
      checkbox.onchange=()=>{summary[k]=options[k].filter((v,i)=>$$('input',fieldset)[i].checked);save()}
      label.append(checkbox,document.createTextNode(option))
      fieldset.append(label)
    }
    extra.append(fieldset)
  }
  const label=node('label','验证周期'), select=node('select')
  select.append(new Option('暂不填写',''), ...options.cycle.map(c=>new Option(c,c)))
  select.value=summary.cycle
  select.onchange=()=>{summary.cycle=select.value;save()}
  label.append(select);extra.append(label)
  scrollBox.append(extra)
}
function docError(msg,el){
  renderMode(false)
  $('#docError').textContent=el?'':msg
  if(phone.matches && !el)$('#docError').scrollIntoView({block:'center'})
  if(el){
    if(el.closest('.block'))$('.error',el.closest('.block')).textContent=msg
    else {$('#docError').textContent=msg;$('#title').setCustomValidity(msg);$('#title').reportValidity();$('#title').setCustomValidity('')}
    el.focus({preventScroll:true});el.scrollIntoView({block:'center'})
  }
}
async function review(){
  const doc=data()
  const invalid=['title',...sections.map(s=>s.key)].find(k=>errorOf(k,doc[k]))
  const missing=sections.find(s=>pending[s.files].length)
  if(invalid||missing){
    const key=invalid||missing.key
    const msg=invalid?errorOf(key,doc[key]):'请重新选择或移除上次的附件。'
    if(!phone.matches)return docError(msg,sectionInput(key))
    openDialog('全文预览','review incomplete')
    summaryView(doc,true)
    const blank=invalid&&!doc[invalid].trim()
    if(blank){
      const written=sections.filter(s=>doc[s.key].trim()).length
      feedback.className='progress'
      feedback.textContent='正文已写 '+written+' / '+sections.length+' 段'+(!doc.title?'，还缺标题':'')
    }else feedback.textContent=msg
    action('返回撰写',closeDialog)
    const target=sections.find(s=>s.key===key)?.heading||'标题'
    action(invalid?(blank?'补写':'修改')+target:'检查附件',()=>editPart(key),true)
    return
  }
  if(demo){
    openDialog('试写预览','review')
    scrollBox.append(node('p',demoNote,'fine'))
    summaryView(doc,true)
    tags()
    action('返回修改',closeDialog)
    action('下载材料包',()=>download(data(),files),true)
    return
  }
  try{
    const state=await status()
    if(!state.configured)throw new Error('收题表尚未配置，草稿仍保留在本机。')
  }catch(e){
    if(e.status===401)return loginAgain()
    if(!phone.matches)return docError(e.message)
    openDialog('全文预览','review offline')
    summaryView(doc,true)
    feedback.textContent=e.message
    action('返回修改',closeDialog)
    action('重新连接',()=>{closeDialog();return review()},true)
    return
  }
  openDialog('提交预览','review')
  const attachments=Object.values(files).flat().length
  if(cloud==='none'&&attachments){
    const label=node('label')
    label.innerHTML='<input id="allowFeishu" type="checkbox"> 清华云盘尚未配置，同意本次将附件打包存入筹备组的飞书表格。'
    scrollBox.append(label)
  }else scrollBox.append(node('p',cloud==='none'?'文字和 Markdown 材料包会提交至筹备组的飞书表格。':connected(),'fine'))
  summaryView(doc,true)
  tags()
  scrollBox.append(node('p','请确认研究材料可以分享。联系邮箱单独保存，不会写入材料包。','fine'))
  action('返回修改',closeDialog)
  action('确认提交',send,true)
}
function loginAgain(){
  openDialog('请重新登录','account')
  scrollBox.append(node('p','当前登录已过期。重新登录同一账号后，可以继续编辑和提交。'))
  action('稍后',closeDialog)
  action('重新登录',async()=>{
    const state=await api('login',true)
    if(state.user.id!==user.id){closeDialog();await enter(state.user);return}
    closeDialog()
    await review()
  },true)
}
function busy(state){
  sending=state
  $$('button,input,select,summary',dialog).forEach(el=>el.disabled=state)
  feedback.className=state?'busy':''
  $('.primary',buttons).textContent=state?'正在提交…':'确认提交'
}
async function download(doc,uploads){
  const {blob,name}=await makePackage(doc,uploads)
  const a=node('a');a.href=URL.createObjectURL(blob);a.download=name;a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
async function send(){
  if(sending)return
  const allow=$('#allowFeishu')
  if(allow&&!allow.checked){
    feedback.textContent='请先确认附件接收位置，或返回修改并移除附件。'
    allow.focus();return
  }
  const doc=data(), uploads=files
  const body=new FormData()
  body.set('payload',JSON.stringify({...doc,storage:cloud,userId:user.id,allowFeishu:!!allow?.checked}))
  for(const [key,list] of Object.entries(files))for(const file of list)body.append(key,file)
  busy(true)
  feedback.textContent='正在归档材料并核对飞书收件状态，请保持页面打开。'
  try{
    const r=await api('submissions',true,body)
    busy(false);closeDialog()
    remove(draftKey())
    $('#thanks').textContent={seafile:'正文已写入飞书，清华云盘已接收材料。',folder:'正文已写入飞书，材料已写入本机同步目录。',none:'筹备组已在飞书收到正文和材料包。'}[r.storage]
    $('.receipt span').textContent=r.receipt
    $('#download').onclick=()=>download(doc,uploads)
    page('done')
  }catch(e){
    busy(false)
    if(e.status===401)return loginAgain()
    feedback.textContent=e.message
  }
}
$('#again').onclick=()=>{loadDraft();$('#download').onclick=null;showBio()}
const handlers={
  card:()=>{
    openDialog('题卡预览','zoom')
    const card=$('.mount').cloneNode(true)
    for(const el of $$('[id]',card))el.removeAttribute('id')
    scrollBox.append(card)
    if(document.body.dataset.page==='profile'){
      action('继续确认署名',closeDialog,true)
      return
    }
    action('修改署名',()=>{closeDialog();showBio(true)})
    action('继续撰写',closeDialog,true)
  },
  edit:()=>showBio(true), review,
  example:()=>{
    openDialog('填写示例','example')
    scrollBox.append(node('p','以下为大气科学方向的虚构样例，数字仅供说明。','fine'))
    summaryView(example,false)
    action('关闭示例',closeDialog)
    const tryExample=node('a','试写这道题','primary')
    tryExample.href='?demo=example';tryExample.target='_blank';tryExample.rel='noopener'
    buttons.append(tryExample)
  },
  guide:()=>{
    openDialog('征题说明','guide')
    scrollBox.append($('#guide').content.cloneNode(true))
    action('查看示例',handlers.example)
    action('知道了',closeDialog,true)
  },
  account:()=>{
    if(demo){
      openDialog('示例身份','account')
      scrollBox.append(node('p',demoNote))
      action('退出试写',()=>location.assign(previewOnly||view==='login'?'?demo=login':'./'))
      action('返回',closeDialog,true)
      return
    }
    openDialog('登录账号','account')
    scrollBox.append(node('p',user.name+' · '+(user.provider==='feishu'?'本机飞书账号':'校园账号')),node('p','退出本次会话后，文字草稿仍保存在当前浏览器。未提交的附件需重新选择。','fine'))
    action('退出登录',logout)
    action('返回',closeDialog,true)
  },
  draft:()=>{
    if(demo){
      openDialog('试写模式','draft')
      scrollBox.append(node('p',demoNote+'请在离开前下载需要保留的材料。'))
      action('继续撰写',closeDialog,true)
      return
    }
    openDialog('本机草稿','draft')
    scrollBox.append(node('p','文字和选项自动保存在当前浏览器，仅在确认提交后写入飞书。重新打开时需再次选择附件。'))
    const clear=action('清空草稿',()=>{
      clear.textContent='确认清空正文与附件'
      clear.onclick=()=>{remove(draftKey());loadDraft();closeDialog()}
    })
    action('继续撰写',closeDialog,true)
  }
}
$$('[data-action]').forEach(b=>b.onclick=handlers[b.dataset.action])
compact=setupPhone({
  current:()=>active,
  select:key=>{
    const changed=active!==key
    active=key
    if(phone.matches && $('#doc').classList.contains('reading'))renderMode(false)
    if(!$('#doc').hidden){
      if(changed)save()
      else updateCard()
    }
  },
  preview:review,
  sample:s=>{
    openDialog(s.heading+'示例','excerpt')
    scrollBox.append(node('p',example.title,'excerptTitle'))
    const body=node('div','','rendered')
    body.innerHTML=md.render(example[s.key])
    scrollBox.append(body)
    action('看完整示例',handlers.example)
    action('继续撰写',closeDialog,true)
  },
  fit
})
init()

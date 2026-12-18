// The desktop document and the compact editor share the same textareas, files and draft.
import {sections,limits} from './form.js'

export const phone=matchMedia(document.getElementById('phoneLayout').media)

const prompts={
  problem:['想解决什么问题？','从研究背景和目标写起。现有方法做到了哪一步，还有什么困难？'],
  context:['实验室里怎么做？','写下常用的设备、软件和人手。AI 已经能帮到哪一步，接下来卡在哪里？'],
  checks:['怎样算有进展？','用什么指标或实验来判断？谁来复核，验证一次需要多长时间？']
}

export function setupPhone({current,select,preview,sample,fit}){
  const get=id=>document.getElementById(id)
  const doc=get('doc'), tabs=get('sectionTabs'), toolbar=doc.querySelector('.toolbar')
  const illustration=document.querySelector('#card .plate').cloneNode(true)
  for(const layer of illustration.querySelectorAll('[id]'))layer.removeAttribute('id')
  doc.querySelector('.miniature .print').append(illustration)
  const parts=sections.map((s,i)=>{
    const field=get(s.key), panel=field.closest('.block')
    const [prompt,hint]=prompts[s.key]
    const tab=document.createElement('button')
    tab.id='tab-'+s.key
    tab.setAttribute('role','tab')
    panel.id='part-'+s.key
    tab.setAttribute('aria-controls',panel.id)
    tab.innerHTML='<span>0'+(i+1)+'</span><svg aria-hidden="true"><use href="#check"/></svg>'+s.heading
    tab.onclick=()=>switchTo(i)
    tabs.append(tab)
    const heading=panel.querySelector('h2')
    const label=document.createElement('label')
    label.htmlFor=s.key
    label.className='phoneOnly'
    label.textContent=prompt
    const help=document.createElement('button')
    help.className='phoneOnly'
    help.setAttribute('aria-label','查看'+s.heading+'示例')
    help.innerHTML='<svg aria-hidden="true"><use href="#book"/></svg>示例'
    help.onclick=()=>sample(s)
    heading.append(label,help)
    const count=document.createElement('span')
    count.className='phoneOnly count'
    panel.querySelector('.filepick').append(count)
    return {s,field,tab,panel,count,hint}
  })
  const index=()=>sections.findIndex(s=>s.key===current())
  const last=parts.length-1
  function refresh(pending){
    if(!phone.matches)return
    get('titleCount').textContent='标题　'+get('title').value.length+' / '+limits.title
    const here=index()
    for(const [i,{tab,field,s,panel,count}] of parts.entries()){
      const selected=i===here, written=!!field.value.trim(), missing=!!pending[s.files]?.length
      const status=missing?'附件待补':written?'已填写':'未填写'
      tab.tabIndex=selected?0:-1
      tab.setAttribute('aria-selected',String(selected))
      tab.setAttribute('aria-label',s.heading+'，'+status)
      tab.classList.toggle('filled',written && !missing)
      tab.classList.toggle('missing',missing)
      panel.classList.toggle('current',selected)
      if(selected){
        count.textContent=field.value.length.toLocaleString('zh-CN')+' / '+limits[s.key].toLocaleString('zh-CN')
        count.classList.toggle('near',field.value.length>=limits[s.key]*.9)
      }
    }
    doc.classList.toggle('last',here===last)
    if(here<last)get('nextSection').querySelector('span').textContent='下一段 · '+sections[here+1].heading
  }
  function switchTo(i){
    const stuck=tabs.getBoundingClientRect().top<=1
    select(parts[i].s.key)
    fit()
    // A sticky tab list always reports top=0. Anchor the new section at its
    // natural position, even when both paragraphs are several screens tall.
    if(stuck)window.scrollTo(0,window.scrollY+parts[i].panel.getBoundingClientRect().top-tabs.offsetHeight)
    else if(tabs.getBoundingClientRect().bottom>window.innerHeight*.55)tabs.scrollIntoView({block:'start'})
    parts[i].tab.focus({preventScroll:true})
  }
  tabs.onkeydown=e=>{
    const i=index()
    const target={ArrowRight:(i+1)%parts.length,ArrowLeft:(i+last)%parts.length,Home:0,End:last}[e.key]
    if(target===undefined)return
    e.preventDefault()
    switchTo(target)
  }
  get('nextSection').onclick=()=>switchTo(Math.min(last,index()+1))
  get('previous').onclick=()=>switchTo(Math.max(0,index()-1))
  get('readAll').onclick=preview

  // Keep the selection intact when tapping a formatting command with the keyboard up.
  function expand(yes){
    toolbar.classList.toggle('expanded',yes)
    get('moreTools').setAttribute('aria-expanded',String(yes))
    if(yes)scheduleCaret()
  }
  // WebKit can still send a focus-stealing mousedown after a cancelled pointerdown.
  for(const event of ['pointerdown','mousedown'])toolbar.addEventListener(event,e=>{
    if(phone.matches && e.target.closest('button'))e.preventDefault()
  })
  toolbar.addEventListener('click',e=>{
    if(phone.matches && e.target.closest('[data-format]')){
      expand(false)
      scheduleCaret()
    }
  })
  get('moreTools').onclick=()=>expand(!toolbar.classList.contains('expanded'))
  get('endWriting').onclick=()=>{
    document.activeElement.blur()
    expand(false)
    writing()
  }
  get('title').addEventListener('keydown',e=>{
    if(phone.matches && e.key==='Enter' && !e.isComposing && e.keyCode!==229){
      e.preventDefault()
      get(current()).focus()
    }
  })
  const inputs=[...get('bio').querySelectorAll('input')]
  get('bio').addEventListener('keydown',e=>{
    if(!phone.matches || e.key!=='Enter' || e.isComposing || e.keyCode===229)return
    const i=inputs.indexOf(e.target)
    if(i>=0 && i<inputs.length-1){e.preventDefault();inputs[i+1].focus()}
  })

  const viewport=window.visualViewport
  const root=document.documentElement
  // Measure only when needed. Moving the viewport on every scroll would fight
  // the reader while they look back through a long paragraph.
  let caretFrame
  function scheduleCaret(){
    if(!phone.matches || !doc.dataset.writing)return
    cancelAnimationFrame(caretFrame)
    caretFrame=requestAnimationFrame(()=>{
      const field=document.activeElement
      if(!phone.matches || field.tagName!=='TEXTAREA' || !doc.contains(field) || (viewport && viewport.scale!==1))return
      const box=field.getBoundingClientRect()
      const top=(viewport?.offsetTop||0)+(field.id==='title'?0:tabs.offsetHeight)+10
      const bottom=toolbar.getBoundingClientRect().top-16
      if(bottom-top<48 || (box.top>=top && box.bottom<=bottom))return
      // Auto-growing textareas have no internal scrollbar. A hidden copy of
      // the text up to the caret accounts for Chinese line wrapping and IME.
      const style=getComputedStyle(field)
      const measure=document.createElement('div')
      measure.style.cssText='position:fixed;top:0;left:0;visibility:hidden;white-space:pre-wrap;overflow-wrap:anywhere'
      for(const prop of ['fontFamily','fontWeight','fontSize','letterSpacing','lineHeight','wordBreak','width'])measure.style[prop]=style[prop]
      measure.textContent=field.value.slice(0,field.selectionEnd)+'\u200b'
      document.body.append(measure)
      const y=box.top+measure.getBoundingClientRect().height
      measure.remove()
      const line=parseFloat(style.lineHeight)
      if(y>bottom)window.scrollBy(0,y-bottom+line*.5)
      else if(y-line<top)window.scrollBy(0,y-line-top-4)
    })
  }
  function positionTools(){
    // A zoomed visual viewport is not a keyboard. Leave pinch zoom to the browser.
    if(!phone.matches || !viewport)return
    const inset=viewport.scale===1 ? Math.max(0,innerHeight-viewport.height-viewport.offsetTop) : 0
    root.style.setProperty('--keyboard',Math.round(inset)+'px')
  }
  function writing(){
    const target=document.activeElement
    const focused=phone.matches && !doc.hidden && doc.contains(target) && target.tagName==='TEXTAREA'
    const mode=focused?(target.id==='title'?'title':'body'):''
    if(!mode && phone.matches && toolbar.contains(target) && doc.dataset.writing)return
    if(mode)doc.dataset.writing=mode
    else {delete doc.dataset.writing;expand(false)}
    positionTools()
    if(mode)scheduleCaret()
  }
  doc.addEventListener('focusin',writing)
  doc.addEventListener('focusout',()=>requestAnimationFrame(writing))
  doc.addEventListener('input',e=>{if(!e.isComposing)scheduleCaret()})
  doc.addEventListener('compositionend',scheduleCaret)
  doc.addEventListener('keyup',e=>{if(e.key.startsWith('Arrow')||e.key==='End'||e.key==='Home')scheduleCaret()})
  viewport?.addEventListener('resize',()=>{positionTools();scheduleCaret()})
  viewport?.addEventListener('scroll',positionTools)

  function syncLayout(){
    for(const {field,s,panel,tab,hint} of parts){
      field.placeholder=phone.matches?hint:s.hint
      if(phone.matches){
        panel.setAttribute('role','tabpanel')
        panel.setAttribute('aria-labelledby',tab.id)
      }else{
        panel.removeAttribute('role')
        panel.removeAttribute('aria-labelledby')
      }
    }
    writing()
    select(current())
    requestAnimationFrame(fit)
  }
  phone.addEventListener('change',syncLayout)
  syncLayout()
  return {refresh,writing}
}

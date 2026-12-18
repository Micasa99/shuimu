// Run against the actual build, under the requested base path, on a random loopback port.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import path from 'node:path'
import { chromium, webkit } from 'playwright'
import { siteServer } from '../scripts/serve.mjs'
import { BASE } from '../src/lib/site.mjs'

const server=siteServer(path.join(import.meta.dirname,'../dist'),BASE)
server.listen(0,'127.0.0.1')
await once(server,'listening')
const base='http://127.0.0.1:'+server.address().port, url=base+BASE
const engine=process.env.BROWSER==='webkit'?webkit:chromium
const errors=[], results=new Set()
const run = async()=>{
  const browser=await engine.launch()
  try{
    const ctx=await browser.newContext({reducedMotion:'reduce'})
    ctx.on('weberror',e=>errors.push(String(e.error())))
    ctx.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url())})
    ctx.setDefaultTimeout(7000)
    ctx.on('request',req=>{
      if(req.url().startsWith('http') && !req.url().startsWith(url))errors.push(req.url())
      if(req.url().includes('/api/'))errors.push('Unexpected API request: '+req.url())
    })
    const p=await ctx.newPage()
    const get=s=>p.locator(s)
    const width=async(w,h=854)=>p.setViewportSize({width:w,height:h})
    const click=s=>get(s).click()
    const close=()=>click('#close')
    const text=s=>get(s).innerText()
    const checkPage=async tag=>{
      const result=await p.evaluate(()=>{
        const bad=[]
        if(document.documentElement.scrollWidth>innerWidth+1)bad.push('page '+document.documentElement.scrollWidth)
        for(const el of document.querySelectorAll('.bar,.head,.caption,#resourceTypes,#problemTypes,#newsTypes,#query,.ctas,.controls,#panel,nav .workspace,.row .name')){
          if(el.offsetWidth&&el.scrollWidth>el.clientWidth+1)bad.push((el.id||el.className)+' '+el.scrollWidth+'>'+el.clientWidth)
        }
        return bad
      })
      if(result.length)errors.push([tag,result])
    }
    const gather=async()=>{
      for(const href of await p.locator('a[href]').evaluateAll(items=>items.map(a=>a.href)))results.add(href)
    }
    const exercise=async w=>{
      await width(w)
      await p.goto(url,{waitUntil:'networkidle'})
      await p.evaluate(()=>document.fonts.ready)
      await gather()
      for(const section of [0,1,2,3,4]){
        if(w<=720 && !(await get('#nav').isVisible()))await click('#burger')
        await get('#nav > button').nth(section).click()
        await get('#menu').waitFor()
        await checkPage(w+' menu '+section)
        await gather()
      }
      await p.keyboard.press('Escape')
      await click('.fast [data-open=cluster]')
      await get('dialog .panel-actions button').click()
      assert.equal(await get('.panel-actions button').last().getAttribute('aria-pressed'),'true')
      await close()
      await click('.workspace')
      assert.match(await text('#panel'),/高性能计算平台/)
      await get('#panel [data-open=cluster]').click()
      await get('.panel-actions button').last().click()
      await close()
      await p.keyboard.press('Control+k')
      await get('#query').fill('气象')
      await p.keyboard.press('Enter')
      assert.match(await text('#panel'),/CMFD/)
      await click('#back')
      assert.equal(await get('#query').inputValue(),'气象')
      await get('#query').fill('xxxxyyyzzz')
      assert.match(await text('#hits'),/未找到/)
      await close()
      await click('[data-go=wake]')
      await click('[data-slide=wake] [data-open=write]')
      assert.match(await get('[name=question]').inputValue(),/雷诺数/)
      await get('[name=question]').fill('测试研究 <code>草稿</code> '+w)
      await get('#project [name=type]').selectOption('论文复现')
      const dl=p.waitForEvent('download')
      await click('#export')
      const note=await dl
      assert.match(await fs.readFile(await note.path(),'utf8'),/论文复现/)
      await click('#project [type=submit]')
      assert.equal(await text('#panelTitle'),'我的工作台')
      await p.reload()
      await click('.workspace')
      assert.match(await text('#panel'),/测试研究 <code>草稿/)
      await click('.remove');await click('.remove')
      await close()
      await click('.event:first-child')
      const calendar=p.waitForEvent('download')
      await click('#ics')
      const ics=await calendar
      assert.match(await fs.readFile(await ics.path(),'utf8'),/20261221T150000/)
      await close()
      await click('.fast [data-filter]')
      assert.equal(await get('#resourceList button').count(),3)
      await get('#problemTypes button').last().click()
      await click('.featureBrief button')
      await gather()
      await close()
      await p.evaluate(()=>scrollTo(0,0))
      await click('[data-go=sky]')
      await p.keyboard.press('ArrowRight')
      await get('article[data-slide=call]').waitFor()
      for(const id of await p.evaluate(async()=>{const m=await import('./campus/library.js');return [...m.resources,...m.news,...m.events,...m.problems].map(x=>x.id).concat(['newsall','allResources','calendarall','directory','desk','write','contest','sources','help'])})){
        await p.evaluate(k=>{const btn=document.createElement('button');btn.dataset.open=k;document.body.append(btn);btn.click();btn.remove()},id)
        await get('dialog').waitFor()
        await checkPage(w+' modal '+id)
        await gather()
        await close()
      }
      console.log('Interaction path OK',w)
    }
    for(const w of [1440,390]){
      await exercise(w)
      await p.goto(url+'?cover=winter',{waitUntil:'networkidle'})
      await get('#resourceList button').first().waitFor()
      assert.match(await get('article[data-slide=call] img').evaluate(e=>e.currentSrc),/call-winter/)
      await click('article[data-slide=call] .primary')
      await click('#signIn')
      if(w===1440)await click('#begin')
      else assert.equal(await get('#title').inputValue(),'示例问题')
      await get('#title').fill('示例问题')
      await get('#doc').waitFor()
      assert.equal(await get('#draft span').textContent(),'试写已暂存')
      await get('a.identity').click()
      assert.equal(p.url(),url)
      await click('[data-open=directory]')
      await click('#panel [data-open=kepler]')
      assert.match(await text('#panel'),/观测窗口/)
      await close()
      await click('[data-slide=call] [data-open=contest]')
      await click('#panel a[href*="demo=example"]')
      await get('#doc').waitFor()
      assert.match(await get('#title').inputValue(),/气压/)
      await p.goto(url+'submit/?demo=invalid')
      await get('#guest').waitFor()
      assert.match(await text('#loginHint'),/示例身份/)
      await p.goto(url+'submit/?demo=1')
      await get('#doc').waitFor()
    }
    await p.goto(url)
    await p.evaluate(()=>document.fonts.ready)
    for(const w of [320,350,360,375,386,390,414,440,480,540,640,720,721,734,768,820,835,860,875,960,1000,1060,1061,1120,1141,1200,1261,1280,1381,1440,1576,1699,1700,1728,1920,2304]){
      await width(w)
      for(const type of ['call','sky','wake']){
        await get('[data-go='+type+']').evaluate(b=>b.click())
        await checkPage(w+' '+type)
      }
    }
    for(const href of results)if(href.startsWith(base)){
      const target=new URL(href)
      assert(target.pathname.startsWith(BASE),href)
      if(target.pathname===BASE && target.hash){
        if(!await get(target.hash).count())errors.push(href)
      }else if(!(await ctx.request.get(href)).ok())errors.push(href)
    }
    console.log('Checked local links and anchors. Destinations including external sources:',results.size)
    await width(1440,900)
    await p.emulateMedia({reducedMotion:'no-preference'})
    await p.goto(url+'?slide=wake')
    await p.waitForFunction(()=>document.querySelector('video').currentTime>.4)
    await click('#theme')
    await p.waitForFunction(()=>{const v=document.querySelector('video');return v.currentSrc.includes('wake-dark.mp4')&&v.currentTime>.3})
    await click('.film-toggle')
    assert(await get('video').evaluate(v=>v.paused))
    await click('#play')
    await click('#play')
    console.log(engine.name(),'light and dark wake videos OK')
    await p.goto(url+'brand/')
    await click('.sb-h')
    assert.equal(p.url(),url)
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
}
try{
  await run()
}finally{
  server.close()
  server.closeAllConnections()
}

// 独立的浏览器检查。只在随机的本机端口使用示例身份和内存收件，不读取飞书或云盘配置。
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { example } from '../public/submit/example.js'

const browserType = createRequire(import.meta.url)('playwright')[process.env.BROWSER || 'chromium']
process.env.SHUIMU_AUTH_MODE = 'local'
const { createSubmissionServer } = await import('./server.mjs')
const account = {id:'example', provider:'campus', name:'李明', email:'ming@example.org',
  department:'地球系统科学系', lab:'气象组', domain:example.domain}
const output = join(import.meta.dirname, '../.dev/submission')
const received = []
let user, calls = 0, available = true
const server = createSubmissionServer({
  configured:()=>available, cloudMode:()=>'none', currentUser:()=>user,
  handleAuth(req,res,path){
    if(path.startsWith('/api/')) calls++
    if(!['/api/session','/api/login','/api/logout'].includes(path))return false
    if(path==='/api/login')user=account
    if(path==='/api/logout')user=null
    res.writeHead(200,{'Content-Type':'application/json'})
    res.end(JSON.stringify({ok:true,mode:'campus',user}))
    return true
  },
  submit(doc,files){
    received.push({doc,files})
    if(received.length%2===1)throw new Error('模拟收件中断')
    return {receipt:'TEST-18',storage:'none'}
  }
})

const browser = await browserType.launch()
const errors = []
async function run(phone){
  const viewport=phone?{width:390,height:844}:{width:1440,height:920}
  const ctx=await browser.newContext({viewport,reducedMotion:'reduce',hasTouch:phone,isMobile:phone,deviceScaleFactor:phone?2:1})
  ctx.setDefaultTimeout(7000)
  ctx.on('weberror',e=>errors.push(e.error()))
  const page=await ctx.newPage()
  const get=selector=>page.locator(selector)
  const base='http://127.0.0.1:'+server.address().port+'/'
  const capture=async(name,fullPage=!phone)=>{
    await page.mouse.move(0,0)
    await page.evaluate(async()=>{
      await document.fonts.ready
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    })
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name)
    await page.screenshot({path:join(output,(phone?'phone-':'desktop-')+name+'.png'),fullPage,animations:'disabled'})
  }
  const review=get('[data-action=review]:visible, #readAll:visible')
  const doneWriting=async()=>{
    if(phone && await get('#endWriting').isVisible())await get('#endWriting').tap()
  }
  user=null
  const before=calls
  await page.goto(base+'?demo=login')
  await get('#guest').waitFor()
  assert.equal(await get('#dept').textContent(),'空版')
  await capture('login')
  if(phone){
    await get('.proof button').tap()
    await get('dialog.example').waitFor()
    await get('#dismiss').tap()
  }
  await get('#theme').focus()
  // Option+Tab includes buttons in WebKit's default macOS keyboard navigation.
  await page.keyboard.press(browserType.name()==='webkit' && process.platform==='darwin'?'Alt+Tab':'Tab')
  assert(await get('#signIn').evaluate(el=>el===document.activeElement))
  assert.equal(await get('.stop').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(76, 63, 96)')
  await page.keyboard.press('Enter')
  await get('#begin').click()
  await get('#title').fill('试写')
  assert.equal(await get('#cardTitle').textContent(),'试写')
  assert.equal(calls,before)
  assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage)),['shuimu:trial:1:campus'])
  await page.reload()
  await get('#doc').waitFor()
  assert.equal(await get('#title').inputValue(),'试写')
  assert.equal(calls,before)

  await page.goto(base)
  await get('#signIn').click()
  await get('#begin').waitFor()
  await capture('profile')
  if(phone){
    await get('.profileCard').tap()
    await get('dialog.zoom').waitFor()
    await get('#dismiss').tap()
    await get('[name=email]').fill('未完整')
    await get('#begin').tap()
    assert(await get('[name=email][aria-invalid=true]').isVisible())
    await get('[name=email]').fill(account.email)
  }
  await get('#begin').click()
  await get('#doc').waitFor()
  assert.equal(await get('#draft span').textContent(),'草稿已存本机')
  await capture('editor')
  await review.click()
  if(phone){
    await get('dialog.incomplete').waitFor()
    await get('#buttons .primary').tap()
  }
  assert(await get('#title').evaluate(el=>document.activeElement===el))
  await get('#title').fill(example.title)
  await doneWriting()
  await get('.byline button').click()
  await get('[name=contact]').fill('临时改名')
  assert.equal(await get('#who').textContent(),'临时改名')
  await get('#undoBio').click()
  assert.equal(await get('#who').textContent(),account.name)
  for(const [i,key] of ['problem','context','checks'].entries()){
    if(phone && i)await get('#nextSection').tap()
    if(phone)assert.equal(await get('#tab-'+key).getAttribute('aria-selected'),'true')
    await get('#'+key).fill(example[key])
    if(phone && i===0){
      await get('#moreTools').tap()
      await get('[data-format=italic]').waitFor()
      await get('#problem').selectText()
      await get('[data-format=bold]').tap()
      assert.equal(await get('#problem').inputValue(),'**'+example.problem+'**')
      await get('#problem').fill(example.problem)
    }
    await doneWriting()
    assert.equal(await get('#card .cut').count(),i+1)
  }
  if(phone){
    available=false
    await review.tap()
    await get('dialog.offline .rich').waitFor()
    assert.equal(await get('dialog #buttons .primary').textContent(),'重新连接')
    available=true
    await get('#buttons .primary').tap()
    await get('dialog.review').waitFor()
    await capture('review')
    await get('[aria-label="修改 · 实验室现场"]').tap()
    await get('#context').waitFor()
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('shuimu:paper:2:example')).section),'context')
    await doneWriting()
    await get('#tab-problem').tap()
  }else await get('#readMode').click()
  await page.evaluate(()=>scrollTo(0,0))
  await capture('example')
  if(phone){
    await get('.mobileCard').click()
    await capture('card',false)
    await get('#dismiss').click()
  }
  await get('#theme').click()
  await capture('night')
  await get('#theme').click()
  if(!phone)await get('#readMode').click()
  const draft=()=>page.evaluate(()=>localStorage.getItem('shuimu:paper:2:example'))
  const original=await draft()
  const beforeDemo=calls
  if(phone){
    await get('.block.current h2 button').tap()
    await capture('excerpt')
    await get('#buttons button:first-child').tap()
  }else await get('.sample').click()
  const popup=ctx.waitForEvent('page')
  await get('dialog a.primary').click()
  const demo=await popup
  await demo.locator('#title').fill('独立试写')
  if(phone)await demo.locator('#endWriting').tap()
  await demo.locator('[data-action=review]:visible, #readAll:visible').click()
  const zip=demo.waitForEvent('download')
  await demo.locator('#buttons .primary').click()
  assert.equal((await zip).suggestedFilename(),'独立试写.zip')
  await demo.close()
  await get('#dismiss').click()
  assert.equal(calls,beforeDemo)
  assert.equal(await draft(),original)
  {
    const previous=received.length
    const file={name:'sample.csv',mimeType:'text/csv',buffer:Buffer.from('id,value\n1,2')}
    const pick=()=>get('[name=baselineFile]').setInputFiles(file)
    await pick()
    if(phone)await get('#tab-checks').tap()
    await page.reload()
    if(phone)await get('#tab-checks[aria-selected=true]').waitFor()
    else await get('.pending').waitFor()
    assert.equal(await get('#title').inputValue(),example.title)
    await review.click()
    if(phone){
      await get('dialog.incomplete #feedback').waitFor()
      await get('#buttons .primary').tap()
      await get('.block.current .pending').waitFor()
    }else await get('.block .error:not(:empty)').waitFor()
    await pick()
    await review.click()
    const confirm=get('#buttons .primary')
    await confirm.click()
    assert.equal(received.length,previous)
    await get('#allowFeishu').check()
    await confirm.click()
    await get('#feedback:not(.busy):not(:empty)').waitFor()
    assert.equal(received.length,previous+1)
    assert.equal(JSON.parse(await draft()).title,example.title)
    await confirm.click()
    await get('#done').waitFor()
    assert.equal(received[previous+1].files.baselineFile[0].name,file.name)
    assert.equal(received[previous+1].doc.contact,account.name)
    assert.equal(await get('.receipt span').textContent(),'TEST-18')
    assert.equal(await draft(),null)
  }
  await ctx.close()
}
try{
  await mkdir(output,{recursive:true})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  await run(false)
  await run(true)
  assert.deepEqual(errors,[])
  console.log('通过桌面与手机检查，截图已写入 .dev/submission/')
}finally{
  await browser.close()
  server.close()
  server.closeAllConnections()
}

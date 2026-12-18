import { chromium, webkit } from 'playwright'
import assert from 'node:assert/strict'
const url=new URL('../dist/submit/mobile.html',import.meta.url)
for(const browserType of [chromium,webkit]){
  const b=await browserType.launch()
  try{
    for(const width of [390,1440]){
      const page=await b.newPage({viewport:{width,height:860},isMobile:width<500,hasTouch:width<500})
      const errors=[]
      page.setDefaultTimeout(5000)
      page.on('request',req=>{if(/^https?:/.test(req.url()))errors.push(req.url())})
      page.on('pageerror',e=>errors.push(e.message))
      page.on('requestfailed',req=>errors.push('failed '+req.url().slice(0,90)))
      await page.goto(url.href)
      const editor=width>760?page.frameLocator('iframe'):page
      await editor.locator('#signIn').click()
      await editor.locator('#begin').click()
      await editor.locator('#problem').waitFor()
      await editor.locator('#nextSection').click()
      await editor.locator('#context').fill('离线编辑')
      if(width<=760){
        await page.reload()
        await editor.locator('#context').waitFor()
        assert.equal(await editor.locator('#context').inputValue(),'离线编辑')
      }
      if(width>760)await page.getByText('填写示例').click()
      else await page.goto(url.href+'?demo=example')
      await editor.locator('#readAll').click()
      const download=page.waitForEvent('download')
      await editor.locator('#buttons .primary').click()
      const file=await download
      assert(file.suggestedFilename().endsWith('.zip'))
      assert.deepEqual(errors,[])
      console.log(browserType.name(),width,'mobile.html + ZIP OK')
      await page.close()
    }
  }finally{await b.close()}
}

// 构建可独立打开的试写页。只读取 public 内的静态资源。
import {readFileSync,writeFileSync,mkdirSync,readdirSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join,extname,dirname} from 'node:path'
const {buildSync}=createRequire(import.meta.url)('esbuild')
const root=join(import.meta.dirname,'../public/submit')
const read=name=>readFileSync(join(root,name),'utf8')
const mime={'.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg'}
function inline(file){
  if(!mime[extname(file)])throw Error('Unsupported asset: '+file)
  return 'data:'+mime[extname(file)]+';base64,'+readFileSync(join(root,file)).toString('base64')
}
function css(file){
  return read(file).replace(/url\((\.{1,2}\/[^)]+)\)/g,(_,path)=>'url('+inline(join(dirname(file),path))+')')
}
const script=buildSync({
  stdin:{contents:"import './theme.js'; import './app.js'",resolveDir:root},
  write:false,bundle:true,minify:true,target:'es2022',legalComments:'inline'
}).outputFiles[0].text
const notices=[...readdirSync(join(root,'../fonts')).filter(s=>s.endsWith('.txt')).sort().map(s=>'../fonts/'+s),'vendor/markdown-it-LICENSE.txt']
const shell=`
  <style id="previewStyle">
    body.device{background:#f4f3f6;justify-content:center;align-items:center;padding:0 0 24px}
    .device nav{display:flex;align-items:center;gap:30px;height:60px}
    .device nav a{font:400 14px var(--font-ui);color:#656069;text-decoration:none;line-height:44px}
    .device nav a[aria-current]{font-weight:500;color:#4c3f60;text-decoration:underline;text-underline-offset:8px}
    .device iframe{width:390px;height:clamp(568px,100dvh - 88px,844px);border:0;outline:1px solid #20192819;border-radius:22px;background:white;box-shadow:0 16px 50px -24px #30203955}
  </style>
  <script>
    if(window===window.top && innerWidth>760 && !matchMedia('(pointer:coarse) and (max-width:960px)').matches){
      const mode=new URLSearchParams(location.search).get('demo')
      const selected=['1','example'].includes(mode)?mode:'login'
      const nav=document.createElement('nav')
      nav.setAttribute('aria-label','手机预览入口')
      for(const [id,label] of [['login','征题首页'],['1','空白写题'],['example','填写示例']]){
        const link=document.createElement('a')
        link.href='?demo='+id
        link.textContent=label
        if(selected===id)link.setAttribute('aria-current','page')
        nav.append(link)
      }
      const frame=document.createElement('iframe')
      frame.title='征题手机版'
      frame.src='?demo='+selected+'&phone=1'
      document.head.append(document.getElementById('previewStyle'))
      document.body.className='device'
      document.body.replaceChildren(nav,frame)
    }else{
      ${script}
    }
  </script>`
const result=read('index.html')
  .replace(/<link rel="stylesheet"(.*?) href="([^"]+)"(.*?)>/g,(_,attrs,file,media)=>'<style'+attrs+media+'>'+css(file)+'</style>')
  .replace(/(src|href)="(\.{1,2}\/[^"]+\.(?:svg|png|jpg))"/g,(_,key,file)=>key+'="'+inline(file)+'"')
  .replace('<script src="./theme.js"></script>','')
  .replace('<script type="module" src="./app.js"></script>',()=>shell)
  .replace('</body>',()=>'<template id="licenses">'+notices.map(read).join('\n').replaceAll('&','&amp;').replaceAll('<','&lt;')+'</template></body>')
if(!result.includes("connect-src 'none'") || result.includes('data-service lang=') ||
   /\s(?:src|href)="\.{1,2}\//.test(result) || result.includes('url(./') || result.includes('url(../')){
  throw Error('离线文件仍有外链资源，或试写隔离设置缺失。')
}
const out=join(import.meta.dirname,'../dist/submit/mobile.html')
mkdirSync(dirname(out),{recursive:true})
writeFileSync(out,result)
console.log('dist/submit/mobile.html')

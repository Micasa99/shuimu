// The page shell: head, the bar, the foot. Every page is page(ctx, {...}).
import { html, raw } from './html.mjs';
import { url, NAME, DESC, CENTERS, LINKS } from './site.mjs';

// Fonts are cut to the characters the site uses (scripts/fonts.py writes public/fonts/*.woff2).
// The body text uses the reader's own Chinese sans (PingFang, Microsoft YaHei, Noto Sans SC); only display type is loaded.
const FACES = [
  ['Noto Serif SC', 300, 'serif-300'],
  ['Noto Serif SC', 400, 'serif-400'],
  ['Cormorant Garamond', 600, 'latin-600'],
  ['Google Sans Code', 400, 'code-400'],
];
const faces = () => FACES.map(([f, w, file]) => `@font-face{font-family:"${f}";font-weight:${w};font-display:swap;src:url("${url(`/fonts/${file}.woff2`)}")}`).join('');

// Before paint: the reader's choice, else the system's.
const THEME = `(function(){try{var t=localStorage.getItem('theme');if(!t)t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.dataset.theme=t;if(localStorage.getItem('api')==='1')document.documentElement.classList.add('api')}catch(e){}})()`;

const SCRIPT = `(function(){var h=document.documentElement;
document.addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;
if(b.classList.contains('theme')){var t=h.dataset.theme==='dark'?'light':'dark';h.dataset.theme=t;try{localStorage.setItem('theme',t)}catch(e){}}
if(b.classList.contains('apis')){var on=h.classList.toggle('api');b.setAttribute('aria-pressed',on);try{localStorage.setItem('api',on?'1':'0')}catch(e){}}
if(b.dataset.copy){navigator.clipboard&&navigator.clipboard.writeText(b.dataset.copy).then(function(){var l=b.textContent;b.textContent='已复制';setTimeout(function(){b.textContent=l},1600)})}});
var a=document.querySelector('.apis');if(a)a.setAttribute('aria-pressed',h.classList.contains('api'))})()`;

export function bar(active) {
  return html`<header class="top"><a class="brand" href="${url('/')}" aria-label="${NAME}，首页"><img class="on-light" src="${url('/brand/lockup-horizontal.svg')}" alt="${NAME}" width="168" height="26"><img class="on-dark" src="${url('/brand/lockup-horizontal-reverse.svg')}" alt="" width="168" height="26"></a>
<nav aria-label="五个中心">${CENTERS.map((c) => html`<a href="${url(c.path)}"${active === c.id ? raw(' class="on" aria-current="page"') : ''}>${c.name}</a>`)}</nav>
<div class="acts"><a href="${url('/connect/')}"${active === 'connect' ? raw(' class="on" aria-current="page"') : ''}>接入</a><button class="apis" type="button" aria-pressed="false" title="看每一块背后的接口">接口</button><a class="signin" href="${LINKS.login}">登录</a><button class="theme" type="button" aria-label="切换深浅色"><svg viewBox="0 0 18 18" aria-hidden="true"><rect x="1" y="1" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M1 17V1h16Z" fill="currentColor"/></svg></button></div></header>`;
}

export function foot() {
  return html`<footer class="foot"><div class="wrap"><a class="brand" href="${url('/')}"><img class="on-light" src="${url('/brand/lockup-vertical.svg')}" alt="${NAME}" width="44" height="150"><img class="on-dark" src="${url('/brand/lockup-vertical-reverse.svg')}" alt="" width="44" height="150"></a>
<div class="cols"><div><h4>五个中心</h4>${CENTERS.map((c) => html`<a href="${url(c.path)}">${c.full}</a>`)}</div>
<div><h4>接入</h4><a href="${url('/connect/')}">人和 agent 从哪里进</a><a href="${LINKS.skill}">给 agent 的说明</a><a href="${LINKS.api}">接口清单</a></div>
<div><h4>水木研智</h4><a href="${url('/about/')}">关于</a><a href="${url('/about/#plates')}">图版的出处</a></div></div>
<p class="who">${NAME} · ${DESC}</p><p class="note">图版 I 至 XIII 为历史原件，X 与 XIII 为 CC BY 4.0，其余为公有领域；XIV 至 XVII 为示意样张。出处见<a class="link" href="${url('/about/#plates')}">关于</a>。</p></div></footer>`;
}

/** A whole page. main: markup for <main>. cls: a page class such as 'p-problems' that its CSS is scoped under. */
export function page(ctx, { title, desc = DESC, active = '', cls = '', main, head = '' }) {
  const t = title ? `${title} · ${NAME}` : `${NAME} · ${DESC}`;
  return `<!doctype html>
<html lang="zh-CN" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${html`${t}`}</title><meta name="description" content="${html`${desc}`}">
<meta property="og:title" content="${html`${t}`}"><meta property="og:description" content="${html`${desc}`}"><meta property="og:image" content="${url('/brand/og.jpg')}">
<link rel="icon" href="${url('/brand/favicon.svg')}" type="image/svg+xml"><link rel="stylesheet" href="${url('/site.css')}">
<style>${faces()}</style><script>${THEME}</script>${head}</head>
<body class="${cls}">${bar(active)}<main id="main">${main}</main>${foot()}<script>${SCRIPT}</script></body></html>`;
}

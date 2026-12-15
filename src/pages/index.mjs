// 首页：图版围着一张空版，空版里写着五句话和一个输入框。往下是五个中心各一屏（由一张旧图版开门），
// 谁从哪扇门进，人和 agent 从哪里接进来。
import { html, raw } from '../lib/html.mjs';
import { url, CENTERS, LINKS, center } from '../lib/site.mjs';
import { page } from '../lib/layout.mjs';
import { wheel } from '../lib/wheel.mjs';
import { plate, state, copyline } from '../lib/parts.mjs';

const ASK = (cls) => html`<form class="${cls}" action="${url('/research/')}" method="get"><input name="q" aria-label="一句话的问题" placeholder="写下一句话的问题" autocomplete="off"><button class="btn">开始研究</button></form>`;
const LINE = (c, k) => html`<span class="t">${c.slogan}${k < 4 ? '，' : '。'}</span>`;

function hero(ctx) {
  const lines = CENTERS.map((c, k) => html`<li><a href="#${c.id}">${LINE(c, k)}<span class="c">${c.name}</span></a></li>`);
  const inner = html`<div class="say"><h1 class="sr">水木研智</h1><ol class="five">${lines}</ol>
<div class="next"><p class="k"><b class="num">XVIII</b><span class="yr">2026</span></p><p class="nx">下一张图版，是你的。</p>${ASK('ask')}</div></div>`;
  const strip = ctx.plates.slice(0, 17).reverse().map((p) => html`<a href="${url(`/about/#plate-${p.i}`)}"><span class="im print${p.kind === 'photo' ? '' : ' edge'}"><img src="${url(`/plates/640/${p.file}`)}" alt="${p.short}" loading="lazy"></span><span class="cap"><b class="num">${p.n}</b><span class="yr">${p.year}</span></span></a>`);
  const phone = html`<section class="m-hero wrap"><p class="k"><b class="num">XVIII</b><span class="yr">2026</span><span>下一张图版，是你的。</span></p>
<ol class="five">${CENTERS.map((c, k) => html`<li><a href="#${c.id}">${LINE(c, k)}<span class="c">${c.name}</span></a></li>`)}</ol>
<div class="m-ask press">${ASK('m-form')}</div><div class="m-strip" aria-label="图版年表，从最近的一张往回翻">${strip}</div></section>`;
  return html`${wheel(ctx, inner)}${phone}`;
}

/** One centre's gallery: its opening plate, the slogan, the way in, and the centre's own teaser (from its page module). */
async function gallery(ctx, c) {
  const mod = await import(`./${c.id}.mjs`).catch(() => null);
  const body = mod?.teaser ? mod.teaser(ctx) : html`<p class="lede">${c.like}。</p>`;
  return html`<section class="door wrap" id="${c.id}"><div class="door-pl">${plate(ctx, c.plate, { cap: 'q' })}</div>
<div class="door-b"><header><p class="kick"><b>${c.full}</b><span>${c.like}</span></p><h2>${c.slogan}</h2><div class="go"><a class="more" href="${url(c.path)}">进入${c.full}<span aria-hidden="true"> →</span></a>${state(c.today)}</div></header>${body}</div></section>`;
}

// 谁从哪扇门进: the four kinds of people in the product design, each with the door they come in by and the one they pass through.
const WHO = [
  { id: 'ug', who: '本科生', says: '上来就用 agent 做研究', main: 'research', also: 'problems', first: ['写下一句话的问题，交给自动研究或自己的 Claude Code', url('/research/')] },
  { id: 'pg', who: '研究生', says: '租机器、配环境、领科研 token', main: 'resources', also: 'research', first: ['看资源中心的价目表', url('/resources/')] },
  { id: 'lab', who: '课题组', says: '组里的人和 agent 在同一道题上推进', main: 'collaborate', also: 'problems', first: ['把课题写成一道题，大家各自接', url('/problems/')] },
  { id: 'dept', who: '院系和学校', says: '统筹资源，自己部署更放心，也能办比赛', main: 'resources', also: 'challenges', first: ['看额度、用量和自部署', url('/resources/#deploy')] },
];

function who(ctx) {
  const doorOf = (id, big) => { const c = center(id); return html`<a class="wd${big ? ' big' : ''}" href="${url(c.path)}">${plate(ctx, c.plate, { cap: false })}<span><b>${c.full}</b><i>${c.slogan}</i></span></a>`; };
  return html`<section class="who wrap" id="who"><div class="sec-h"><h2>谁从哪扇门进</h2><p class="en">Who comes in where</p></div>
<div class="who-c">${WHO.map((w, k) => html`<input type="radio" name="who" id="who-${w.id}"${k === 0 ? raw(' checked') : ''}><label for="who-${w.id}">${w.who}</label>`)}
<div class="routes">${WHO.map((w) => html`<div class="r r-${w.id}"><p class="says">${w.says}</p><div class="doors">${doorOf(w.main, true)}${doorOf(w.also)}</div><a class="first link" href="${w.first[1]}">${w.first[0]}<span aria-hidden="true"> →</span></a></div>`)}</div></div></section>`;
}

async function connect(ctx) {
  const mod = await import('./connect.mjs').catch(() => null);
  return html`<section class="join wrap" id="join"><div class="sec-h"><h2>人走门户，agent 走接口</h2><p class="en">One account, one token, one interface, one ledger</p></div>
${mod?.hub ? mod.hub(ctx) : ''}<div class="tell-agent"><p>让你的 agent 来：网页上能点的，它都能调。</p>${copyline(mod?.SENTENCE || `读 ${LINKS.skill}，替我接一道题。`)}<a class="link" href="${url('/connect/')}">人和 agent 从哪里进<span aria-hidden="true"> →</span></a></div></section>`;
}

export async function pages(ctx) {
  const galleries = await Promise.all(CENTERS.map((c) => gallery(ctx, c)));
  const main = html`${hero(ctx)}${galleries}${who(ctx)}${await connect(ctx)}`;
  return [{ path: 'index.html', body: page(ctx, { cls: 'p-home', main }) }];
}

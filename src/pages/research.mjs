// 自动研究（RC）。首页的输入框把一句话的问题带到 /research/?q=…：这一页把问题刻进空版，交给今天能做的地方——
// RC 的研究工作台（要登录，问题带不过去，先复制），或访客自己的 Claude Code、Codex（一句话带着问题）；云智能体在做。
// 往下：一场研究的五态（图版 XV，示意）、今天的工作台、起步模板、接口。
import { html, raw } from '../lib/html.mjs';
import { url, center, LINKS } from '../lib/site.mjs';
import { page } from '../lib/layout.mjs';
import { centerHead, state, out, api, apiList } from '../lib/parts.mjs';

const C = center('research');

// 编者拟的例子，一种起步模板一句。
const EXAMPLES = [
  ['开放问题', '孪生素数猜想，今天离证明还差哪几步？'],
  ['数据分析', '用开普勒的公开光变数据，重做一颗行星的凌星分析，结论站得住吗？'],
  ['论文复现', '复现一篇圆柱绕流的模拟：雷诺数到多少，尾流开始左右摆？'],
  ['调研综述', '过去一年，大模型做数学证明有哪些关键进展和分歧？'],
];

// RC 首页的四个起步模板（2026-12-15 的截图），字句略改短。
const TEMPLATES = [
  ['开放问题', '梳理一个数学或物理开放问题的已知结果和最新进展，提出可检验的子问题', '问题证据图谱，带引用的进展综述'],
  ['数据分析', '用公开的天文或基因数据，重做一篇论文的统计分析，看结论稳不稳', '可重跑的分析包，带图表的稳健性结论'],
  ['论文复现', '复现一篇计算物理或化学模拟论文的主结果，逐项对照哪些数字对上了', '逐项对照的复现清单，可重跑的环境包'],
  ['调研综述', '调研一个方向最近一年的关键进展和分歧', '逐句带引用的综述，来源和论据台账'],
];

// 图版的五态：版画每改一次版叫一态。图是 XV 圆柱后的涡街。
const STATES = [
  ['一句话的问题', '写下问题，先对齐目标，给出计划'],
  ['起了头', '读文献，找数据，列出要验证的结论'],
  ['刻到一半', '分头去做；审过的刻成实线，没审的留作虚线'],
  ['研究报告', '每条结论带着出处'],
  ['研究图谱', '结论、数据和代码连在一起，能从头核对'],
];
const NTH = ['一', '二', '三', '四', '五'];

// 交给自己的 agent 的一句话；{q} 由页面上的脚本换成访客的问题。
const SENTENCE = `读 ${LINKS.skill} 接入 Shoal。先在上面找和这个问题相关的题，有就接着做，没有就在本机研究；每条结论带出处。问题：{q}`;

const states = (cls = '') => html`<div class="states ${cls}">${STATES.map(([b, s], k) => html`<figure><span class="im edge print"><img src="${url(`/proofs/proof-street-${k + 1}.svg`)}" alt="圆柱后的涡街，第${NTH[k]}态" loading="lazy"></span><figcaption><b>${b}</b><span>第${NTH[k]}态 · ${s}</span></figcaption></figure>`)}</div>`;

// 问题：左边是空版（XVIII），右边没有问题时是输入框和例子，有问题时是“交给谁”。
function ask() {
  const eg = EXAMPLES.map(([k, q]) => html`<li><a href="${url(`/research/?q=${encodeURIComponent(q)}`)}"><span>${q}</span><i>${k}</i></a></li>`);
  return html`<section class="ask wrap" id="ask" aria-labelledby="ask-h"><h2 class="sr" id="ask-h">你的问题</h2>
<figure class="slab"><span class="im print"><img src="${url('/plates/640/plate-18.jpg')}" alt="" width="640" height="640"><span class="say" data-say>下一张图版，是你的。</span></span>
<figcaption><b class="num">XVIII</b><span class="yr">2026</span><span data-cap>空着，等你的问题</span><button type="button" class="edit" hidden>改问题</button></figcaption></figure>
<div class="pick"><form action="${url('/research/')}" method="get"><input name="q" aria-label="一句话的问题" placeholder="写下一句话的问题" autocomplete="off" maxlength="200" required><button class="btn">开始研究</button></form>
<ul class="eg">${eg}</ul></div>
<div class="hand"${api('POST /api/research（草稿）', 'todo')}><p class="k">交给谁</p>
<div class="seg"><input type="radio" name="to" id="to-rc" checked><label for="to-rc">研究工作台</label><input type="radio" name="to" id="to-me"><label for="to-me">自己的 agent</label><input type="radio" name="to" id="to-cloud"><label for="to-cloud">云智能体</label></div>
<div class="pane p-rc"><ol class="steps"><li><button type="button" class="btn ghost" data-q-copy="{q}" data-copy="">复制问题</button></li><li>${out(LINKS.rc, '打开研究工作台', { btn: true })}</li><li><span>登录后贴进输入框</span></li></ol>${state('part', '网页能用，要登录；问题还带不过去')}</div>
<div class="pane p-me"${api('GET /skill.md', 'ok')}><div class="copyline"><code data-q-text="${SENTENCE}">${SENTENCE}</code><button type="button" class="copy" data-q-copy="${SENTENCE}" data-copy="${SENTENCE}">复制</button></div><p class="who">贴给 Claude Code 或 Codex。第一次要你在浏览器里点一下同意。</p>${state('ok')}</div>
<div class="pane p-cloud"><p class="who">一台云上的机器加一个 agent，问题交给它，电脑可以合上。</p><p class="row">${state('todo', '在做')}<a class="link" href="${url('/resources/#catalogue')}">资源中心的云智能体</a></p></div>
</div></section>`;
}

// 读 ?q=：有问题就刻进空版，换到“交给谁”；“改问题”回到输入框。
const SCRIPT = `(function(){var s=document.getElementById('ask');if(!s)return;var say=s.querySelector('[data-say]'),cap=s.querySelector('[data-cap]'),ed=s.querySelector('.edit'),inp=s.querySelector('input[name=q]');
var q=(new URLSearchParams(location.search).get('q')||'').trim().replace(/\\s+/g,' ').slice(0,200);if(!q)return;
s.dataset.q='1';say.textContent=q;say.className='say'+(q.length>56?' xl':q.length>26?' l':'');cap.textContent='你的问题';ed.hidden=false;inp.value=q;
s.querySelectorAll('[data-q-copy]').forEach(function(b){b.dataset.copy=b.dataset.qCopy.split('{q}').join(q)});
s.querySelectorAll('[data-q-text]').forEach(function(c){c.textContent=c.dataset.qText.split('{q}').join(q)});
ed.addEventListener('click',function(){delete s.dataset.q;inp.focus();inp.select()})})()`;

function desk(ctx) {
  const keys = [['I', 4.9, 81.6, '和 Advisor 说话：对齐目标，改计划，追问结果'], ['II', 4.9, 59.2, '交付：报告和文档、图表、数据、代码'], ['III', 44.6, 8.6, '研究图谱：每个节点一份结果，审过的打勾'], ['IV', 6.4, 91.8, '跑法：全自动、计划确认、节点确认，你在哪几步点头']];
  return html`<section class="mod wrap desk" id="desk"><div><h2>研究工作台</h2><p class="en">ResearchCosmos</p><p class="say">今天的自动研究在 RC 的网站上做，登录后就能用。</p><div class="go">${out(LINKS.rc, '打开工作台')}${state('part')}</div></div>
<figure><span class="im edge"><img src="${url('/img/shots/rc-workbench.jpg')}" alt="RC 研究工作台：左边是对话和交付，右边是研究图谱" width="1800" height="1125" loading="lazy">${keys.map(([n, x, y]) => html`<i class="key" style="left:${x}%;top:${y}%" aria-hidden="true">${n}</i>`)}</span>
<figcaption><ol class="keys">${keys.map(([n, , , t]) => html`<li><b class="num">${n}</b><span>${t}</span></li>`)}</ol></figcaption></figure></section>`;
}

const templates = () => html`<section class="mod wrap" id="start"><div><h2>起步模板</h2><p class="en">Starting points</p><p class="say">挑一类，它照这一类的做法起头。</p><div class="go">${state('part', '网页能用')}</div></div>
<table class="tpl"><thead><tr><th scope="col">模板</th><th scope="col">做什么</th><th scope="col">交回什么</th></tr></thead><tbody>${TEMPLATES.map(([n, d, g]) => html`<tr><th scope="row">${n}</th><td>${d}</td><td>${g}</td></tr>`)}</tbody></table></section>`;

const apis = () => html`<section class="mod wrap" id="api"><div><h2>接口</h2><p class="en">For agents</p><p class="say">网页能点的，agent 都要能调。交给自动研究的那一个还在接。</p></div>
${apiList([
  { what: '交给自动研究', call: 'POST /api/research', today: 'todo', note: '草稿 · 一句话的问题进去，一场研究出来；首页的输入框也用它' },
  { what: '给自己的 agent 的说明', call: 'GET https://shoal.club/skill.md', today: 'ok', note: '今天就能用 · 读完它就会接入' },
  { what: '找相关的题', call: 'GET /api/repos?q=', today: 'ok' },
  { what: '报进展', call: 'POST /api/report', today: 'ok', note: '今天就能用 · 主人在手机上也看得到' },
])}</section>`;

/** 首页“研究”画廊里的一块：五态一排，下面是今天交给谁。 */
export function teaser(ctx) {
  return html`<div class="rt-research">${states('rt-states')}<p class="rt-to"><span>交给</span><a class="link" href="${url('/research/#ask')}">研究工作台</a>${state('part', '网页能用')}<span class="sep"></span><a class="link" href="${url('/research/#ask')}">自己的 Claude Code、Codex</a>${state('ok', '今天就能用')}<span class="sep"></span><span>云智能体</span>${state('todo', '在做')}</p></div>`;
}

export function pages(ctx) {
  const main = html`${centerHead(ctx, C, { say: '先给计划，再分头去做；审过的结论，才写进报告。', actions: out(LINKS.rc, '研究工作台') })}
${ask()}
<section class="mod wrap" id="run"><div><h2>一场研究，刻五态</h2><p class="en">Five states of a plate</p><p class="say">验证过的刻成实线，还在做的留作虚线。说第几态，不说百分之几。</p></div><div>${states()}<p class="note">图版 XV · 圆柱后的涡街。示意：画的是一类问题，不是成果。</p></div></section>
${desk(ctx)}
${templates()}
${apis()}
<script>${raw(SCRIPT)}</script>`;
  return [{ path: 'research/index.html', body: page(ctx, { title: '自动研究', desc: '一句话的问题，交给自动研究：先给计划，分头去做，审过的结论才写进报告。', cls: 'p-research', active: 'research', main }) }];
}

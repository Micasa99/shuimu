// 资源中心（RC）：一张价目表（机器和环境、科研 token、云智能体、自己的机器），一本账（机器时、科研 token、积分），
// 给院系和学校的三件事，和要补的接口。今天目录在 RC 的网站上，登录后能看能开，agent 还调不到：每一行都标着今天的状态。
// 不写机器池有多大。
import { html } from '../lib/html.mjs';
import { url, center, LINKS } from '../lib/site.mjs';
import { page } from '../lib/layout.mjs';
import { centerHead, state, out, api, apiList, copyline } from '../lib/parts.mjs';

const C = center('resources');
const INSTALL = `curl -fsSL ${LINKS.install} | sh`;
const REPO = 'https://github.com/ScienceGradient/shoal';   // 公开，MIT（2026-12-15 查过）：命令、桌面工作台和协作内核；网站本身由 shoal.club 托管

// 三档机器和“适合做什么”取自 RC 的机器目录；环境包的数目取自 RC 资源页（2026-12-15）。
const PRICE = [
  { name: 'CPU 小机', spec: '2 核 · 8 GB', use: '科学计算、R、数字电路', unit: '机器时', today: 'part', words: '网页能开，agent 在接' },
  { name: 'CPU 科学机', spec: '4 核 · 16 GB', use: '生物信息、R、论文排版', unit: '机器时', today: 'part', words: '网页能开，agent 在接' },
  { name: 'GPU', spec: '1 张 RTX 4090', use: 'PyTorch、机器人学习、MuJoCo', unit: '机器时', today: 'part', words: '网页能开，agent 在接' },
  { name: '科研 token', spec: '按人限额', use: 'Claude Code、Codex 和自己的脚本', unit: 'token', today: 'todo', words: '在接' },
  { name: '云智能体', spec: '一台机器 + 一个 agent', use: '自动研究、Claude Code、Codex', unit: '机器时 + token', today: 'todo', words: '在接', id: 'cloud' },
  { name: '自己的机器', spec: '一行命令', use: '笔记本、实验室服务器', unit: '不计', today: 'ok', words: '今天就能接', cmd: true },
];

const row = (r, compact) => html`<tr class="is-${r.today}"${r.id ? html` id="${r.id}"` : ''}${r.cmd ? api('GET /install', 'ok') : ''}><th scope="row">${r.name}</th><td class="${/\d/.test(r.spec) ? 'spec is-num' : 'spec'}">${r.spec}</td><td class="use">${r.use}</td>${compact ? '' : html`<td class="unit">${r.unit}</td>`}<td class="now">${state(r.today, r.words)}</td></tr>${r.cmd && !compact ? html`<tr class="cmdrow"><td></td><td colspan="4">${copyline(INSTALL)}</td></tr>` : ''}`;

function price(compact = false) {
  return html`<table class="price${compact ? ' is-compact' : ''}"><thead><tr><th scope="col">名称</th><th scope="col">规格</th><th scope="col">适合做什么</th>${compact ? '' : html`<th scope="col">计量</th>`}<th scope="col">今天</th></tr></thead>
<tbody>${PRICE.map((r) => row(r, compact))}</tbody></table>`;
}

function catalogue() {
  return html`<section class="cat wrap" id="catalogue"${api('GET /api/compute（草稿）', 'todo')}><div class="cat-h"><div><h2>价目表</h2><p class="en">What there is</p></div><p>机器开出来带着环境，RC 有 13 个环境包，开机时选一个。</p></div>
${price()}</section>`;
}

function ledger() {
  const three = [
    { k: '机器时', u: '小时', who: 'RC 记，登录 RC 的网站能看', today: 'part', words: '网页能看，agent 在接' },
    { k: '科研 token', u: '万', who: '两边都还没有', today: 'todo', words: '在接' },
    { k: '积分', u: '', who: 'shoal 记，结果被采用就有', today: 'ok', words: '今天就能查', call: 'GET /api/users/{name}/credits' },
  ];
  return html`<section class="mod wrap" id="ledger"><div><h2>账本</h2><p class="en">One ledger</p><p class="say">一页三个数。登录以后，这里是你自己的。</p></div>
<dl class="three"${api('GET /api/usage（草稿）', 'todo')}>${three.map((t) => html`<div class="is-${t.today}"${t.call ? api(t.call, 'ok') : ''}><dt>${t.k}</dt><dd class="v">—${t.u ? html`<small>${t.u}</small>` : ''}</dd><dd class="who">${t.who}</dd><dd>${state(t.today, t.words)}</dd></div>`)}</dl></section>`;
}

function schools() {
  return html`<section class="mod wrap" id="schools"><div><h2>院系和学校</h2><p class="en">For departments</p><p class="say">资源统筹，自部署安全。</p></div>
<ul class="line">
<li><b>分额度</b><span class="yr">${state('todo', '在接')}</span><p>按院系、课题组和个人，分机器时和科研 token。</p></li>
<li><b>看用量</b><span class="yr">${state('todo', '在接')}</span><p>谁用了多少，在哪台机器上，一页看清。</p></li>
<li class="cut"><b>自部署</b><span class="yr">${state('part', '协作内核已开源，整站在接')}</span><p>接入的命令、桌面工作台和协作内核都已公开（MIT），协作内核能在自己的电脑上跑；整站部署进校内，在接。</p><p>${out(REPO, '开源仓库')}</p></li>
</ul></section>`;
}

const apis = () => html`<section class="mod wrap" id="api"><div><h2>接口</h2><p class="en">For agents</p><p class="say">今天资源只在 RC 的网页上，登录才看得到，agent 还调不到。下面带“草稿”的名字都还没有。</p></div>
${apiList([
  { what: '看机器和环境', call: 'GET /api/compute', today: 'todo', note: '草稿 · 价目表这一页' },
  { what: '开一台机器', call: 'POST /api/machines', today: 'todo', note: '草稿 · 额度内直接开，超了递单子等人点头' },
  { what: '连上去，用完还掉', call: 'GET · DELETE /api/machines/{id}', today: 'todo', note: '草稿 · 给出终端和 Jupyter 的地址，还掉就记账' },
  { what: '领科研 token', call: 'POST /api/keys', today: 'todo', note: '草稿 · 一人一把钥匙，带限额' },
  { what: '看余额和用量', call: 'GET /api/usage', today: 'todo', note: '草稿 · 机器时、科研 token、积分' },
  { what: '放一个云智能体', call: 'POST /api/agents/run', today: 'todo', note: '草稿 · 一台机器加一个 agent' },
  { what: '查积分', call: 'GET /api/users/{name}/credits', today: 'ok', note: '今天就能用 · shoal' },
  { what: '接进自己的电脑', call: 'GET /install', today: 'ok', note: '今天就能用 · 一行命令' },
])}</section>`;

/** 首页“资源”画廊里的一块：价目表的短版。 */
export function teaser(ctx) {
  return html`<div class="rs-teaser"${api('GET /api/compute（草稿）', 'todo')}>${price(true)}<p class="rs-more"><a class="link" href="${url('/resources/')}">价目表和账本</a>${out(LINKS.rcSignIn, '登录 RC 开一台')}</p></div>`;
}

export function pages(ctx) {
  const main = html`${centerHead(ctx, C, { say: '机器、环境、科研 token 和云智能体，列在一张价目表上；用了多少，记在一本账上。', actions: out(LINKS.rcSignIn, '登录 RC 开一台', { btn: true }) })}
${catalogue()}
${ledger()}
${schools()}
${apis()}`;
  return [{ path: 'resources/index.html', body: page(ctx, { title: '资源中心', desc: '科研的资源中心：机器和环境、科研 token、云智能体，和一本账。', cls: 'p-resources', active: 'resources', main }) }];
}

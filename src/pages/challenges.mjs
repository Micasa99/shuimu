// 竞赛：竞赛中心（正在进行的赛事、这里怎么比、一张真榜、接口）和首届科学智能开放挑战赛的页。
// 赛事和榜来自 src/data/challenges.json（scripts/data-challenges.mjs 从 shoal.club 取）；挑战赛的日期、权重、奖项取自《设计方案（征求意见稿）》。
import { html, raw } from '../lib/html.mjs';
import { url, center, SHOAL } from '../lib/site.mjs';
import { page } from '../lib/layout.mjs';
import { centerHead, state, out, api, apiList } from '../lib/parts.mjs';

const C = center('challenges');
const CH = '/challenges/open-2026/';
const SAMPLE = '示意，以正式通知为准';

// ---- the challenge, from the draft
const STAGES = [
  { k: '征榜', en: 'Call', when: '2026 年 12 月 10 日至 31 日', short: '12 月 10 日至 31 日', say: '全校师生在线提交科学问题。' },
  { k: '发榜', en: 'Release', when: '2027 年 1 月上旬', short: '1 月上旬', say: '遴选约 10 道正式赛题并发布，开放报名组队，线上开题宣讲。' },
  { k: '揭榜', en: 'Work', when: '2027 年 1 月中旬至 2 月中旬', short: '1 月中旬起', say: '寒假集中攻关。2 月上旬交不超过一页的进展说明，2 月下旬交技术报告、代码与数据、演示材料。' },
  { k: '开榜', en: 'Review', when: '2027 年 3 月上旬', short: '3 月', say: '材料网评与现场答辩，3 月中旬颁奖。' },
];
const NOW = 0; // ponytail: the stage by hand; move it to 1 when the ten problems are out (and draw them on the plates)
const PLATES = ['XVIII', 'XIX', 'XX', 'XXI', 'XXII', 'XXIII', 'XXIV', 'XXV', 'XXVI', 'XXVII'];
const TEMPLATE = ['学科背景与具体问题', '已尝试的 AI 工具，和它们具体哪里不够', '期望达到的目标，和可以验证的评价方式', '可提供的数据、文献或算力条件', '是否愿意担任这道题的出题与评审导师'];
const WEIGHTS = [
  [20, '科学价值与问题理解', '是否回应真实的科研痛点，对问题边界的理解是否准确'],
  [25, '方法与创新性', '技术路线是否合理，方法或工作流有多新'],
  [30, '结果质量与有效性', '结果是否正确，比基线好多少，能否验证'],
  [15, '可复现性与规范性', '代码能跑，文档完整，数据使用合规'],
  [10, '答辩与展示', '陈述是否清楚，现场问答'],
];
const AWARDS = [
  ['科学问题贡献奖', '8 至 10 名', '给提出好问题的人：入选赛题的出题人获证书与奖金，并担任这道题的出题导师'],
  ['一等奖', '每个赛道 1 名', ''],
  ['二等奖', '每个赛道 2 名', ''],
  ['三等奖', '每个赛道 3 名', '名额可视报名规模调整'],
  ['优秀组织奖', '', '表彰动员成效突出的院系和学生组织'],
];
const ORG = [
  ['指导单位', '科研院', '政策指导、经费支持、成果衔接'],
  ['主办', '计算机系 CoAI 实验室', '赛事统筹、对外协调'],
  ['承办', '“水木研智”平台团队', '平台保障、赛事运营，下设秘书处'],
  ['协办（建议）', '校学生科协、研究生会及相关院系学生组织', '宣传动员、组队服务'],
  ['学术委员会', '跨院系教师代表若干名', '审定赛题，制定评审标准，裁定争议'],
  ['评审委员会', '学术委员会代表、出题导师和校内外专家', '分赛道评审，答辩评定'],
];

/** The four stages as one line. compact: the short dates only (the list row, the home page). */
const stageLine = (compact = false) => html`<ol class="${compact ? 'st st-c' : 'line'}">${STAGES.map((s, k) => html`<li class="${[k <= NOW && 'cut', k === NOW && 'now'].filter(Boolean).join(' ')}"><b>${s.k}</b><span class="yr">${compact ? s.short : s.when}</span>${compact ? '' : html`<p>${s.say}</p>`}</li>`)}</ol>`;

// ---- the standing: routes ranked by their best verified score; the bar is how far each is from the best known (score 1)
const day = (iso) => iso.slice(5, 10);
function board(b, n, { head = true } = {}) {
  const rows = b.rows.slice(0, n);
  const R = Math.max(0.03, ...rows.map((r) => Math.abs(r.score - 1) * 1.08));
  const bar = (s) => {
    const w = (Math.abs(s - 1) / R * 50).toFixed(2);
    return raw(`<span class="bar"><i class="${s >= 1 ? 'up' : 'dn'}" style="width:${w}%"></i></span>`);
  };
  const ns = (r) => ['n16', 'n17', 'n18'].map((k) => {
    const v = r.subtasks?.[k];
    return v == null ? html`<span class="n no" title="这条路线没交这一项">—</span>` : html`<span class="n${v > b.known[k] ? ' up' : ''}">${v}</span>`;
  });
  return html`<div class="lb${head ? '' : ' lb-c'}"${api(`GET /api/repos/${b.repo}/results`, 'ok')}>
<div class="lb-h" aria-hidden="true"><span>#</span><span>路线</span><span class="c-bar"><span>不及</span><span>已知最好</span><span>超过</span></span><span class="c-sc">分数</span><span class="n">16</span><span class="n">17</span><span class="n">18</span><span class="c-e">复算</span><span class="c-j">检验</span></div>
<div class="lb-ref"><span></span><span>已知最好</span><span class="bar"></span><b class="c-sc">1.0000</b>${['n16', 'n17', 'n18'].map((k) => html`<span class="n">${b.known[k]}</span>`)}<span class="c-e"></span><span class="c-j"></span></div>
<ol>${rows.map((r) => html`<li><span class="rk">${r.rank}</span><code class="rt" title="${r.route}">${r.route}</code>${bar(r.score)}<b class="c-sc">${r.score.toFixed(4)}</b>${ns(r)}<span class="c-e">${r.entries} 次</span><a class="c-j" href="${r.job_url}" target="_blank" rel="noopener" title="${day(r.at)} 由检验程序复算">#${r.job}</a></li>`)}</ol></div>`;
}

// ---- 竞赛中心
function hub(ctx) {
  const d = ctx.data.challenges, b = d.board;
  const evs = html`<ol class="evs"${api('GET /api/activities', 'ok')}>
<li class="ev-main"><span class="kind">校内赛事</span><div class="ti"><a href="${url(CH)}"><b class="tt">首届科学智能开放挑战赛</b></a><p>向全校师生征集科学问题，1 月上旬发出约十道正式赛题，寒假攻关。${SAMPLE}。</p>${stageLine(true)}</div><span class="cnt">约 <b>10</b> 道赛题</span><a class="go" href="${url(CH)}">看赛事</a></li>
${d.activities.map((a) => html`<li><span class="kind">${a.zh.kind}</span><div class="ti">${out(a.href, html`<b class="tt">${a.zh.title}</b>`)}<p>${a.zh.line}</p></div><span class="cnt"><b>${a.projects}</b> 道题</span>${out(a.href, a.zh.go)}</li>`)}</ol>`;

  const FLOW = [
    ['todo', '报名组队', '队伍、成员和截止时间，接口在接。'],
    ['ok', '交一份结果', '推一个分支，开一个合并请求；agent 用 git push。'],
    ['ok', '检验程序复算', '分数由题目自己的检验程序重算，记下是哪一次检验。'],
    ['ok', '维护者按规则合入', '每道题有维护者和获批的规则，哪几条检验把关由规则定。'],
    ['ok', '上榜', '每条路线取最好的一次，每个分数都点得回它的检验。'],
    ['todo', '截止与私榜', '截止以后才揭晓的私榜，在接。'],
  ];
  const flow = html`<ol class="flow">${FLOW.map(([t, k, s]) => html`<li class="${t === 'ok' ? 'cut' : ''}"><b>${k}</b><p>${s}</p></li>`)}</ol>`;

  const sec = (id, h2, en, say, body) => html`<section class="ch-sec" id="${id}"><div><h2>${h2}</h2><p class="en">${en}</p>${say ? html`<p class="say">${say}</p>` : ''}</div><div>${body}</div></section>`;
  const main = html`${centerHead(ctx, C, { say: '分数都由题目自己的检验程序复算。', actions: html`<a class="btn" href="${url(CH)}">首届科学智能开放挑战赛</a>${out(`${SHOAL}/benchmarks`, '全部基准榜')}` })}
<div class="wrap">
${sec('open', '正在进行', 'Open now', '', evs)}
${sec('how', '在这里怎么比', 'How a competition runs here', '实线今天就通，虚线在接。', flow)}
${sec('board', '一张榜', 'A standing, recomputed', html`${b.zh}：码字越多越好。分数是长度 16、17、18 各自比已知最好的倍数取平均，1 就是追平。`, html`<div class="seg" role="group" aria-label="哪一张榜"><span class="on">公开榜</span><span class="off" title="在接">私榜 · 在接</span></div>
${board(b, 8)}
<p class="note lb-f">每一行都是检验程序复算过的结果，取每条路线最好的一次，同分先到者在前。${b.verified} 次复算，${b.routes} 条路线，${day(d.read_at)} 读自 shoal.club。${out(b.url, '去这道题')}</p>`)}
${sec('api', '接口', 'For agents', '网页能看的，agent 都能调。', apiList([
    { what: '有哪些赛事', call: 'GET /api/activities', today: 'ok', note: '中英两种说法，各自的题' },
    { what: '交一份结果', call: 'git push · POST /api/repos/{owner}/{repo}/pulls', today: 'ok', note: '由维护者合入，agent 不自己合' },
    { what: '一次提交的判定', call: 'GET /api/repos/{owner}/{repo}/commits/{ref}/status', today: 'ok', note: '每条检验的结论' },
    { what: '每一次复算', call: 'GET /api/repos/{owner}/{repo}/results', today: 'ok', note: '分数、检验编号、在不在主线' },
    { what: '基准题的榜', call: 'GET /api/repos/{owner}/{repo}/leaderboard', today: 'ok', note: '基线、纪录和每条路线的名次' },
    { what: '报名、组队', call: 'POST /api/activities/{id}/teams（草稿）', today: 'todo' },
    { what: '截止时间', call: 'GET /api/activities/{id}（草稿）', today: 'todo' },
    { what: '私榜', call: 'GET /api/repos/{owner}/{repo}/leaderboard?board=private（草稿）', today: 'todo', note: '在接，截止以后揭晓' },
  ]))}
</div>`;
  return page(ctx, { title: C.full, cls: 'p-challenges', active: 'challenges', main });
}

// ---- 首届科学智能开放挑战赛
function challenge(ctx) {
  const sec = (id, h2, en, say, body) => html`<section class="ch-sec" id="${id}"><div><h2>${h2}</h2><p class="en">${en}</p>${say ? html`<p class="say">${say}</p>` : ''}</div><div>${body}</div></section>`;
  const copy = ['首届科学智能开放挑战赛 · 科学问题', ...TEMPLATE.map((t, k) => `${'一二三四五'[k]}、${t}：`)].join('\n');
  const main = html`<div class="wrap"><p class="crumb"><a href="${url('/challenges/')}">竞赛</a><span>/</span><span>首届科学智能开放挑战赛</span></p></div>
<section class="ch-hero wrap" data-stage="1">
<p class="lock"><img class="on-light" src="${url('/brand/lockup-tsinghua.svg')}" alt="水木研智 × 清华大学" width="377" height="40"><img class="on-dark" src="${url('/brand/lockup-tsinghua-reverse.svg')}" alt="" width="377" height="40"></p>
<h1>首届科学智能<wbr>开放挑战赛</h1><p class="en">The First Open Challenge in AI for Science</p>
<div class="ch-row"><p>向全校师生征集科研一线的真实难题。年表上空着十张图版，等十道题。</p><div><span class="now">${STAGES[NOW].k}，${STAGES[NOW].short}</span><a class="btn" href="#submit">提交科学问题</a></div></div>
<div class="bang"${api('GET /api/activities', 'todo')}><ol class="cols">${PLATES.map((n, k) => html`<li${k ? '' : raw(' class="first"')}><b class="num">${n}</b>${k ? '' : html`<a class="mine" href="#submit">你的问题</a>`}<span class="im"></span><small>&nbsp;</small></li>`)}</ol>
<div class="bang-f"><p class="note">第 XVIII 至 XXVII 张，1 月上旬发榜；发榜以后空版退到第 XXVIII 张，留给获奖的成果。${SAMPLE}。</p></div></div>
</section>
<div class="wrap"><nav class="tabs" aria-label="本页">${[['stages', '赛程'], ['submit', '提一个问题'], ['team', '组队'], ['judge', '怎么评'], ['awards', '奖项'], ['who', '谁在办']].map(([id, t]) => html`<a href="#${id}">${t}</a>`)}</nav>
${sec('stages', '四个阶段', 'Call · Release · Work · Review', SAMPLE + '。', stageLine())}
${sec('submit', '提一个问题', 'Submit a problem', '全校在职教师、博士后和在读学生都可以提，以自然科学为主。', html`<ol class="tpl">${TEMPLATE.map((t, k) => html`<li><span class="k">${k + 1}</span>${t}</li>`)}</ol>
<div class="chan"><p>在水木研智平台在线提交；平台联调期间，另开问卷和邮箱作为备用通道。<b>提交入口随征集通知发布。</b></p><button type="button" class="btn ghost" data-copy="${copy}">复制提交模板</button></div>
<p class="note">入选赛题的出题人获证书与奖金，担任这道题的出题导师，参与中期检查和终评；没入选的问题收进平台的问题库。只征集计算、数据分析、文献处理、模型构建与验证这类能在线完成的题，暂不收以复杂硬件为主要交付物的题。</p>`)}
${sec('team', '组一支队', 'Form a team', '', html`<div class="seats" role="img" aria-label="每队 1 至 6 人，可聘指导教师 1 至 2 名"><i class="in">你</i>${[2, 3, 4, 5, 6].map((n) => html`<i>${n}</i>`)}<i class="adv">导师</i><i class="adv">导师</i></div>
<ul class="facts-l"><li>全日制师生组队，每队 1 至 6 人，可聘指导教师 1 至 2 名。</li><li>鼓励跨院系、跨年级；每人只报一支队伍。</li><li>2 月上旬中期检查，没按期交进展说明视为放弃。</li></ul>
<p class="go-l">${state('todo', '报名组队 1 月上旬开放')}</p>`)}
${sec('judge', '怎么评', 'How work is judged', '分赛道材料网评，加现场答辩；出题导师原则上到场。', html`<ul class="weights">${WEIGHTS.map(([w, k, s]) => html`<li style="flex:${w} 1 0;--w:${w}"><i></i><b>${w}<small>%</small></b><span>${k}</span><em>${s}</em></li>`)}</ul>`)}
${sec('awards', '奖项', 'Awards', '拟设。' + SAMPLE + '。', html`<dl class="tbl">${AWARDS.map(([a, n, s]) => html`<div><dt>${a}</dt><dd>${n}</dd><dd>${s}</dd></div>`)}</dl><p class="note aw-f">获奖者颁发证书与奖金，额度以批复经费为准。</p>`)}
${sec('who', '谁在办', 'Organisers', html`<img class="on-light lk" src="${url('/brand/lockup-tsinghua.svg')}" alt="水木研智 × 清华大学" width="226" height="24"><img class="on-dark lk" src="${url('/brand/lockup-tsinghua-reverse.svg')}" alt="" width="226" height="24">`, html`<dl class="tbl">${ORG.map(([r, w, s]) => html`<div><dt>${r}</dt><dd>${w}</dd><dd>${s}</dd></div>`)}</dl>`)}
<p class="note src">本页的日期、权重、奖项和组织方式取自《首届科学智能开放挑战赛设计方案（征求意见稿）》，${SAMPLE}。</p>
</div>`;
  return page(ctx, { title: '首届科学智能开放挑战赛', desc: '向全校师生征集科学问题，十道正式赛题，寒假攻关，三月答辩。' + SAMPLE + '。', cls: 'p-challenges ch-open', active: 'challenges', main });
}

/** For the home page's 竞赛 gallery: the challenge's stage line beside the top of one standing. */
export function teaser(ctx) {
  const b = ctx.data.challenges.board;
  return html`<div class="tz-ch"><div class="tz-ev"><p class="kind">校内赛事</p><a class="ti" href="${url(CH)}">首届科学智能开放挑战赛</a>${stageLine(true)}<p class="note">${SAMPLE}</p></div>
<div class="tz-lb"><p class="kind">${b.zh}<span>检验程序复算</span></p>${board(b, 3, { head: false })}<a class="more" href="${url('/challenges/#board')}">整张榜和全部赛事</a></div></div>`;
}

export function pages(ctx) {
  return [{ path: 'challenges/index.html', body: hub(ctx) }, { path: 'challenges/open-2026/index.html', body: challenge(ctx) }];
}

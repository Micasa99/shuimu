// 品牌总览：图版年表这套视觉是什么、怎么用、用在了哪里。每一节的细则在品牌手册里，原件在素材库里。
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { html, raw } from '../lib/html.mjs';
import { url } from '../lib/site.mjs';
import { page } from '../lib/layout.mjs';
import { imgsize } from '../lib/imgsize.mjs';

const PUB = join(dirname(fileURLToPath(import.meta.url)), '../../public');
const L = 'kit/logo/', G = 'kit/graphics/', P = 'print/shots/', S = 'space/shots/', D = 'digital/shots/', F = 'film/', M = 'digital/assets/motion/';

/** A kit SVG, inline (one <title>, no ids). */
const svg = (p, style = '') => raw(readFileSync(join(PUB, p), 'utf8').replace(/<\?xml.*?\?>/s, '').replace('<svg ', `<svg style="${style}" `));

function pic(p, cap = '', cls = '', alt = '') {
  if (!existsSync(join(PUB, p))) throw new Error('missing picture ' + p);
  const s = imgsize(join(PUB, p)) || [];
  return html`<figure class="${cls}"><a href="${url(p)}" target="_blank"><img src="${url(p)}"${s[0] ? raw(` width="${s[0]}" height="${s[1]}"`) : ''} loading="lazy" decoding="async" alt="${alt || cap.replace(/<[^>]+>/g, '')}"></a>${cap ? html`<figcaption>${raw(cap)}</figcaption>` : ''}</figure>`;
}
const vid = (p, poster = '', cap = '', cls = '', controls = false) =>
  html`<figure class="${cls}"><video src="${url(p)}"${poster ? raw(` poster="${url(poster)}"`) : ''} ${raw(controls ? 'controls preload="metadata"' : 'autoplay muted loop playsinline preload="metadata"')}></video>${cap ? html`<figcaption>${cap}</figcaption>` : ''}</figure>`;
const row = (figs, cls = '') => html`<div class="row n${figs.length} ${cls}">${figs}</div>`;
const CH = [['idea', '主张', 'Idea'], ['proofs', '样张', 'Proofs'], ['mark', '标志', 'Mark'], ['plates', '图版', 'Plates'], ['colour', '色彩', 'Colour'],
  ['type', '字体', 'Type'], ['print', '印刷', 'Print'], ['space', '空间', 'Space'], ['digital', '数字', 'Digital'], ['film', '影片', 'Film']];
const two = (i) => String(i + 1).padStart(2, '0');
/** A chapter, as in the Shoal manual: number, name and English on the left, the claim and its text on the right, then its pictures across the column. */
const chapter = (i, title, text, content) => html`<section class="ch" id="${CH[i][0]}"><header class="ch-h"><p class="no"><span class="cd">${two(i)}</span>${CH[i][1]}<span class="caps">${CH[i][2]}</span></p><h2>${raw(title)}</h2>${text ? html`<div class="tx">${raw(text)}</div>` : ''}</header>${content}</section>`;

const PRINT = () => [
  pic(P + 'box.jpg', '图版卡，一题一张，十八张一盒。盒盖烫铜。', 'full'),
  row([pic(P + 'stationery.jpg', '信纸、信封、名片。名片背面是手上正在刻的那张图版。'), pic(P + 'certificate.jpg', '获奖证书。图版刻成，编号烫铜。')], 'w21 even'),
  pic(P + 'states.jpg', '同一道题的三张纸：聘书是空版，参赛证明刻到一半，获奖证书刻成。', 'full'),
  row([pic(P + 'handbook.jpg', '赛题手册。左页是图版，右页是问题。'), pic(P + 'badges.jpg', '工作人员、评委、参赛者，各带一张图版。')], 'even'),
  row([pic(P + 'empty-print.jpg', '发给每支队伍的空版。题目和队名自己写上去。'), pic(P + 'invitations.jpg', '邀请函。开题宣讲用门捷列夫留下的问号，颁奖典礼用 1919 年的日食。')], 'w12 even'),
  row([pic(P + 'leaflet.jpg', '五折页，从木刻到计算成像。'), pic(P + 'notebook.jpg', '记录本。每一页上方留一张空版，自己画。')], 'even'),
  row([pic(P + 'platecards.jpg', '图版卡。最后一张只有压痕。'), pic(P + 'folder.jpg', '资料封套与文件袋。'), pic(P + 'postcards.jpg', '明信片。')], 'even'),
];
const SPACE = () => [
  vid(F + 'corridor-loop.mp4', F + 'corridor-loop.jpg', '图版长廊。走到头是一张空版，留给挑战赛的获奖成果。', 'full'),
  row([pic(S + 'award.jpg', '奖牌就是那块铜版。'), pic(S + 'hanging.jpg', '印出来的那张，由获奖的人自己挂上去。')], 'even'),
  row([pic(S + 'noticeboard.jpg', '征榜、发榜、开榜，同一张月面刻了三次。'), pic(S + 'banners.jpg', '道旗，一路往前，一路刻成。')], 'even'),
  vid(S + 'screen-loop.mp4', S + 'screen.jpg', '大厅屏幕，十秒一轮：十八张图版按年代亮起来，镜头最后走进空着的那一张。', 'full'),
  row([pic(S + 'stage-kickoff.jpg', '开题宣讲，刻到一半。'), pic(S + 'stage-awards.jpg', '颁奖典礼，刻成。')], 'even'),
  row([pic(S + 'signin.jpg', '签到墙。第一排是前人的十三张，下面五十二格留给到场的人。'), pic(S + 'lightbox.jpg', '灯箱。')], 'w21 even'),
  row([pic(S + 'entrance.jpg', '门牌与立牌。'), pic(S + 'tablecards.jpg', '评审席卡。')], 'w12 even'),
  row([pic(S + 'tote-tshirt.jpg', '帆布袋与 T 恤。'), pic(S + 'mug-pins.jpg', '马克杯与徽章。'), pic(S + 'box.jpg', '奖牌盒，烫铜。')], 'even'),
];
const DIGITAL = () => [
  pic(D + 'scene-laptop.jpg', '网页的样子：十七张图版按年代绕一圈，中间空着的第 XVIII 张是输入框。早期网页示意。', 'full'),
  row([pic(D + 'scene-monitor.jpg', '一页研究结果，深色：每条结论写着和文献差多少，没算完的写“还没算”。'), pic(D + 'scene-phone-campus.jpg', '手机上。')], 'w21 even'),
  row([vid(M + 'logo-animation.mp4', M + 'logo-animation-end.jpg', '标志动画：四张图版依次刻成，中间那张一直空着。'), vid(M + 'logo-animation-night.mp4', M + 'logo-animation-night-end.jpg', '深色。')], 'even'),
  row([pic(D + 'social-xiaohongshu-1.jpg', '小红书：一张图版，一个问题。'), pic(D + 'social-xiaohongshu-2.jpg', ''), pic(D + 'social-xiaohongshu-3.jpg', '最后一张征集问题。')], 'even'),
  row([pic(D + 'scene-lecture.jpg', '组会上的幻灯片。'), pic(D + 'scene-home-screen.jpg', '手机桌面的“今日图版”。')], 'even'),
  row([pic(D + 'slide-1.jpg', '幻灯片模板，可编辑的 PPTX：封面。'), pic(D + 'slide-4.jpg', '正文。'), pic(D + 'slide-5.jpg', '数据。')], 'even'),
  vid(M + 'challenge-film-15s.mp4', M + 'challenge-film-15s.jpg', '挑战赛十五秒短片：从 1092 年的水运仪象台到黑洞，再到还在刻的四张，最后一张空着。', 'full', true),
];

function body(ctx) {
  const seq = JSON.parse(readFileSync(join(PUB, G, 'plates/sequence.json'), 'utf8'));
  const proofs = JSON.parse(readFileSync(join(PUB, G, 'proofs/index.json'), 'utf8'));
  const sz = (n, h, cap) => html`<div>${svg(L + n, `height:${h}px;width:auto;margin:0 auto`)}<p class="cap">${cap}</p></div>`;
  const field = { transit: '天文', street: '流体', sphere: '几何', lattice: '材料', tree: '生命', isobars: '气象', attractor: '混沌', waves: '物理' };
  const order = 'XIV XV XVI XVII XVIII XIX XX XXI XXII'.split(' ');
  proofs.sort((a, b) => order.indexOf(a.n) - order.indexOf(b.n));
  const st = [['引线', '题目刚发布，只有要走的线。'], ['起刀', '第一批结果经过验证。'], ['过半', '主体刻实，边上还是虚的。'], ['收边', '只差最后几条线。'], ['刻完', '成为一张有编号的图版。']];
  const sw = [['#F4F1EA', '#1F1D1A', 40, '纸', '空版'], ['#D6D0C4', '#1F1D1A', 12, '银 · 浅', '细线、版框'], ['#ABA59A', '#1F1D1A', 9, '银 · 中', '引线'], ['#5F5B54', '#F4F1EA', 10, '银', '1895 · 次要文字'],
    ['#1F1D1A', '#F4F1EA', 14, '墨', '1092 · 文字'], ['#4C3F60', '#F4F1EA', 7, '紫', '1856 · 标志、主操作'], ['#9A5B3A', '#F4F1EA', 7, '铜', '1665'], ['#B9C8CF', '#1F1D1A', 7, '淡彩', '2026']];
  const x = seq.find((p) => p.n === 'X');
  const files = [['/manual/', '品牌手册', '73 页：标志、图版、编号、色彩、字体、版式、影像、动效、应用'], ['/kit/', '素材库', '标志、色值、图版、样张、图注、编号、版框'],
    ['/print/', '印刷物料', '14 件，平面稿与实景'], ['/space/', '空间与活动', '12 件：校园、会场、长廊、周边'], ['/digital/', '数字', '网页示意、社交、幻灯片、动效、短片'], ['/docs/', '上下文', '水木研智、产品设计、品牌的来历、清单、做法、待定']];
  return html`
<div class="hero"><video src="${url(F + 'plate-hero.mp4')}" poster="${url(F + 'plate-hero.jpg')}" autoplay muted loop playsinline></video>
<div class="in say"><div><p class="who">水木研智 · 清华大学科学智能平台</p><h1>科学发现的年表，<br>在这里续写。</h1><p class="en">Discovery, continued.</p></div></div></div>
<div class="in">
<nav class="chx">${CH.map(([id, zh, en], i) => html`<a href="#${id}"><span class="cd">${two(i)}</span><b>${zh}</b><span class="caps">${en}</span></a>`)}</nav>
${chapter(0, '每一次发现，最后都成了<br>一张编号的图版。', '<p>从 1092 年的水运仪象台、胡克的跳蚤，到 1919 年的日食、2019 年的黑洞，画法随时代在变：木刻、铜版、手彩、底片、计算成像，每一张都用了当时最好的办法。这个时代的办法，是人和人工智能一起做研究。</p><p>水木研智是清华大学的科学智能平台，接着往下排：正在做的问题是刻到一半的样张，验证过的成果编号入表，最后一张留给下一次发现。</p>',
  html`<figure class="full"><img src="${url(G + 'chronology/grid-9x2.jpg')}" alt="图版 I 到 XVIII" loading="lazy"><figcaption>图版 I 至 XIII 为历史原件；X：Dyson, Eddington &amp; Davidson / ESO，XIII：EHT Collaboration，均为 CC BY 4.0。XIV 至 XVII 为示意样张。</figcaption></figure>`)}
${chapter(1, '刻实的线，是验证过的。<br>虚线，还在做。', '<p>进度不用百分比，也不用对号。一张图版刻到哪里，问题就做到哪里，外行也看得懂还差多少。</p>',
  html`<div class="pf">${proofs.map((p) => html`<figure><img src="${url(G + 'proofs/' + p.file)}" loading="lazy" alt="${p.zh}"><figcaption><span class="n">${p.n}</span>&ensp;${p.zh}<span class="fd">${field[p.name]}</span></figcaption></figure>`)}</div>
<p class="cap">XIV、XV、XVII 是年表上刻到一半的样张；XVIII 往后示意发榜以后的赛题，那时空版顺延到 XXVIII。线都是算出来的，放多大都清楚。</p>
<div class="five">${st.map(([t, d], i) => html`<figure><img src="${url(`${G}proofs/states/proof-street-${i + 1}.svg`)}" loading="lazy" alt="${t}"><figcaption><b>${t}</b>${d}</figcaption></figure>`)}</div>`)}
${chapter(2, '四张图版，围着一张空的。', '<p>从左边逆时针数，每一张都是上一张的 0.8 宽，空着的那张因此偏向右上，正是下一张该在的位置。里面永远不放东西。</p>',
  html`<div class="panel alt"><div class="mk">${svg(L + 'mark.svg')}</div><div><div class="szs">${sz('mark.svg', 96, '96')}${sz('mark.svg', 48, '48')}${sz('mark-small-24.svg', 24, '24')}${sz('mark-small.svg', 16, '16')}</div>
<p class="cap" style="max-width:26em;margin-top:40px">24 px 以下换小标志：四块版之间的缝加宽，缩到浏览器标签那么小，缺口还看得见。</p></div></div>
<div class="panel"><div class="lk"><div>${svg(L + 'lockup-horizontal.svg', 'width:440px;max-width:100%;height:auto')}</div><div>${svg(L + 'lockup-bilingual.svg', 'width:380px;max-width:100%;height:auto')}</div>
<div>${svg(L + 'lockup-tsinghua.svg', 'width:470px;max-width:100%;height:auto')}<p class="cap">只用于挑战赛物料。校名是官方题字图片，不重打，不改动。</p></div><div>${svg(L + 'lockup-vertical.svg', 'height:260px;width:auto')}</div></div></div>
<div class="panel dark"><img class="play" src="${url(L + 'lockup-horizontal-reverse.svg')}" data-play="${url(L + 'lockup-animated-reverse.svg')}" alt="水木研智" style="width:560px;max-width:100%;height:auto"></div>`)}
${chapter(3, '编号，年份，名字。<br>每张图都这样署名。', '<p>罗马数字往后接着排，同一个号不给两样东西。赛题发布后占 XVIII 至 XXVII，空版顺延到 XXVIII。</p>',
  html`<div class="one"><img src="${url(G + 'plates/plate-10.jpg')}" alt="${x.zh}" loading="lazy"><div class="c"><span class="n">X</span><span class="y">1919</span>
<p class="t">日食：光线弯了</p><p class="m">戴森、爱丁顿、戴维森。玻璃底版。<br>Dyson, Eddington &amp; Davidson / ESO，CC BY 4.0</p></div></div>`)}
${chapter(4, '颜色按年代排。<br>品牌色是紫。', '<p>紫只上标志、主按钮和一行点睛的字，和 Research Cosmos 是同一个紫。墨、纸和银占九成。铜只出现在印刷和影像里，淡彩只铺在刻实的部分。</p>',
  html`<div class="swatch">${sw.map(([h, c, w, n, r]) => html`<div style="${raw(`background:${h};color:${c};flex:${w} ${w} 0`)}"><span>${n}</span><code>${h}</code><span style="opacity:.78">${r}</span></div>`)}</div>`)}
${chapter(5, '宋体读名字，罗马数字记编号。', '',
  html`<div class="ty"><dl><dt>标题、主张</dt><dd class="d1">科研一线还没攻下的问题</dd><dt>编号、英文</dt><dd class="d2">XIV&ensp;XV&ensp;XVI&ensp;XVII&ensp;XVIII</dd>
<dt>正文</dt><dd class="d3">征榜面向全校师生：把用过 AI 工具仍没有解决的科研问题写下来，说明已经试过什么、期望做到什么、怎样算做到。</dd><dt>年份、数据</dt><dd class="d4">1092&nbsp;&nbsp; 1543&nbsp;&nbsp; 1665&nbsp;&nbsp; 1919&nbsp;&nbsp; 2026&nbsp;&nbsp; 4b2e81f</dd></dl></div>`)}
${chapter(6, '每一件印刷品，<br>都是一张图版。', '<p>名片有编号，证书也有编号。一道题从半刻到刻成，发下去的证书就印着它最后那一版。</p>', PRINT())}
${chapter(7, '走廊里挂着已经发生的，<br>最后一框空着。', '<p>挑战赛只用一张月面：征榜时是引线，发榜时刻到一半，开榜时刻成。刻成的铜版发给获奖的队伍，印出来的那张挂上走廊。</p>', SPACE())}
${chapter(8, '屏幕上，<br>年表在前，空版在后。', '<p>网页、社交、幻灯片和动效里的品牌长什么样。这里保留品牌设计阶段的网页示意。</p>', DIGITAL())}
${chapter(9, '从一刀，到一面空墙。', '<p>二十九秒，有声。铜版上的一刀、十八张图版、刻成的月亮，最后退回到那张空版。</p>', vid(F + 'plate-film.mp4', F + 'plate-film.jpg', '', 'full', true))}
<section class="ch" id="files"><header class="ch-h"><p class="no">全部文件<span class="caps">Files</span></p></header>
<div class="files">${files.map(([h, t, d]) => html`<a href="${url(h)}"><b>${t}</b><span>${d}</span></a>`)}</div>
<p class="note">实景照片由 Codex 生成不带文字的空白场景，再用代码把设计稿精确贴入；刻版影像由 Seedance 生成；样张的线和月面由代码算出。赛事阶段、时间与奖项取自征求意见稿，示意，以正式通知为准。清华大学校名为官方题字图片，未使用校徽。做法和出处见<a href="${url('/docs/making/')}">上下文</a>。</p></section>
</div>`;
}

const SCRIPT = `<script>(function(){var rm=matchMedia('(prefers-reduced-motion: reduce)').matches;
var io=new IntersectionObserver(function(es){es.forEach(function(e){var v=e.target;if(rm)return v.pause();e.isIntersecting?v.play().catch(function(){}):v.pause()})},{threshold:.15});
document.querySelectorAll('video[autoplay]').forEach(function(v){if(rm)v.removeAttribute('autoplay');io.observe(v)});
var once=new IntersectionObserver(function(es){es.forEach(function(e){if(!e.isIntersecting)return;var i=e.target;i.onload=function(){i.style.visibility=''};i.src=i.dataset.play;once.unobserve(i)})},{threshold:.8});
if(!rm)document.querySelectorAll('img[data-play]').forEach(function(i){i.style.visibility='hidden';once.observe(i)})})()</script>`;

export function pages(ctx) {
  return [{ path: 'brand/index.html', body: page(ctx, { active: 'brand', cls: 'p-overview', main: html`${body(ctx)}${raw(SCRIPT)}` }) }];
}

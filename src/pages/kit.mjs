// 素材库：kit 里的每个文件，看得见，点得开。规则原文是 kit/README.md，渲染在页尾。
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { html, raw } from '../lib/html.mjs';
import { url } from '../lib/site.mjs';
import { page } from '../lib/layout.mjs';
import { md } from '../lib/md.mjs';
import { researchLibrary } from '../lib/research.mjs';

const K = join(dirname(fileURLToPath(import.meta.url)), '../../public/kit');
const read = (p) => readFileSync(join(K, p), 'utf8');
const ls = (d, re = /./) => readdirSync(join(K, d)).filter((f) => re.test(f)).sort();

/** One file: its picture on the ground it is meant for, its name as the link. */
const tile = (p, { dark = false, cap = '', cls = '' } = {}) =>
  html`<a class="tile ${dark ? 'dark' : ''} ${cls}" href="${url('/kit/' + p)}" target="_blank"><span class="pic"><img src="${url('/kit/' + p)}" alt="${p}" loading="lazy"></span><span class="nm">${cap || p.split('/').pop()}</span></a>`;
const WIDE = /lockup-(horizontal|bilingual|tsinghua|animated)|wordmark/;
const sheet = (tiles, cols, cls = '') => html`<div class="sheet ${cls}" style="--cols:${cols}">${tiles}</div>`;
const sec = (id, title, text, body) => html`<section class="ks" id="${id}"><header><h2>${title}</h2>${text ? html`<p>${raw(text)}</p>` : ''}</header>${body}</section>`;

function main() {
  const seq = JSON.parse(read('graphics/plates/sequence.json'));
  const proofs = JSON.parse(read('graphics/proofs/index.json'));
  const order = 'XIV XV XVI XVII XVIII XIX XX XXI XXII'.split(' ');
  proofs.sort((a, b) => order.indexOf(a.n) - order.indexOf(b.n));
  const logos = ls('logo', /\.svg$/);
  const dark = (f) => /reverse/.test(f);
  const base = logos.filter((f) => !/-(black|copper|reverse)\.svg$/.test(f) && !/animated|favicon|app-icon|tsinghua/.test(f));
  const variants = logos.filter((f) => /-(black|copper|reverse)\.svg$/.test(f) && !/animated|tsinghua|app-icon/.test(f));
  const tokens = [...read('tokens.css').matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6});\s*\/\*\s*(.*?)\s*\*\//g)].map(([, n, h, c]) => ({ n, h, c }));
  const ver = read('VERSION.txt').split(' · ').slice(0, 2).join(' · ');
  const [rules] = md(read('README.md').replace(/^# .*\n/, ''), (u) => u);
  const [fonts] = md(read('fonts.md').replace(/^# .*\n/, ''), (u) => u);
  const nav = [['logo', '标志'], ['plates', '图版'], ['research', '科研配图'], ['proofs', '半刻样张'], ['parts', '版框 · 编号 · 图注 · 空版'], ['chronology', '年表'], ['colour', '颜色'], ['type', '字体'], ['rules', '规矩全文']];
  return html`
<div class="wrap kit">
<header class="kh"><p class="lb">素材库 · ${ver}</p><h1>标志、图版、样张、图注、色值。<br>用文件，不要重画。</h1>
<p class="tx">每张图都在这里，点开就是文件本身。整套下载：<a href="https://github.com/Micasa99/shuimu/tree/main/public/kit">仓库里的 public/kit</a>。规矩见页尾，或 <a href="${url('/kit/README.md')}">README.md</a>、<a href="${url('/kit/tokens.css')}">tokens.css</a>、<a href="${url('/kit/fonts.md')}">fonts.md</a>。</p>
<nav class="kn">${nav.map(([id, t]) => html`<a href="#${id}">${t}</a>`)}</nav></header>

${sec('logo', '标志', '默认横版；要英文用双语版；居中的封面、证书用竖排的 stacked；书脊、道旗用竖版。浅底用紫色（#4C3F60），深底用 <code>-reverse</code>，单色印刷用 <code>-black</code>，烫铜、专色用 <code>-copper</code>。24 px 和更小换小标志。', html`
${sheet(base.map((f) => tile('logo/' + f, { cls: WIDE.test(f) ? 'wide' : '' })), 4)}
${sheet(variants.map((f) => tile('logo/' + f, { dark: dark(f), cls: WIDE.test(f) ? 'wide' : '' })), 6, 'small')}
${sheet([tile('logo/app-icon.svg'), tile('logo/app-icon-reverse.svg', { dark: true }), tile('logo/favicon.svg'), tile('logo/mark-animated.svg', { cap: 'mark-animated.svg · 动画' }), tile('logo/lockup-animated.svg', { cls: 'wide', cap: 'lockup-animated.svg · 动画' }), tile('logo/lockup-animated-reverse.svg', { dark: true, cls: 'wide' })], 6, 'small')}
${sheet([tile('logo/lockup-tsinghua.svg', { cls: 'wide', cap: 'lockup-tsinghua.svg · 只用于挑战赛物料' }), tile('logo/lockup-tsinghua-reverse.svg', { dark: true, cls: 'wide' })], 2)}`)}

${sec('plates', '图版 I–XVIII', '顺序就是年代：可以取连续的一段，不能打乱，不能抽掉中间一张却保留编号。I–XIII 是历史原件，XIV–XVII 是示意的半刻样张，XVIII 是空版。仓库里是 1600 px（<code>900/</code> 给网页）；名字、年份、画法、出处、许可都在 <a href="' + url('/kit/graphics/plates/sequence.json') + '">sequence.json</a>，图注从这里取。', html`
<div class="plates">${seq.map((p) => html`<a href="${url('/kit/graphics/plates/' + p.file)}" target="_blank"><img src="${url('/kit/graphics/plates/900/' + p.file)}" alt="${p.zh}" loading="lazy"><span class="cp"><span class="n">${p.n}</span><span class="y">${p.year}</span><br>${p.short}<small>${p.credit ? `${p.credit} · ${p.licence}` : p.manner_zh}</small></span></a>`)}</div>`)}

${sec('research', '科研配图', '「问题与协作」按题目内容自动选图。输入题名试配，或按学科和色彩选取。每幅均为 1720 × 800 的 WebP 插图，由 AI 生成，仅供主题示意，不计入图版年表。另见 <a href="' + url('/kit/graphics/plates-52/') + '">52 张续图版</a> 和 <a href="' + url('/docs/collections/#院系海报选样') + '">院系海报选样</a>。', researchLibrary())}

${sec('proofs', '半刻样张', '刻好的线是验证过的，细虚线是还在做的，淡彩只铺在刻好的部分。八张都是算出来的矢量图，画的是一类问题，不是成果，当赛题用时写“示意”。<code>-night</code> 是深底，<code>states/</code> 是五态。', html`
${sheet(proofs.map((p) => tile('graphics/proofs/' + p.file, { cap: `${p.n} ${p.zh} · ${p.file}` })), 4)}
${sheet(proofs.slice(0, 4).map((p) => tile('graphics/proofs/' + p.file.replace('.svg', '-night.svg'), { dark: true })), 4)}
${sheet([1, 2, 3, 4, 5].map((i) => tile(`graphics/proofs/states/proof-street-${i}.svg`, { cap: `第${'一二三四五'[i - 1]}态 · proof-street-${i}.svg` })), 5)}`)}

${sec('parts', '版框 · 编号 · 图注 · 空版', '图注固定写法：编号、年份同一行，下一行是名字。编号用罗马数字大写（<code>currentColor</code>，按高度缩放）。空版永远拿下一个号码。', html`
${sheet(ls('graphics/frames').map((f) => tile('graphics/frames/' + f, { dark: /night/.test(f) })), 4)}
${sheet(ls('graphics/empty-plate', /\.(svg|png)$/).map((f) => tile('graphics/empty-plate/' + f, { dark: /night/.test(f) })), 4, 'small')}
${sheet(ls('graphics/captions', /^caption-\d+\.svg$/).map((f) => tile('graphics/captions/' + f)), 6, 'small caps')}
${sheet(ls('graphics/numerals', /\.svg$/).map((f) => tile('graphics/numerals/' + f)), 10, 'small nums')}`)}

${sec('chronology', '年表', '排好的成品，纸色底，图注已排：横条给长墙、腰封、屏幕；6×3 给海报、幻灯；9×2 给横幅；3×6 给竖版、道旗、手机；最后六张从黑洞到空版。', html`
${sheet(ls('graphics/chronology', /\.jpg$/).map((f) => tile('graphics/chronology/' + f, { dark: /night/.test(f) })), 3, 'photo')}`)}

${sec('colour', '颜色', '品牌色是紫 #4C3F60，和 Research Cosmos 同一个紫，只上标志、主按钮和一行点睛的字。墨、纸、银做九成；铜只在印刷和影像里，界面里不用；淡彩只在图版里；状态色只给产品界面。对比度是对纸色量的。', html`
<table class="tok">${tokens.map((t) => html`<tr><td><span class="chip" style="${raw('background:' + t.h)}"></span></td><td><code>--${t.n}</code></td><td><code>${t.h}</code></td><td>${t.c}</td></tr>`)}</table>`)}

${sec('type', '字体', '', html`<div class="md">${raw(fonts)}</div>`)}
${sec('rules', '规矩全文', '<a href="' + url('/kit/README.md') + '">kit/README.md</a>，一页。手册里有每一条的图解。', html`<div class="md">${raw(rules)}</div>`)}
</div>`;
}

export function pages(ctx) {
  return [{ path: 'kit/index.html', body: page(ctx, { title: '素材库', active: 'kit', cls: 'p-kit', main: main() }) }];
}

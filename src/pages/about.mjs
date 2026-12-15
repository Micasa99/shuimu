// 关于：水木研智是什么，图版年表的故事，十八张图版的出处（首页的轮子链到这里的 #plate-<i>），字体和许可。不写联系方式。
import { html, raw } from '../lib/html.mjs';
import { url, NAME, EN, DESC, CENTERS, LINKS, SHOAL } from '../lib/site.mjs';
import { page } from '../lib/layout.mjs';
import { plate, out } from '../lib/parts.mjs';

const LICENCE = {
  'Public domain': ['公有领域', 'https://creativecommons.org/publicdomain/mark/1.0/deed.zh-hans'],
  'CC BY 4.0': ['CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/deed.zh-hans'],
};
const FONTS = [
  ['Noto Serif SC', '标题和长文', 'Google', 'https://github.com/notofonts/noto-cjk'],
  ['Cormorant Garamond', '图版号和拉丁字母', 'the Cormorant Project Authors', 'https://github.com/CatharsisFonts/Cormorant'],
  ['Google Sans Code', '年份、数字和代码', 'the Google Sans Code Project Authors', 'https://github.com/googlefonts/googlesans-code'],
];

function row(p) {
  const lic = LICENCE[p.licence];
  const meta = p.kind === 'empty' ? html`<span>还没有出处</span>`
    : p.kind === 'proof' ? html`<span>示意：画的是一类问题，不是成果</span><span>${p.credit}</span>`
    : html`<span>${p.credit}</span><span>${lic ? out(lic[1], lic[0]) : p.licence}　${out(p.url, '原图')}</span>`;
  return html`<li id="plate-${p.i}" class="is-${p.kind}"><a class="im" href="${url(`/plates/1200/${p.file}`)}" aria-label="看大图：图版 ${p.n}"><img src="${url(`/plates/640/${p.file}`)}" alt="${p.short}" loading="lazy" decoding="async"></a>
<p class="id"><b class="num">${p.n}</b><span class="yr">${p.year || '　'}</span></p>
<div class="t"><h3>${p.zh}</h3><p class="en">${p.en}</p>${p.q ? html`<p class="qa"><span>问</span>${p.q}${p.a ? html`<span>答</span>${p.a}` : ''}</p>` : ''}</div>
<p class="ma">${p.manner_zh}</p><p class="cr">${meta}</p></li>`;
}

export function pages(ctx) {
  const main = html`<header class="ab-top wrap"><div><p class="kick"><b>关于</b><span>About</span></p><h1>${NAME}</h1><p class="en">${EN}</p><p class="lede">${DESC}</p>
<ol class="five">${CENTERS.map((c) => html`<li><a href="${url(c.path)}"><span class="t">${c.slogan}</span><span class="c">${c.full}</span></a></li>`)}</ol>
<p class="eng">今天，问题、竞赛和协作在 ${out(SHOAL, 'shoal.club')} 上；自动研究和资源在 ${out(LINKS.rc, 'ai-cosmos.cn')}。</p></div>
${plate(ctx, 18, { cap: false, cls: 'mine' })}</header>

<section class="ab-story wrap"><h2>图版年表</h2><ol class="three"><li>每一次发现，最后都成了一张编号的图版。</li><li>正在做的问题，是刻到一半的样张。</li><li>最后一张总是空着：下一张，是你的。</li></ol></section>

<section class="ab-list wrap" id="plates"><div class="ab-h"><h2>十八张图版</h2><p class="en">The plates, in the order of their dates</p><p class="say">每张图版旁的问题和答语是编者拟的，不是原作者的话。</p></div>
<ol class="cat">${ctx.plates.map(row)}</ol>
<p class="note">图版 I–XIII 为历史原件；X：F. W. Dyson, A. S. Eddington &amp; C. Davidson / ESO，XIII：EHT Collaboration，均为 CC BY 4.0，其余为公有领域；XIV–XVII 为示意样张；XVIII 是空版，永远拿下一个号码。</p></section>

<section class="ab-fonts wrap" id="fonts"><div class="ab-h"><h2>字体</h2><p class="en">Type</p></div>
<ul class="fonts">${FONTS.map(([name, use, by, src]) => html`<li><b>${name}</b><span>${use}</span><span>© ${by}</span>${out(src, '源文件')}</li>`)}
<li><b>正文</b><span>读者自己电脑里的黑体：苹方、微软雅黑或 Noto Sans SC</span><span>不下载</span><span></span></li></ul>
<p class="note">三款字体都按 ${out('https://openfontlicense.org/', 'SIL Open Font License 1.1')} 使用，网页里只带用到的字。</p></section>`;
  return [{ path: 'about/index.html', body: page(ctx, { title: '关于', desc: `${NAME}：${DESC}。十八张图版的出处，和本站用的字体。`, cls: 'p-about', main }) }];
}

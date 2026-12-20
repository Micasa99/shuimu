// Independent illustrations, separate from the chronological plate sequence.
import { html } from './html.mjs';
import { url } from './site.mjs';
import { disciplines, illustrations } from '../../public/kit/graphics/research/catalog.js';

const base = '/kit/graphics/research/';
const label = Object.fromEntries(disciplines.map(d => [d.id, d.label]));

function thumbnail(image) {
  const src = url(base + image.id + '.webp');
  return html`<article data-art="${image.id}">
    <a class="research-picture" href="${src}" target="_blank" rel="noopener" aria-label="打开${image.title}原图">
      <img src="${src}" width="1720" height="800" alt="${image.title}" loading="lazy" decoding="async">
    </a>
    <div class="research-caption">
      <span class="research-meta">${label[image.discipline]}　·　${image.tone === 'color' ? '设色' : '淡彩'}</span>
      <h3>${image.title}</h3>
      <a href="${src}" download="${image.id}.webp" aria-label="下载${image.title} WebP">下载 ↓</a>
    </div>
  </article>`;
}

export function researchLibrary() {
  // Opening shelf shows one example per discipline. The other sections of the kit remain nearby.
  const featured = ['51-stellar-transit', '58-wild-grass', '32-vortex-street', '75-gaussian-surface',
    '83-grain-boundary', '87-microchip', '54-cyclone', '59-pollinator',
    '61-protein-folding', '33-prism', '93-wind-turbine', '98-dougong'];
  const order = new Map(featured.map((id, i) => [id, i]));
  const all = [...illustrations].sort((a,b) => (order.get(a.id) ?? illustrations.length) - (order.get(b.id) ?? illustrations.length));
  return html`<div class="research" data-count="${illustrations.length}">
    <div class="research-controls" hidden>
      <label class="research-query"><span>试配题目</span><input type="search" placeholder="输入题名或关键词，如「恒星为何变暗」" maxlength="256" autocomplete="off" spellcheck="false"></label>
      <label><span>学科</span><select name="discipline"><option value="">全部学科</option>
        ${disciplines.map(d => html`<option value="${d.id}">${d.label}（${illustrations.filter(img => img.discipline === d.id).length}）</option>`)}
      </select></label>
      <label><span>色彩</span><select name="tone"><option value="">全部色彩</option><option value="light">淡彩</option><option value="color">设色</option></select></label>
      <button type="button" class="research-clear">重置</button>
    </div>
    <div class="research-status" role="status"></div>
    <div class="research-grid">${all.map(thumbnail)}</div>
    <button type="button" class="research-more" hidden></button>
    <script type="module" src="${url(base + 'browse.js')}"></script>
  </div>`;
}

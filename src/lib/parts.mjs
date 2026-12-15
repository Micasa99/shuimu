// Small parts every page uses. Each returns markup made with html`…`, so it can be dropped into another template.
import { html, raw } from './html.mjs';
import { url } from './site.mjs';

/** A plate from the chronology (1–18). size 640 for anything up to ~600 px wide on screen, 1200 above.
 *  cap: false hides the caption; 'q' shows the plate's question instead of its name. */
export function plate(ctx, i, { size = 640, cap = true, cls = '', alt } = {}) {
  const p = ctx.plate(i);
  const photo = p.kind === 'photo';
  const line = cap === 'q' ? p.q : p.short;
  return html`<figure class="${['plate', photo && 'is-photo', p.kind === 'empty' && 'is-empty', cls].filter(Boolean).join(' ')}"><span class="plate-im"><img src="${url(`/plates/${size}/${p.file}`)}" alt="${alt ?? p.short}" loading="lazy" decoding="async"></span>${cap ? html`<figcaption><b>${p.n}</b><i>${p.year}</i><span>${line}</span></figcaption>` : ''}</figure>`;
}

/** Engraver's lines for what is done and what is still being worked: one short line per thing, never a percentage. */
export const cuts = (done, open = 0, label = '') =>
  html`<span class="cuts" role="img" aria-label="${label || `${done} 项已通，${open} 项在接`}">${raw('<i></i>'.repeat(done) + '<i class="g"></i>'.repeat(open))}</span>`;

/** today: 'ok' | 'part' | 'todo' → the words a visitor reads beside a thing. Line style carries the state, words repeat it. */
export const TODAY = { ok: '今天就能用', part: '网页能用，agent 接口在接', todo: '在接' };
export const state = (today, words = TODAY[today]) => html`<span class="state is-${today}">${words}</span>`;

/** A link that leaves this site for one of the engines: says where it goes. */
export const out = (href, label, { btn = false, ghost = false } = {}) =>
  html`<a class="${btn ? (ghost ? 'btn ghost' : 'btn') : 'link'}" href="${href}" target="_blank" rel="noopener">${label}<span class="out" aria-hidden="true">↗</span><span class="sr">（在新窗口打开 ${new URL(href).host}）</span></a>`;

/** The interface behind a block, shown when the visitor turns on 接口 in the bar. state as above. */
export const api = (call, today = 'ok') => raw(` data-api="${String(call).replace(/"/g, '&quot;')}" data-api-state="${today}"`);

/** Section head: a serif title, the Latin line under it, and at most one sentence. */
export const head = ({ title, en, say, cls = '' }) =>
  html`<div class="sec-h ${cls}"><h2>${raw(title)}</h2>${en ? html`<p class="en">${en}</p>` : ''}${say ? html`<p class="say">${say}</p>` : ''}</div>`;

/** Copy-to-clipboard line (the text is shown, the button copies it). */
export const copyline = (text, label = '复制') =>
  html`<div class="copyline"><code>${text}</code><button type="button" class="copy" data-copy="${text}">${label}</button></div>`;

/** The head every centre page opens with: its plate, the slogan, one sentence, the ways in, and today's state.
 *  actions: markup (e.g. out(...) links). */
export function centerHead(ctx, c, { say, actions = '' } = {}) {
  return html`<header class="c-head wrap">${plate(ctx, c.plate, { cap: 'q' })}<div><p class="kick"><b>${c.full}</b><span>${c.like}</span></p><h1>${c.slogan}</h1>${say ? html`<p class="lede">${say}</p>` : ''}<div class="go">${actions}${state(c.today)}</div></div></header>`;
}

/** A centre's interfaces. rows: [{ what, call, today: 'ok'|'part'|'todo', note }] */
export const apiList = (rows) =>
  html`<ul class="apil">${rows.map((r) => html`<li class="${r.today === 'ok' ? '' : 'todo'}"${api(r.call, r.today)}><b>${r.what}</b><code>${r.call}</code><span>${r.note || TODAY[r.today]}</span></li>`)}</ul>`;

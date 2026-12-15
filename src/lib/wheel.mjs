// The mark at page scale: plates I–XVII laid round the empty plate, in date order, anticlockwise from the left,
// each band narrower than the one before (the arms of the mark). The empty plate holds whatever the caller puts in it.
import { html, raw } from './html.mjs';
import { url } from './site.mjs';

export const W = 1376, H = 792, GUT = 52, GAP = 10;
const ORDER = [2, 5, 3, 7];                    // plates on the left, bottom, right, top

function solve(A, b) {                         // Gaussian elimination, 4×4
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** [{band, x, y, s}] for plates I–XVII and the hole {x, y, w, h}, in the 1376 × 792 frame. */
export function rects() {
  const [nl, nb, nr, nt] = ORDER;
  const [L, B, R, T] = solve(
    [[nl, 0, 0, 1], [1, nb, 0, 0], [0, 1, nr, 0], [0, 0, 1, nt]],
    [H - (nl - 1) * GAP - GUT, W - GUT - (nb - 1) * GAP, H - (nr - 1) * GAP - GUT, W - (nt - 1) * GAP - GUT],
  );
  const out = [];
  for (let k = 0; k < nl; k++) out.push({ band: 'l', x: 0, y: T + GUT + k * (L + GAP), s: L });
  for (let k = 0; k < nb; k++) out.push({ band: 'b', x: L + GUT + k * (B + GAP), y: H - B, s: B });
  for (let k = 0; k < nr; k++) out.push({ band: 'r', x: W - R, y: H - B - GUT - R - k * (R + GAP), s: R });
  for (let k = 0; k < nt; k++) out.push({ band: 't', x: W - R - GUT - T - k * (T + GAP), y: 0, s: T });
  return { plates: out, hole: { x: L + GUT, y: T + GUT, w: W - R - GUT - L - GUT, h: H - B - GUT - T - GUT } };
}

const pct = (x, y, w, h) => `left:${(x / W * 100).toFixed(3)}%;top:${(y / H * 100).toFixed(3)}%;width:${(w / W * 100).toFixed(3)}%` + (h ? `;height:${(h / H * 100).toFixed(3)}%` : '');

/** The hero. inner: markup for the empty plate. Each plate links to its place in the chronology (#plate-<i>). */
export function wheel(ctx, inner, { label = '图版年表' } = {}) {
  const { plates, hole } = rects();
  const pls = plates.map((r, k) => {
    const p = ctx.plates[k];
    const delay = Math.round(80 * (1 - 0.93 ** (p.i - 1)) / 0.07);
    return html`<a class="pl in-${r.band}${p.kind === 'photo' ? ' is-photo' : ''}" href="${url(`/about/#plate-${p.i}`)}" style="${raw(pct(r.x, r.y, r.s, 0))};--w:${delay}ms" aria-label="图版 ${p.n}，${p.year}，${p.q}"><span class="im print"><img src="${url(`/plates/640/${p.file}`)}" alt="${p.short}" decoding="async"></span><span class="cap"><b class="num">${p.n}</b><span class="yr">${p.year}</span></span></a>`;
  });
  return html`<section class="wheel" aria-label="${label}">${pls}<div class="hole press" style="${raw(pct(hole.x, hole.y, hole.w, hole.h))}">${inner}</div></section>`;
}

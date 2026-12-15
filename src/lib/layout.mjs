// The page shell of the brand site: head, the bar, the foot.
import { html, raw } from './html.mjs';
import { url, NAME, BRAND, DESC, REPO, NAV } from './site.mjs';

// Display fonts are cut to the characters the site uses (scripts/fonts.py → public/fonts/). Body text uses the reader's own Chinese sans.
const FACES = [['Noto Serif SC', 300, 'serif-300'], ['Noto Serif SC', 400, 'serif-400'], ['Cormorant Garamond', 600, 'latin-600'], ['Google Sans Code', 400, 'code-400']];
const faces = () => FACES.map(([f, w, file]) => `@font-face{font-family:"${f}";font-weight:${w};font-display:swap;src:url("${url(`/fonts/${file}.woff2`)}")}`).join('');

export const bar = (active) => html`<div class="sb"><a class="sb-h" href="${url('/')}">${NAME} · ${BRAND}</a><nav>${NAV.map((n) => html`<a href="${url(n.path)}"${active === n.id ? raw(' aria-current="page"') : ''}>${n.name}</a>`)}</nav></div>`;

const foot = () => html`<footer class="ft"><div class="wrap"><span>${NAME} · ${DESC}</span><span>图版 I 至 XIII 为历史原件，X 与 XIII 为 CC BY 4.0，其余为公有领域；XIV 至 XVII 为示意样张。<a href="${url('/docs/provenance/')}">出处与许可</a> · <a href="${REPO}">仓库</a></span></div></footer>`;

/** A whole page. cls: the page's body class; its CSS is scoped under it. */
export function page(ctx, { title, desc = `${NAME}的品牌：${BRAND}。${DESC}。`, active = '', cls = '', main, footer = true, head = '' }) {
  const t = title ? `${title} · ${NAME} · ${BRAND}` : `${NAME} · ${BRAND}`;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${html`${t}`}</title><meta name="description" content="${html`${desc}`}">
<meta property="og:title" content="${html`${t}`}"><meta property="og:description" content="${html`${desc}`}"><meta property="og:image" content="${url('/og.jpg')}">
<link rel="icon" href="${url('/kit/logo/favicon.svg')}" type="image/svg+xml"><link rel="stylesheet" href="${url('/site.css')}">
<style>${faces()}</style>${head}</head>
<body class="${cls}">${bar(active)}<main id="main">${main}</main>${footer ? foot() : ''}</body></html>`;
}

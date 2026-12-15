// Enough Markdown for the documents in docs/: headings, paragraphs, lists, quotes, tables, code, links, pictures, bold.
// Text is escaped; links and pictures keep their addresses. Not a general Markdown parser.
import { esc } from './html.mjs';

const inline = (s, link) => esc(s)
  .replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`)
  .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, a, u) => `<img src="${link(u)}" alt="${a}" loading="lazy">`)
  .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => `<a href="${link(u)}">${t}</a>`)
  .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');

/** md → [html, headings]. link(u) rewrites addresses (relative paths of the repository → paths of the site). */
export function md(src, link = (u) => u) {
  const L = src.replace(/\r/g, '').split('\n'), out = [], heads = [];
  let i = 0;
  const slug = (t) => t.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase();
  while (i < L.length) {
    const l = L[i];
    if (/^```/.test(l)) { const c = []; i++; while (i < L.length && !/^```/.test(L[i])) c.push(L[i++]); i++; out.push(`<pre><code>${esc(c.join('\n'))}</code></pre>`); continue; }
    const h = l.match(/^(#{1,3})\s+(.*)$/);
    if (h) { const id = slug(h[2]); if (h[1].length === 2) heads.push([id, h[2]]); out.push(`<h${h[1].length} id="${id}">${inline(h[2], link)}</h${h[1].length}>`); i++; continue; }
    if (/^---\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (/^>\s?/.test(l)) { const q = []; while (i < L.length && /^>\s?/.test(L[i])) q.push(L[i++].replace(/^>\s?/, '')); out.push(`<blockquote><p>${inline(q.join(' '), link)}</p></blockquote>`); continue; }
    if (/^\|/.test(l)) {
      const rows = []; while (i < L.length && /^\|/.test(L[i])) rows.push(L[i++]);
      const cells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const body = rows.filter((r, k) => !(k === 1 && /^\|?[\s:|-]+\|?$/.test(r)));
      out.push('<table>' + body.map((r, k) => '<tr>' + cells(r).map((c) => (k === 0 ? `<th>${inline(c, link)}</th>` : `<td>${inline(c, link)}</td>`)).join('') + '</tr>').join('') + '</table>');
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      const ordered = /^\s*\d+\./.test(l), items = [];
      while (i < L.length && /^\s*([-*]|\d+\.)\s+/.test(L[i])) {
        let it = L[i++].replace(/^\s*([-*]|\d+\.)\s+/, '');
        while (i < L.length && /^\s{2,}\S/.test(L[i]) && !/^\s*([-*]|\d+\.)\s+/.test(L[i])) it += ' ' + L[i++].trim();
        items.push(`<li>${inline(it, link)}</li>`);
      }
      out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`); continue;
    }
    if (!l.trim()) { i++; continue; }
    const p = []; while (i < L.length && L[i].trim() && !/^(#{1,3}\s|```|>|\||\s*([-*]|\d+\.)\s+|---\s*$)/.test(L[i])) p.push(L[i++].trim());
    out.push(`<p>${inline(p.join(''), link)}</p>`);
  }
  return [out.join('\n'), heads];
}

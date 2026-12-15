// 上下文：docs/*.md 渲染成页面。docs/README.md 是目录页 /docs/，其余每篇一页 /docs/<名>/。
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { html, raw } from '../lib/html.mjs';
import { url } from '../lib/site.mjs';
import { page } from '../lib/layout.mjs';
import { md } from '../lib/md.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../docs');
const name = (f) => (f === 'README.md' ? '' : f.replace(/\.md$/, ''));
const href = (f) => url(name(f) ? `/docs/${name(f)}/` : '/docs/');
// Addresses as written in the repository → addresses on the site: a sibling .md is its page, ../public/x is /x.
const link = (u) => (/^[\w-]+\.md(#.*)?$/.test(u) ? href(u.replace(/#.*/, '')) + (u.match(/#.*/) || [''])[0] : u.startsWith('../public/') ? url(u.slice(9)) : u);

export function pages(ctx) {
  // README first, then the order its table gives; anything else after.
  const files = readdirSync(DIR).filter((f) => f.endsWith('.md'));
  const readme = readFileSync(join(DIR, 'README.md'), 'utf8');
  const listed = [...readme.matchAll(/\]\(([\w-]+\.md)\)/g)].map((m) => m[1]).filter((f, i, a) => files.includes(f) && a.indexOf(f) === i);
  const order = ['README.md', ...listed, ...files.filter((f) => f !== 'README.md' && !listed.includes(f)).sort()];
  const docs = order.map((f) => { const s = readFileSync(join(DIR, f), 'utf8'); return { f, title: (s.match(/^# (.*)$/m) || [, f])[1], src: s }; });
  return docs.map((d) => {
    const [body, heads] = md(d.src, link);
    const toc = html`<nav class="toc"><b><a href="${href('README.md')}"${d.f === 'README.md' ? raw(' aria-current="page"') : ''}>上下文</a></b>${docs.slice(1).map((o) => html`<a href="${href(o.f)}"${o.f === d.f ? raw(' aria-current="page"') : ''}>${o.title}</a>`)}${heads.length > 2 ? html`<b class="in">本篇</b>${heads.map(([id, t]) => html`<a href="#${id}">${t}</a>`)}` : ''}</nav>`;
    return { path: name(d.f) ? `docs/${name(d.f)}/index.html` : 'docs/index.html',
      body: page(ctx, { title: d.title, active: 'docs', cls: 'p-docs', main: html`<div class="wrap doc">${toc}<article class="md">${raw(body)}</article></div>` }) };
  });
}

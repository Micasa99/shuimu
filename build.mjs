#!/usr/bin/env node
// 水木研智 · campus portal and brand site: renders src/pages/*.mjs into a static site, beside the folders in public/. No dependencies, Node 20 or later.
//   node build.mjs                   the whole site into dist/
//   node build.mjs --serve 4100      development: every page is rendered again when it is opened
//   BASE=/shuimu/ node build.mjs     when the site does not sit at the root of its domain (a GitHub Pages project page)
// A page module exports pages(ctx) → [{ path: 'problems/index.html', body }] (or a promise of it). ctx.data holds every src/data/*.json by name.
import { readdir, readFile, writeFile, mkdir, cp, rm } from 'node:fs/promises';
import { siteServer } from './scripts/serve.mjs';
import { BASE } from './src/lib/site.mjs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
async function data() {
  const dir = join(ROOT, 'src/data'), out = {};
  for (const f of (await readdir(dir).catch(() => [])).filter((f) => f.endsWith(".json")).sort()) out[f.slice(0, -5)] = JSON.parse(await readFile(join(dir, f), 'utf8'));
  return out;
}

async function css() {
  const dir = join(ROOT, 'src/styles/pages');
  const parts = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.css')).sort();
  return [await readFile(join(ROOT, 'src/styles/bar.css'), 'utf8'), await readFile(join(ROOT, 'src/styles/base.css'), 'utf8'), ...await Promise.all(parts.map(async (f) => `\n/* ==== ${f} ==== */\n` + await readFile(join(dir, f), 'utf8')))].join('');
}

/** Render every page (or only the output at `only`) into dir. Returns the paths written. */
async function render(dir, only) {
  const { context } = await import(pathToFileURL(join(ROOT, 'src/lib/site.mjs')).href);
  const ctx = context(await data(), { dev: !!only });
  const written = [];
  for (const f of (await readdir(join(ROOT, 'src/pages'))).filter((f) => f.endsWith('.mjs')).sort()) {
    const mod = await import(pathToFileURL(join(ROOT, 'src/pages', f)).href);
    for (const o of await mod.pages(ctx)) {
      if (only && o.path !== only) continue;
      const p = join(dir, o.path);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, String(o.body));
      written.push(o.path);
    }
  }
  await writeFile(join(dir, 'site.css'), await css());
  await writeFile(join(dir, 'site-bar.css'), await readFile(join(ROOT, 'src/styles/bar.css'), 'utf8'));   // the copied gallery pages load only this
  return written;
}

const preview = arg('--preview');
const port = preview || arg('--serve');
if (arg('--out')) {                                                   // one page, for the development server (a fresh process each time)
  await mkdir(join(ROOT, arg('--out')), { recursive: true });
  const w = await render(join(ROOT, arg('--out')), arg('--only'));
  process.stdout.write(w.join('\n'));
} else if (!port) {                                                   // the whole site
  const out = join(ROOT, 'dist');
  await rm(out, { recursive: true, force: true });
  await cp(join(ROOT, 'public'), out, { recursive: true });
  const w = await render(out);
  console.log(`dist/: portal, editor and ${w.length} generated brand pages${process.env.BASE ? `, base ${process.env.BASE}` : ''}`);
} else {                                                              // development
  const dev = join('.dev', port), FONTS = process.env.FONTS;
  const fontFile = { 'serif-300': 'NotoSerifSC[wght].ttf', 'serif-400': 'NotoSerifSC[wght].ttf', 'latin-600': 'CormorantGaramond[wght].ttf', 'code-400': 'GoogleSansCode-400.ttf' };
  function generate(target) {
    const m = target.match(/^fonts\/(.+)\.woff2$/);
    if (m && FONTS && Object.hasOwn(fontFile, m[1])) return join(FONTS, fontFile[m[1]]);
    const style = target === 'site.css' || target === 'site-bar.css';
    if (style || /\.(html|txt|md|json|xml)$/.test(target)) {
      const out = execFileSync(process.execPath, [join(ROOT, 'build.mjs'), '--out', dev, '--only', target], { cwd: ROOT, encoding: 'utf8' });
      if (style || out.split('\n').includes(target)) return join(ROOT, dev, target);
    }
  }
  const server = siteServer(join(ROOT, preview ? 'dist' : 'public'), BASE, preview ? undefined : generate);
  server.listen(+port, '127.0.0.1', () => console.log(`http://127.0.0.1:${server.address().port}${BASE}`));
}

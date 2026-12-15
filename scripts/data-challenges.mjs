#!/usr/bin/env node
// 竞赛: reads shoal.club's public interfaces once and writes src/data/challenges.json. Node 20+, no dependencies.
//   node scripts/data-challenges.mjs
// The activities as the site lists them, and one standing drawn from a problem's verified results.
// If shoal.club does not answer, the file already there is kept (it says when it was read).
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const S = 'https://shoal.club';
const OUT = fileURLToPath(new URL('../src/data/challenges.json', import.meta.url));
const get = async (path) => {
  const r = await fetch(S + path, { headers: { 'user-agent': 'shuimu-portal-build', accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
};

// ---- the activities: their words in Chinese and English, where they live, how many problems in each
const activities = (await get('/api/activities')).map((a) => ({
  id: a.id, href: S + a.href, newcomer: a.newcomer, zh: a.zh, en: a.en, projects: a.projects.length,
}));

// ---- one standing: deletion codes. Every row is a result the problem's check program recomputed (source: verified).
const REPO = 'shoal/deletion-codes';
const repo = await get(`/api/repos/${REPO}`);
const results = [];
for (let after = '', guard = 0; guard < 50; guard++) {
  const page = await get(`/api/repos/${REPO}/results?limit=100${after ? `&after=${after}` : ''}`);
  results.push(...page.results);
  if (!page.next || !page.results.length) break;
  after = page.next;
}
// "the best known have 220, 349 and 567 words" → { n16: 220, n17: 349, n18: 567 }
const known = Object.fromEntries((repo.description.match(/have ([\d, and]+) words/)?.[1].match(/\d+/g) || []).map((v, k) => [`n${16 + k}`, +v]));
const byRoute = new Map();
for (const r of results) {
  if (r.source !== 'verified' || r.score == null || r.branch === 'main') continue;
  const o = byRoute.get(r.branch) || { route: r.branch, entries: 0, last: '', best: null };
  o.entries++;
  if (r.at > o.last) o.last = r.at;
  if (!o.best || r.score > o.best.score) o.best = r;
  byRoute.set(r.branch, o);
}
const rows = [...byRoute.values()]
  .sort((a, b) => b.best.score - a.best.score || a.best.at.localeCompare(b.best.at))
  .map((o, k) => ({
    rank: k + 1, route: o.route, score: o.best.score, subtasks: o.best.subtasks, at: o.best.at, last: o.last, entries: o.entries,
    merged: o.best.in_default, job: o.best.verified_by?.job, job_url: o.best.verified_by?.html_url,
  }));
if (!rows.length || Object.keys(known).length !== 3) throw new Error('deletion-codes changed shape');

const data = {
  read_at: new Date().toISOString(),
  from: `${S}/api/activities · ${S}/api/repos/${REPO}/results`,
  activities,
  board: {
    repo: REPO, url: repo.html_url, zh: '纠两位删除的二进制码', en: 'Binary codes that correct two deletions', description: repo.description,
    known, results: results.length, verified: results.filter((r) => r.source === 'verified').length, routes: rows.length, rows: rows.slice(0, 10),
  },
};
await writeFile(OUT, JSON.stringify(data, null, 1) + '\n');
console.log(`src/data/challenges.json: ${activities.length} activities, ${results.length} results on ${REPO}, ${rows.length} routes; best ${rows[0].route} ${rows[0].score.toFixed(4)}`);

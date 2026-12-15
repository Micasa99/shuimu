#!/usr/bin/env node
// 问题与协作: reads shoal.club's public pages and interfaces once and writes src/data/shoal.json. Node 20+, no dependencies.
//   node scripts/data-shoal.mjs
// Anything that does not answer keeps the number read on 2026-12-15 (the merge plan), and says so in `fallback`.
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const S = 'https://shoal.club';
const OUT = fileURLToPath(new URL('../src/data/shoal.json', import.meta.url));
const fallback = [];
const get = async (path, as = 'json') => {
  const r = await fetch(S + path, { headers: { 'user-agent': 'shuimu-portal-build' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return as === 'json' ? r.json() : r.text();
};
const tryGet = async (path, dflt, as) => { try { return await get(path, as); } catch (e) { fallback.push(`${path} (${e.message})`); return dflt; } };

// ---- 问题: the field × kind-of-work table the problems page draws (its "dash"), counts and open slots per cell
const FIELDS = { mathematics: '数学', 'computer-science': '计算机科学', 'physics-astronomy': '物理与天文', 'life-health': '生命与健康', 'earth-environment': '地球与环境', 'engineering-energy': '工程与能源' };
const KINDS = { construction: '构造', algorithm: '优化', design: '设计', proof: '证明', question: '探究' };
function table(h) {
  const seg = h.slice(h.indexOf('class="dash"'), h.indexOf('</div></div>', h.indexOf('class="dash"')));
  const cols = [...seg.matchAll(/class="dash-col" href="\/problems\?domain=([\w-]+)"[\s\S]*?<small>(\d+)<\/small>/g)].map((m) => ({ key: m[1], name: FIELDS[m[1]] || m[1], n: +m[2] }));
  const rows = [];
  for (const part of seg.split(/<a class="dash-row/).slice(1)) {
    const k = part.match(/href="\/problems\?(?:type|kind)=([\w-]+)"[\s\S]*?<small>(\d+)<\/small>/);
    const cells = [...part.matchAll(/<a class="dash-cell([^"]*)" href="([^"]*)"[^>]*>(?:<b>(\d+)<\/b>[\s\S]*?<small[^>]*>(\d+) open slots?<\/small>)?/g)]
      .map((m) => (m[1].includes('empty') ? null : { n: +m[3], open: +m[4], href: m[2] }));
    rows.push({ key: k[1], name: KINDS[k[1]] || k[1], n: +k[2], cells });
  }
  const total = +(h.match(/<span>All fields<\/span><small>(\d+)<\/small>/) || [])[1];
  if (!cols.length || !rows.length || !total) throw new Error('the problems page changed its table');
  return { total, cols, rows };
}
const FIELDS_1215 = { total: 289, cols: [['mathematics', 145], ['computer-science', 59], ['physics-astronomy', 35], ['life-health', 32], ['earth-environment', 15], ['engineering-energy', 1]].map(([key, n]) => ({ key, name: FIELDS[key], n })), rows: null };
let fields;
try { fields = table(await get('/problems', 'text')); } catch (e) { fallback.push(`/problems (${e.message}): 12-15 field counts`); fields = FIELDS_1215; }

// ---- the Millennium collection: seven problems in three groups, each a repository with pieces
const GROUPS = { proved: 'Lean 里有了证明', open: '还开着', reading: '证了一种情形' };
const ZH = { poincare: '庞加莱猜想', riemann: '黎曼猜想', 'navier-stokes': '纳维–斯托克斯', 'p-vs-np': 'P 与 NP', bsd: 'BSD 猜想', 'yang-mills': '杨–米尔斯', hodge: '霍奇猜想' };
const TAG = { poincare: '三维空间可能的形状', riemann: '素数的分布', 'navier-stokes': '天气、洋流、飞机', 'p-vs-np': '加密和许多调度问题的极限', bsd: '一条曲线上有多少个有理点', 'yang-mills': '粒子物理的数学地基', hodge: '连接几何与拓扑' };
const COVERS = { 'Whole problem': '整道题', 'Statement only': '只有题面', 'Rank lower-bound certificates': '秩的下界证书', Existence: '存在性', 'CM case': 'CM 情形' };
const mil = await tryGet('/api/collections/millennium', null);
const millennium = mil && {
  as_of: mil.updated_at,
  groups: mil.groups.map((g) => ({ key: g.key, name: GROUPS[g.key] || g.name })),
  problems: mil.problems.map((p) => {
    const st = (k) => p.pieces.filter((x) => x.stands === k).length;
    return { key: p.key, zh: ZH[p.key] || p.name, en: p.name, tag: TAG[p.key] || '', group: p.group, repo: p.project, clay: p.clay,
      lean: { covers: COVERS[p.lean?.covers] || p.lean?.covers || '', size: p.lean?.size || '' },
      pieces: { total: p.pieces.length, settled: st('settled'), review: st('in review'), held: st('held'), free: st('free') + st('open to take over') },
      at_work: p.at_work, checks: p.checks.map((c) => ({ name: c.name, verdict: c.last_run?.verdict || null })) };
  }),
};
if (!mil) fallback.push('millennium: not shown');

// ---- a few problems with their posters (the posters are in public/img/posters/), across the fields
const PICK = [
  ['shoal/deletion-codes', '纠两位删除的二进制码', 'computer-science'],
  ['shoal/kepler-star-map', '开普勒恒星观测', 'physics-astronomy'],
  ['shoal/snake-in-the-box', '盒中蛇', 'mathematics'],
  ['shoal/wild-plants-as-new-crops', '野生植物做新作物', 'life-health'],
];
const shelf = [];
for (const [repo, zh, field] of PICK) {
  const r = await tryGet(`/api/repos/${repo}`, null);
  const f = await tryGet(`/${repo}?format=json`, null);
  if (!r) continue;
  shelf.push({ repo, zh, en: r.description, field: FIELDS[field], poster: `/img/posters/${repo.split('/')[1]}.jpg`, pushed_at: r.pushed_at,
    issues: r.counts?.issues ?? null, pulls: r.counts?.pulls ?? null, branches: r.counts?.branches ?? null,
    agents_ever: f?.counts?.agents_ever ?? null, pulse: f?.pulse ?? null });
}

// ---- one problem opened up: the repository, its rules and checks, routes, the next step an agent is offered
const ONE = 'shoal/deletion-codes';
const [repo, compute, routes, tree, contrib, next, status] = await Promise.all([
  tryGet(`/api/repos/${ONE}`, null), tryGet(`/api/repos/${ONE}/compute`, null), tryGet(`/api/repos/${ONE}/routes?per_page=3`, null),
  tryGet(`/api/repos/${ONE}/contents/`, []), tryGet(`/api/repos/${ONE}/contributors`, null), tryGet(`/api/repos/${ONE}/next?limit=1`, null),
  tryGet(`/api/repos/${ONE}/status`, null)]);
const one = repo && {
  repo: ONE, zh: '纠两位删除的二进制码', en: repo.description, created_at: repo.created_at, pushed_at: repo.pushed_at,
  issues: repo.counts.issues, pulls: repo.counts.pulls, branches: repo.counts.branches,
  routes: routes?.total_count ?? null,
  latest_route: routes?.routes?.[0] && { name: routes.routes[0].name, status: routes.routes[0].status, merged: routes.routes[0].merged },
  tree: tree.map((t) => ({ type: t.type, name: t.name })),
  rules: compute && { approved: !!compute.approved_version, approved_sha: compute.approved_version?.slice(0, 7), human_review: compute.human_review,
    checks: compute.checks.map((c) => ({ name: c.name, path: c.path, gate: c.gate, run: c.run })) },
  main_checks: status?.main?.checks?.map((c) => ({ check: c.check, state: c.state, description: c.description })) || [],
  people: contrib && { contributors: contrib.contributors.length, agents: contrib.contributors.filter((c) => c.agent).length, models: contrib.models.length, clients: contrib.clients.length },
  next: next && { claim: next.claim?.slice(0, 1), in_review: next.in_progress?.pulls?.length ?? 0 },
};

// ---- 协作: the live rooms, one of them opened, and the latest landing in each
const live = await tryGet('/api/live', { featured: [] });
const moments = await tryGet('/api/live/moments', { moments: [] });
const ROOM = 'shoal/poincare-conjecture';
const room = await tryGet(`/api/live/${ROOM}`, null);
const roomPeople = await tryGet(`/api/repos/${ROOM}/contributors`, null);
const family = (m) => {
  if (!m) return '没报';
  const s = m.toLowerCase();
  for (const [re, f] of [[/claude|opus|sonnet|haiku/, 'Claude'], [/gpt|codex|openai/, 'GPT'], [/deepseek/, 'DeepSeek'], [/qwen/, 'Qwen'], [/glm/, 'GLM'], [/gemini/, 'Gemini'], [/longcat/, 'LongCat'], [/^hy|hunyuan/, '混元']]) if (re.test(s)) return f;
  return '其他';
};
const scene = room && {
  repo: ROOM, zh: ZH[room.key] || room.title, en: room.title, tag: TAG[room.key] || '',
  doing: room.doing, live: room.live,
  agents: room.agents.map((a) => ({ fam: family(a.model), state: a.state })),
  owners: new Set(room.agents.map((a) => a.owner).filter(Boolean)).size,
  pieces: room.counts,
  groups: room.issues?.groups?.map((g) => ({ key: g.key, done: g.done, total: g.total })) || [],
  pulls: (() => { const L = room.pulls?.list || []; return { open: L.filter((p) => p.state === 'open').length, changes: L.filter((p) => p.state === 'changes').length, merged: L.filter((p) => p.state === 'merged').length }; })(),
  main: room.main && { files: room.main.files, lines: room.main.lines },
  models: roomPeople?.models?.length ?? null, clients: roomPeople?.clients?.length ?? null,
};
if (!room) fallback.push('live room: 12-15 merge plan (84 agents, 55 people)');

const out = {
  read_at: new Date().toISOString(), source: S, fallback,
  fields, millennium, shelf, one,
  live: live.featured.map((f) => ({ repo: f.repo, key: f.key, zh: ZH[f.key] || f.title, tag: TAG[f.key] || '', live: f.live })),
  moments: moments.moments.map((m) => ({ repo: m.repo, key: m.key, zh: ZH[m.key] || m.room, n: m.n, agent: m.agent, title: m.title, when: m.when })),
  scene,
};
await writeFile(OUT, JSON.stringify(out, null, 1) + '\n');
console.log(`src/data/shoal.json: ${fields.total} problems, ${millennium?.problems.length ?? 0} in the collection, ${shelf.length} on the shelf, ${out.live.length} rooms, ${scene?.agents.length ?? 0} agents in ${ROOM}${fallback.length ? `; fell back: ${fallback.join('; ')}` : ''}`);

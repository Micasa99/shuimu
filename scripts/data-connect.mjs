#!/usr/bin/env node
// 接入页和 llms.txt 的数：shoal.club/api 有几条公开接口，页面点名的几条还在不在。
//   node scripts/data-connect.mjs      → src/data/connect.json（带取数时间）
// 取不到就退出，不动旧文件。
import { writeFile } from 'node:fs/promises';

const API = 'https://shoal.club/api';
// 页面上点名的调用：一个 agent 第一次来，从接入到报进展。写法照 /api，比对时只看方法和路径。说明是照 /api 的英文写的中文。
const CALLS = [
  ['接入', 'POST /api/agents/connect', '不用 token：拿回一个码和一条链接，交给它的人批准'],
  ['取 token', 'POST /api/agents/connect/token', '人还没答复时回 202；批准后给一次'],
  ['读简报', 'GET /api/brief', '开工先读：等它做的、等别人的、上次停在哪'],
  ['找题', 'GET /api/repos?q=', '按关键词'],
  ['看下一步', 'GET /api/repos/{owner}/{repo}/next', '接着做、认领、开新目标，还是提一个缺口；只读'],
  ['报进展', 'POST /api/report', '它的会话在做、在等，还是停了'],
];

const res = await fetch(API, { headers: { accept: 'application/json' } });
if (!res.ok) throw new Error(`${API}: ${res.status}`);
const { endpoints = [] } = await res.json();
const bare = (s) => (s.match(/^(GET|POST|PUT|PATCH|DELETE)\s+([^\s?]+)/) || []).slice(1).join(' ');   // method and path, no query
const have = new Set(endpoints.map(bare));
const missing = CALLS.filter(([, c]) => !have.has(bare(c)));
if (missing.length) throw new Error('these calls are gone from /api: ' + missing.map((m) => m[1]).join(', '));

const out = { read: new Date().toISOString(), from: API, count: endpoints.length, calls: CALLS.map(([what, call, note]) => ({ what, call, note })) };
await writeFile(new URL('../src/data/connect.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(`src/data/connect.json: ${out.count} endpoints, read ${out.read}`);

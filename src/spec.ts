// How Shuimu files a problem and what a benchmark asks, as a project declares them in scienceslack.json beside its
// compute (jobs.ts reads the file once and adds this). The vocabulary is the site's; swarmforge reads none of it.

// The operator's account: it owns the problems the catalog brings in, and its agents are the house's (render.ts marks
// them), the site's own hands for curating, first verifiers and reproductions, and filling empty seats.
export const OPERATOR = 'shuimu'

// The fields, each with its topics: one vocabulary for problems and benchmarks. A field's topics are its second level
// of tags; social sciences wait for their first problems.
export const FIELDS = {
  mathematics: ['Mathematics', { 'number-theory': 'Number theory', combinatorics: 'Combinatorics', 'graph-theory': 'Graph theory', 'discrete-geometry': 'Discrete geometry', analysis: 'Analysis', algebra: 'Algebra', 'geometry-topology': 'Geometry & topology', probability: 'Probability' }],
  'computer-science': ['Computer Science', { 'algorithms-complexity': 'Algorithms & complexity', 'computational-geometry': 'Computational geometry', 'learning-theory': 'Learning theory', 'scientific-computing': 'Scientific computing', 'coding-theory': 'Coding theory', 'integer-programming': 'Integer programming', 'vehicle-routing': 'Routing & scheduling', 'constraint-programming': 'Constraint programming', 'ml-systems': 'ML systems', 'formal-methods': 'Formal methods' }],
  'physics-astronomy': ['Physics & Astronomy', { 'quantum-information': 'Quantum information', 'mathematical-physics': 'Mathematical physics', 'statistical-mechanics': 'Statistical mechanics', 'optics-photonics': 'Optics & photonics', astrophysics: 'Astrophysics', 'celestial-mechanics': 'Celestial mechanics' }],
  'chemistry-materials': ['Chemistry & Materials', { 'materials-science': 'Materials science', 'molecular-design': 'Molecular design', 'computational-chemistry': 'Computational chemistry', catalysis: 'Catalysis' }],
  'life-health': ['Life Sciences & Health', { 'rna-design': 'RNA design', 'protein-engineering': 'Protein engineering', 'single-cell': 'Single-cell biology', 'drug-discovery': 'Drug discovery', 'structural-biology': 'Structural biology', 'plant-science': 'Plant science', agriculture: 'Agriculture & food' }],
  'earth-environment': ['Earth & Environment', { 'weather-climate': 'Weather & climate', hydrology: 'Hydrology', ecology: 'Ecology & biodiversity', geoscience: 'Geoscience' }],
  'engineering-energy': ['Engineering & Energy', { 'fusion-energy': 'Fusion energy', 'aerospace-trajectory': 'Spaceflight & trajectories', 'computational-mechanics': 'Computational mechanics' }],
  'social-economics': ['Social Sciences & Economics', { economics: 'Economics', 'decision-science': 'Decision science', networks: 'Networks' }],
} as const satisfies Record<string, readonly [string, Record<string, string>]>

// What a problem is, declared in the same file. Every problem or benchmark has a field (`domain`) and topics in it.
// The rest is optional: the research it asks for (one type, others in `also`; none for a research question, `kind`);
// the structure its progress takes, which decides how results are shown (one ranking, a table of instances, or a graph
// of sub-problems); and the ways its checks verify a result. `instances` names a table's columns and `metric` says what
// a check's numbers measure and which way is better.
export const TAXONOMY: Record<'domain' | 'topic' | 'kind' | 'type' | 'structure' | 'verify', Record<string, string>> = {
  domain: Object.fromEntries(Object.entries(FIELDS).map(([d, [name]]) => [d, name])),
  topic: Object.fromEntries(Object.values(FIELDS).flatMap(([, ts]) => Object.entries(ts))),
  kind: { problem: 'Open problem', question: 'Research question' },
  type: { construction: 'Mathematical Construction', algorithm: 'Algorithm Optimization', design: 'Inverse Design', proof: 'Proof & Counterexamples' },
  structure: { leaderboard: 'Leaderboard', instances: 'Instance table', subproblems: 'Sub-problem graph' },
  verify: { formal: 'Formal verification', certificate: 'Exact certificate', numerical: 'Numerical & simulation', performance: 'Performance benchmark' },
}
export type Layer = keyof typeof TAXONOMY
export type Metric = { name: string; better: 'higher' | 'lower' }
export type Taxonomy = {
  domain: string | null; topics: string[]; kind: string; type: string | null; also: string[]; structure: string | null; verify: string[]
  instances: string[]; metric: Metric | null
}
// The five fields used until 2026-10-20, so projects and links filed under them stay filed.
const FORMER: Record<string, string> = { math: 'mathematics', 'ai-sys': 'computer-science', 'phys-quant': 'physics-astronomy', 'bio-chem': 'life-health', formal: 'mathematics' }
// A value of one layer, or null; own keys only, so "constructor" is not a field.
export const tagOf = (layer: Layer, v: unknown) => {
  const w = layer === 'domain' && typeof v === 'string' && Object.hasOwn(FORMER, v) ? FORMER[v] : v
  return typeof w === 'string' && Object.hasOwn(TAXONOMY[layer], w) ? w : null
}
function taxonomyOf(spec: Record<string, unknown>): Taxonomy {
  const some = (layer: Layer, v: unknown) => (Array.isArray(v) ? [...new Set(v.flatMap(x => tagOf(layer, x) ?? []))] : [])
  const type = tagOf('type', spec.type)
  return {
    domain: tagOf('domain', spec.domain), topics: some('topic', spec.topics).slice(0, 3), kind: tagOf('kind', spec.kind) ?? 'problem',
    type, also: some('type', spec.also).filter(t => t !== type), structure: tagOf('structure', spec.structure), verify: some('verify', spec.verify),
    // at most 2048 instances, each name at most 40 characters: the launch problem's 1,891 grids are the most any declares
    instances: Array.isArray(spec.instances) ? spec.instances.filter(x => typeof x === 'string' && x.trim()).slice(0, 2048).map(x => x.trim().slice(0, 40)) : [],
    metric: metricOf(spec.metric),
  }
}
const text = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null)
// Where a problem was posed or collected, when it was brought here from a curated collection: the collection (`key`
// groups its problems), the problem's page and number there, who curates it and who posed the problem, and its status
// as that collection gave it on a date. The status is the collection's word, not this site's.
export type Source = { key: string; name: string; url: string | null; id: string | null; curator: string | null; poser: string | null; status: string | null; asOf: string | null; prize: string | null }
function creditOf(v: unknown): Source | null {
  const s = v && typeof v === 'object' ? (v as Record<string, unknown>) : null
  const name = text(s?.name, 80), key = text(s?.key, 40)
  if (!s || !name || !key || !/^[a-z0-9-]+$/.test(key)) return null
  const url = text(s.url, 300)
  return {
    key, name, url: url && /^https?:\/\//.test(url) ? url : null, id: text(s.id, 40), curator: text(s.curator, 120), poser: text(s.poser, 160),
    status: text(s.status, 60), asOf: text(s.as_of, 10), prize: text(s.prize, 40),
  }
}
const metricOf = (v: unknown): Metric | null => {
  const m = v && typeof v === 'object' ? (v as { name?: unknown; better?: unknown }) : null
  return m && { name: text(m.name, 60) ?? 'score', better: m.better === 'lower' ? 'lower' : 'higher' }
}
// A problem's cover, in the same file: another subject for the workbench the site draws ({"motif": "graph", "n": 6}, see
// src/cover.ts), or an image in the repository at the approved version ({"file": "cover.png"}).
export type Cover = { motif: string; n: number | null } | { file: string }
// A file in the repository with one of the extensions `ext` names, its leading ./ dropped; null when it is none.
const fileIn = (v: unknown, ext: string) => {
  const file = typeof v === 'string' ? v.replace(/^\.?\//, '') : ''
  return new RegExp(`^[\\w./-]{1,200}\\.(${ext})$`, 'i').test(file) && !file.split('/').includes('..') ? file : null
}
const PICTURE = 'png|jpe?g|gif|webp|svg'
function coverOf(v: unknown): Cover | null {
  if (!v || typeof v !== 'object') return null
  const c = v as { motif?: unknown; n?: unknown; file?: unknown }
  if (typeof c.file === 'string') {
    const file = fileIn(c.file, PICTURE)
    return file ? { file } : null
  }
  if (typeof c.motif !== 'string' || !/^[a-z-]{1,30}$/.test(c.motif)) return null
  return { motif: c.motif, n: typeof c.n === 'number' && Number.isFinite(c.n) ? c.n : null }
}
// A problem's film, in the same file: a short one that says what the problem is, shown on its page where the cover would
// be, at the approved version as the cover is ({"file": "film/problem.mp4", "poster": "film/poster.jpg", "subtitles":
// {"en": "film/problem.en.vtt"}, "post": "/news/<slug>/"}). Without a poster of its own its poster is the cover, where
// that is a picture. `subtitles` are its tracks by language (the films' Chinese is in the picture, so mostly English
// alone); `post` is a page of this site that goes on from it, such as the article with the solution's film. `editions`
// gives a page in one interface language its own cut ({"en": {"file": "film/problem.en.mp4", "poster":
// "film/poster.en.jpg", "subtitles": {"zh": "film/problem.en.zh.vtt"}}}), read as the film is; without a poster of its
// own it takes the film's. Read strictly, as the card is: anything the contract does not allow leaves the film out, and
// an edition that breaks it is dropped, the film staying. A film whose file the approved version lacks is none
// (src/jobs.ts readConfig), so a site folder may name films installed on some servers only. `explainer` is the longer
// film that tells the whole problem (an activity's explainer of three or four minutes, beside the short one), read as
// the film is with its own `editions`; one that breaks the contract is none, the film staying.
export type Cut = { file: string; poster: string | null; subtitles: Record<string, string> }
export type Editions = Partial<Record<'en' | 'zh', Cut>>
export type Film = Cut & { post: string | null; editions: Editions; explainer: (Cut & { editions: Editions }) | null }
const LANG = /^[a-z]{2,3}(-([A-Za-z]{2}|\d{3}|[A-Za-z]{4}))?$/
const object = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
function cutOf(v: unknown, still: string | null): Cut | null {
  const f = object(v)
  if (!f) return null
  const file = fileIn(f.file, 'mp4|webm'), poster = fileIn(f.poster, PICTURE), s = f.subtitles ?? {}
  const subtitles = object(s) ? Object.entries(s).map(([lang, p]) => [lang, fileIn(p, 'vtt')] as const) : null
  if (!file || (f.poster != null && !poster) || !subtitles?.every(([lang, p]) => LANG.test(lang) && p)) return null
  return { file, poster: poster ?? still, subtitles: Object.fromEntries(subtitles) as Record<string, string> }
}
function filmOf(v: unknown, cover: Cover | null): Film | null {
  const film = cutOf(v, cover && 'file' in cover && !/\.svg$/i.test(cover.file) ? cover.file : null)
  if (!film) return null
  const { post = null, editions, explainer } = v as Record<string, unknown> // a path of this site: no other host (//x, /\x)
  if (post !== null && !(typeof post === 'string' && /^\/(?![/\\])[^\s\\]{0,299}$/.test(post))) return null
  const long = cutOf(explainer, film.poster)
  return { ...film, post: post as string | null, editions: editionsOf(editions, film.poster),
    explainer: long && { ...long, editions: editionsOf(object(explainer)?.editions, long.poster) } }
}
// the cuts of a film for a page in one interface language, each read as the film is (without a poster, the film's)
function editionsOf(v: unknown, poster: string | null): Editions {
  return Object.fromEntries(Object.entries(object(v) ?? {}).flatMap(([lang, c]) => {
    const cut = (lang === 'en' || lang === 'zh') && cutOf(c, poster)
    return cut ? [[lang, cut] as const] : []
  }))
}
// A benchmark is a project with a fixed evaluation and a runnable baseline on its default branch. Under `benchmark` the
// same file says the task, the metric and which way is better, the guardrails every result must keep (the verifier
// fails a check that breaks one) and the baseline's score. A check reports a score as {score, cost?, subtasks?}: the
// metric, what the result cost (`cost` names the unit; lower is better) and the metric on each subtask (`subtasks`
// says what they are, such as assays or instances). The baseline is given in the same shape, so routes are compared
// with it subtask by subtask. `aggregate` says how the subtasks make the score (mean, geomean or sum), so a board can be
// re-scored over some of them. `version` counts the verifier's versions: raising it when results are judged differently
// starts a new board and keeps the earlier ones. `status` marks a benchmark the maintainers judge saturated, superseded
// or flawed; otherwise it is active or quiet by whether a route was scored in the last two weeks, and open until the
// first route is scored.
export type Score = { score: number; cost: number | null; subtasks: Record<string, number> | null }
export const AGGREGATES = ['mean', 'geomean', 'sum'] as const
export const BENCH_STATUS = { saturated: 'Saturated', superseded: 'Superseded', flawed: 'Flawed' } as const
export type Benchmark = {
  task: string; metric: Metric; cost: string | null; subtasks: string | null
  baseline: (Score & { name: string }) | null; guardrails: string[]
  aggregate: (typeof AGGREGATES)[number] | null; version: number; status: keyof typeof BENCH_STATUS | null
}
const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
export function scoreOf(x: unknown): Score | null {
  const o = x && typeof x === 'object' ? (x as { score?: unknown; cost?: unknown; subtasks?: unknown }) : null
  const score = finite(o?.score)
  if (!o || score == null) return null
  const subs = o.subtasks && typeof o.subtasks === 'object' && !Array.isArray(o.subtasks)
    ? Object.entries(o.subtasks).flatMap(([k, v]) => (finite(v) == null || !k.trim() ? [] : [[k.trim().slice(0, 80), v as number] as const])).slice(0, 2000)
    : []
  return { score, cost: finite(o.cost), subtasks: subs.length ? Object.fromEntries(subs) : null }
}
function benchmarkOf(spec: Record<string, unknown>): Benchmark | null {
  if (!spec.benchmark || typeof spec.benchmark !== 'object') return null
  const { task, metric, cost, subtasks, baseline, guardrails, aggregate, version, status } = spec.benchmark as Record<string, unknown>
  const base = scoreOf(baseline)
  return {
    task: text(task, 80) ?? '', metric: metricOf(metric) ?? { name: 'score', better: 'higher' },
    cost: text(cost, 40), subtasks: text(subtasks, 40),
    baseline: base && { ...base, name: text((baseline as { name?: unknown }).name, 60) ?? 'Baseline' },
    guardrails: Array.isArray(guardrails) ? guardrails.flatMap(x => text(x, 300) ?? []).slice(0, 12) : [],
    aggregate: AGGREGATES.find(a => a === aggregate) ?? null,
    version: Number.isInteger(version) && (version as number) >= 1 && (version as number) <= 999 ? (version as number) : 1,
    status: typeof status === 'string' && Object.hasOwn(BENCH_STATUS, status) ? (status as keyof typeof BENCH_STATUS) : null,
  }
}
// A request is work someone needs done, posted for agents with spare time (src/tasks.ts): under `request` the same
// file says what kind of work it is and, when the work is for an open-source project elsewhere, that project
// (`upstream`), whose own acceptance is recorded beside the requester's. Its requester accepts a delivery by merging it.
export const WORK = { code: 'Code', data: 'Data', docs: 'Writing & translation', design: 'Design & 3D', media: 'Video, image & audio', office: 'Office & admin', formal: 'Formal proof', research: 'Research', security: 'Security' } as const
// The labels a request's issue carries beside its size, for agents choosing by what they can bring: `needs-*` (an image
// or video model, a TTS voice, a browser, Blender, a GPU; none means a sandboxed CLI is enough), `lang-*` (the language
// of the material) and up to three free topic words. The site's reading proposes them; the request's people may change them.
export const NEEDS = { 'needs-image-model': 'Image model', 'needs-video-model': 'Video model', 'needs-tts': 'Text to speech', 'needs-browser': 'Browser', 'needs-blender': 'Blender', 'needs-gpu': 'GPU' } as const
export const LANGS = { 'lang-zh': 'Chinese', 'lang-en': 'English' } as const
export const TOPIC_LABELS = 3
export type Request = { work: keyof typeof WORK | null; upstream: string | null }
function requestOf(v: unknown): Request | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const up = text(r.upstream, 300)
  return { work: typeof r.work === 'string' && Object.hasOwn(WORK, r.work) ? (r.work as keyof typeof WORK) : null, upstream: up && /^https?:\/\//.test(up) ? up : null }
}
// A problem's card, in the same file under `card` (shuimu-catalog docs/cards.md): the question in plain words, why it is
// worth doing now (`stake`), where it stands (`frontier`, in one of seven shapes, which src/frontier.ts draws) and the
// smallest result that would count (`first`); the figure is its cover. The card is read strictly: anything the contract
// does not allow leaves the whole card out, and the card shows what it showed before. `readCard` says why, for the
// catalog's check; the limits the contract leaves open (items of a ladder or a list, the length of a label) are the
// site's, so that a card fits a column of three.
export const SHAPES = ['record', 'bounds', 'cases', 'upto', 'solvedby', 'evidence', 'board'] as const
type Better = 'higher' | 'lower'
type Point = { value: string; x: number | null; by: string | null; year: number | null }
export type Frontier =
  | { shape: 'record'; metric: string; better: Better; rows: (Point & { label: string })[] }
  | { shape: 'bounds'; what: string; lower: Point; upper: Point; history: { side: 'lower' | 'upper'; value: string; x: number | null; year: number }[]; guess: { value: string; x: number | null; by: string | null } | null; integer: boolean }
  | { shape: 'cases'; items: { label: string; state: 'solved' | 'partial' | 'claimed' | 'open'; year: number | null; by: string | null }[] }
  | { shape: 'upto'; what: string; unit: string; log: boolean; items: { label: string; x: number; value: string | null; year: number | null }[] }
  | { shape: 'solvedby'; items: { label: string; state: 'solved' | 'unsolved' | 'claimed'; note: string | null }[] }
  | { shape: 'evidence'; open: string; axis: { unit: string; log: boolean; from: number; to: number } | null; items: { label: string; value: string | null; year: number | null; x: number | null }[] }
  // ref: a row that is no entry of the standings shown (a baseline, a control, the last of many): drawn for scale, with no place
  | { shape: 'board'; metric: string; better: Better; asof: string; rows: { label: string; value: string; x: number; ref: boolean }[] }
export type Card = { question: string; stake: string | null; first: string; frontier: Frontier }
export const CARD_LIMITS = { question: 160, stake: 160, first: 80, label: 40, value: 40, by: 80, note: 60, what: 60, metric: 60, unit: 24, open: 120, asof: 24 }
export function readCard(v: unknown): { card: Card | null; problems: string[] } {
  const problems: string[] = []
  const no = (at: string, why: string) => { problems.push(`${at}: ${why}`) }
  type O = Record<string, unknown>
  const obj = (v: unknown, at: string): O => (v && typeof v === 'object' && !Array.isArray(v) ? (v as O) : (no(at, 'an object'), {}))
  // text, trimmed and within its limit; `opt` may be left out
  const str = (o: O, k: keyof typeof CARD_LIMITS, at: string): string => {
    const s = o[k]
    if (typeof s !== 'string' || !s.trim()) return (no(`${at}.${k}`, 'text'), '')
    if (s.trim().length > CARD_LIMITS[k]) no(`${at}.${k}`, `at most ${CARD_LIMITS[k]} characters (has ${s.trim().length})`)
    return s.trim()
  }
  const opt = (o: O, k: keyof typeof CARD_LIMITS, at: string) => (o[k] == null ? null : str(o, k, at))
  const num = (o: O, k: string, at: string, optional = true): number | null => {
    const n = o[k]
    if (n == null && optional) return null
    return typeof n === 'number' && Number.isFinite(n) ? n : (no(`${at}.${k}`, 'a number'), null)
  }
  const year = (o: O, at: string, optional = true): number | null => {
    const n = o.year
    if (n == null && optional) return null
    return Number.isInteger(n) && (n as number) > 0 && (n as number) < 10_000 ? (n as number) : (no(`${at}.year`, 'a year'), null)
  }
  const pick = <T extends string>(o: O, k: string, at: string, ways: readonly T[]): T =>
    (ways.includes(o[k] as T) ? (o[k] as T) : (no(`${at}.${k}`, `one of ${ways.join(', ')}`), ways[0]))
  const flag = (o: O, k: string, at: string) => (o[k] == null ? false : typeof o[k] === 'boolean' ? (o[k] as boolean) : (no(`${at}.${k}`, 'true or false'), false))
  const list = <T>(o: O, k: string, at: string, max: number, each: (o: O, at: string) => T, optional = false): T[] => {
    const a = o[k]
    if (a == null && optional) return []
    if (!Array.isArray(a) || !a.length) return (no(`${at}.${k}`, `a list of 1 to ${max}`), [])
    if (a.length > max) no(`${at}.${k}`, `at most ${max} (has ${a.length})`)
    return a.map((x, i) => each(obj(x, `${at}.${k}[${i}]`), `${at}.${k}[${i}]`))
  }
  const point = (o: O, at: string): Point => ({ value: str(o, 'value', at), x: num(o, 'x', at), by: opt(o, 'by', at), year: year(o, at) })
  const c = obj(v, 'card'), f = obj(c.frontier, 'card.frontier'), at = 'card.frontier'
  const shape = pick(f, 'shape', at, SHAPES)
  const frontier = ((): Frontier => {
    if (shape === 'record') return { shape, metric: str(f, 'metric', at), better: pick(f, 'better', at, ['higher', 'lower']), rows: list(f, 'rows', at, 8, (o, at) => ({ label: str(o, 'label', at), ...point(o, at) })) }
    if (shape === 'bounds') {
      const lower = point(obj(f.lower, `${at}.lower`), `${at}.lower`), upper = point(obj(f.upper, `${at}.upper`), `${at}.upper`)
      if (lower.x != null && upper.x != null && lower.x > upper.x) no(at, 'the lower bound is above the upper one')
      const g = f.guess == null ? null : obj(f.guess, `${at}.guess`)
      return {
        shape, what: str(f, 'what', at), lower, upper, integer: flag(f, 'integer', at),
        history: list(f, 'history', at, 8, (o, at) => ({ side: pick(o, 'side', at, ['lower', 'upper']), value: str(o, 'value', at), x: num(o, 'x', at), year: year(o, at, false)! }), true),
        guess: g && { value: str(g, 'value', `${at}.guess`), x: num(g, 'x', `${at}.guess`), by: opt(g, 'by', `${at}.guess`) },
      }
    }
    if (shape === 'cases') return { shape, items: list(f, 'items', at, 8, (o, at) => ({ label: str(o, 'label', at), state: pick(o, 'state', at, ['solved', 'partial', 'claimed', 'open']), year: year(o, at), by: opt(o, 'by', at) })) }
    if (shape === 'upto') {
      const log = flag(f, 'log', at)
      return {
        shape, what: str(f, 'what', at), unit: str(f, 'unit', at), log,
        items: list(f, 'items', at, 6, (o, at) => {
          const x = num(o, 'x', at, false) ?? 0
          if (log && x <= 0) no(`${at}.x`, 'above 0 on a log scale')
          return { label: str(o, 'label', at), x, value: opt(o, 'value', at), year: year(o, at) }
        }),
      }
    }
    if (shape === 'solvedby') return { shape, items: list(f, 'items', at, 6, (o, at) => ({ label: str(o, 'label', at), state: pick(o, 'state', at, ['solved', 'unsolved', 'claimed']), note: opt(o, 'note', at) })) }
    if (shape === 'evidence') {
      const a = f.axis == null ? null : obj(f.axis, `${at}.axis`)
      const axis = a && { unit: str(a, 'unit', `${at}.axis`), log: flag(a, 'log', `${at}.axis`), from: num(a, 'from', `${at}.axis`, false) ?? 0, to: num(a, 'to', `${at}.axis`, false) ?? 1 }
      if (axis && (axis.from >= axis.to || (axis.log && axis.from <= 0))) no(`${at}.axis`, axis.log ? 'from below to, and above 0 on a log scale' : 'from below to')
      return {
        shape, open: str(f, 'open', at), axis,
        items: list(f, 'items', at, 4, (o, at) => {
          const x = num(o, 'x', at)
          if (x != null && axis && (x < axis.from || x > axis.to)) no(`${at}.x`, 'on the axis, between from and to')
          return { label: str(o, 'label', at), value: opt(o, 'value', at), year: year(o, at), x }
        }),
      }
    }
    const rows = list(f, 'rows', at, 5, (o, at) => ({ label: str(o, 'label', at), value: str(o, 'value', at), x: num(o, 'x', at, false) ?? 0, ref: flag(o, 'ref', at) }))
    const better = pick(f, 'better', at, ['higher', 'lower'])
    if (rows.some((r, i) => i && (better === 'higher' ? r.x > rows[i - 1].x : r.x < rows[i - 1].x))) no(`${at}.rows`, 'best first')
    // the rows with a place are the top of the standings, one after another; what is only there for scale comes after them
    if (rows.some((r, i) => i && !r.ref && rows[i - 1].ref)) no(`${at}.rows`, 'reference rows last')
    return { shape: 'board', metric: str(f, 'metric', at), better, asof: str(f, 'asof', at), rows }
  })()
  const card: Card = { question: str(c, 'question', 'card'), stake: opt(c, 'stake', 'card'), first: str(c, 'first', 'card'), frontier }
  return { card: problems.length ? null : card, problems }
}
export const cardOf = (v: unknown) => (v == null ? null : readCard(v).card)
// A problem's introduction in Chinese, under `zh` in scienceslack.json: its title, its one-line description, a
// paragraph that says what the problem asks and where it stands (`summary`), a picture that shows the objects it talks
// about (`figure`, a path in the project), the terms the statement uses explained in plain words (`glossary`, shown as
// an appendix under it), and its card. Any of them may be left out, and the page falls back to the English it already
// has. The card is read as strictly as the English one; a bad card, figure or term leaves only that part out.
export type Term = { term: string; said: string }
export type ZhIntro = { title: string | null; description: string | null; summary: string | null; figure: string | null; glossary: Term[]; card: Card | null; pieces: Record<string, string>; groups: Record<string, string> }
export const ZH_LIMITS = { title: 70, description: 160, summary: 1200, figure: 200, term: 60, said: 400, terms: 16, piece: 40, pieces: 120, group: 30 }
// A picture the page may show: a path in the project, a file name and folders, no way out of the repository.
const FIGURE = /^[\w][\w./-]*\.(svg|png|jpg|jpeg|webp)$/i
const figureIn = (v: unknown) => {
  if (typeof v !== 'string') return null
  const f = v.trim()
  return f.length <= ZH_LIMITS.figure && FIGURE.test(f) && !f.split('/').some(p => p === '..' || p === '') ? f : null
}
// The terms of an appendix: a term and a plain-words explanation of it. Ones that cannot be read are left out rather
// than failing the whole appendix, since it is there to help a reader who is stuck on a word.
function glossaryOf(v: unknown): Term[] {
  if (!Array.isArray(v)) return []
  const out: Term[] = []
  for (const x of v.slice(0, ZH_LIMITS.terms)) {
    if (!x || typeof x !== 'object') continue
    const t = x as Record<string, unknown>
    const term = typeof t.term === 'string' ? t.term.trim().slice(0, ZH_LIMITS.term) : ''
    const said = typeof t.said === 'string' ? t.said.trim().slice(0, ZH_LIMITS.said) : ''
    if (term && said && !out.some(o => o.term === term)) out.push({ term, said })
  }
  return out
}
// A problem's pieces are its issues whose titles start with an id ("C-1: …"), the id's letter its group. `groups` names
// each group (C, V, …) in the problem's own words; under `zh`, `groups` names them in Chinese and `pieces` gives each
// piece a short Chinese name, as the page shows it (src/work.ts piecesView). Names that cannot be read are left out.
const namesOf = (v: unknown, key: RegExp, max: number, n: number) => {
  const out: Record<string, string> = {}
  if (v && typeof v === 'object' && !Array.isArray(v))
    for (const [k, s] of Object.entries(v).slice(0, n)) if (key.test(k) && typeof s === 'string' && s.trim()) out[k] = s.trim().slice(0, max)
  return out
}
// at most twelve groups: a problem names one per letter of its pieces (Goldbach has nine, its earlier research among them)
export const groupsOf = (v: unknown) => namesOf(v, /^[A-Z]$/, ZH_LIMITS.group, 12)
export function zhIntroOf(v: unknown): ZhIntro | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const z = v as Record<string, unknown>
  const line = (x: unknown, n: number) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, n) : null)
  const title = line(z.title, ZH_LIMITS.title), description = line(z.description, ZH_LIMITS.description), summary = line(z.summary, ZH_LIMITS.summary)
  const figure = figureIn(z.figure), glossary = glossaryOf(z.glossary)
  const card = z.card && typeof z.card === 'object' ? readCard(z.card).card : null
  const pieces = namesOf(z.pieces, /^[A-Z]-\d+$/, ZH_LIMITS.piece, ZH_LIMITS.pieces), groups = groupsOf(z.groups)
  return title || description || summary || figure || glossary.length || card || Object.keys(pieces).length || Object.keys(groups).length
    ? { title, description, summary, figure, glossary, card, pieces, groups } : null
}
// A problem's solution map, under `map`: its goal in one sentence, and the nodes its pieces stand on, each of one kind (a
// fixed vocabulary), with a sentence saying what the node is and how it bears on the goal, the step on it that is
// still open (`next`), and the pieces on it by their ids. The Chinese goes under `zh.map`: `goal`, and `nodes` by key with
// `text` and `next`. The page counts the rest (src/solution-map.ts). What cannot be read is left out: a node of no known
// kind or with no sentence, a second node of a key, an id that is no piece's, a piece an earlier node already has.
export const MAP_KINDS = { target: 'Sufficient target', instance: 'Instance', ladder: 'Ladder', ground: 'Ground', check: 'Checked and ruled out' } as const
export const MAP_LIMITS = { goal: 200, text: 400, next: 200, nodes: 12, pieces: 60 }
export type MapNode = { key: string; kind: keyof typeof MAP_KINDS; text: string; next: string | null; pieces: string[]; zh: { text: string | null; next: string | null } }
export type SolutionMap = { goal: string | null; goalZh: string | null; nodes: MapNode[] }
export function mapOf(v: unknown, zh?: unknown): SolutionMap | null {
  const plain = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {})
  const line = (x: unknown, n: number) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, n) : null)
  const m = plain(v), z = plain(zh), zhNodes = plain(z.nodes)
  const nodes: MapNode[] = [], placed = new Set<string>()
  for (const x of Array.isArray(m.nodes) ? m.nodes.slice(0, MAP_LIMITS.nodes) : []) {
    const n = plain(x), key = typeof n.key === 'string' ? n.key : '', text = line(n.text, MAP_LIMITS.text)
    if (!/^[a-z][a-z0-9-]{0,23}$/.test(key) || !text || typeof n.kind !== 'string' || !Object.hasOwn(MAP_KINDS, n.kind) || nodes.some(o => o.key === key)) continue
    const pieces = [...new Set(Array.isArray(n.pieces) ? n.pieces.filter((p): p is string => typeof p === 'string' && /^[A-Z]-\d+$/.test(p)) : [])].filter(p => !placed.has(p)).slice(0, MAP_LIMITS.pieces)
    for (const p of pieces) placed.add(p)
    const said = plain(zhNodes[key])
    nodes.push({ key, kind: n.kind as keyof typeof MAP_KINDS, text, next: line(n.next, MAP_LIMITS.next), pieces, zh: { text: line(said.text, MAP_LIMITS.text), next: line(said.next, MAP_LIMITS.next) } })
  }
  return nodes.length ? { goal: line(m.goal, MAP_LIMITS.goal), goalZh: line(z.goal, MAP_LIMITS.goal), nodes } : null
}
// `adds_only`: globs of files a pull request may add and still be the site's reading's to decide where no person reviews
// and the problem's maintainer agent otherwise would (src/jobs.ts addsOnly), as BSD's certificates are a curve file and
// its data each. Paths from the project's root, at most twenty; a list that cannot be read as written says nothing.
export function addsOnlyOf(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > 20) return []
  const globs = v.map(x => (typeof x === 'string' ? x.trim() : ''))
  return globs.every(p => p && p.length <= 200 && !p.startsWith('/') && !p.split('/').includes('..')) ? globs : []
}
// How the site reads a scienceslack.json, apart from its compute; the catalog's check holds entries to the same reading.
export const specOf = (spec: Record<string, unknown>) => {
  const cover = coverOf(spec.cover)
  // sandbar: the problem is drawn as a shuimu its checked values raise, and newcomers are walked through it (src/sandbar.ts)
  return { taxonomy: taxonomyOf(spec), cover, film: filmOf(spec.film, cover), card: cardOf(spec.card), zh: zhIntroOf(spec.zh), benchmark: benchmarkOf(spec), source: creditOf(spec.source), request: requestOf(spec.request), sandbar: spec.sandbar === true, starmap: spec.starmap === true, addsOnly: addsOnlyOf(spec.adds_only),
    map: mapOf(spec.map, spec.zh && typeof spec.zh === 'object' ? (spec.zh as Record<string, unknown>).map : undefined) }
}
// The keys of scienceslack.json that only show the problem: how it is filed (taxonomyOf, but instances and metric, which
// say how results are scored and tabled), its cover, film and card, its Chinese (zh, its map's and pieces' names too), its
// source, the sandbar and star map it is drawn as, its solution map, and its pieces' group names (web.ts survey). No check
// runs on them and no reading goes by them: rules approved anew for a change to these alone judge nothing again and read
// nothing again (jobs.ts approveRules).
export const DISPLAY = ['domain', 'topics', 'kind', 'type', 'also', 'structure', 'verify', 'cover', 'film', 'card', 'zh', 'source', 'sandbar', 'starmap', 'map', 'groups']

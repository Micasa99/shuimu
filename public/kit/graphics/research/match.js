// Pure browser/Node module. Questions stay on the device; only catalogued image URLs are emitted.
import { disciplines, illustrations } from './catalog.js';

const byId = new Map(illustrations.map(image => [image.id, image]));
const general = '40-pendulum-curves';
// A broad method is often incidental to a concrete research subject.
const methods = new Set(['机器学习','深度学习','神经网络','人工智能','图像识别','图像分割','高性能计算',
  'machine learning','deep learning','neural network','neural networks','artificial intelligence','hpc']);
const representatives = {
  astro:'51-stellar-transit', earth:'57-isobars', plants:'58-wild-grass', zoo:'59-pollinator',
  bio:'62-animal-cell', physics:'34-standing-wave', fluid:'32-vortex-street', math:'76-point-geometry',
  chem:'80-molecular-geometry', compute:'85-neural-network', eng:'48-escapement', human:'99-bookbinding',
};

// Keep Latin terms on word boundaries ("AI" must not match "brain"). Separate
// scripts so that e.g. "DNA测序", "ＤＮＡ 测序" and "dna" can share an alias.
function normalize(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/([a-z0-9])(?=\p{Script=Han})|(\p{Script=Han})(?=[a-z0-9])/gu, '$1$2 ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
function text(values) {
  return ' ' + values.flat().filter(v => typeof v === 'string').map(normalize).join(' / ') + ' ';
}
function termsOf(values) {
  return [...new Set(values.map(normalize))].filter(Boolean).map(value => ({
    value,
    needle: /[a-z]/.test(value) ? ' ' + value + ' ' : value,
    weight: /[a-z]/.test(value) ? Math.min(6, 2 + value.split(' ').length * 2) : Math.min(6, value.length),
  })).sort((a,b) => b.weight - a.weight || b.value.length - a.value.length);
}
const subjects = disciplines.map(d => ({ ...d, aliases: termsOf([d.id, d.label, ...d.terms]) }));
const indexed = illustrations.map(image => ({
  image,
  terms: termsOf([image.title, image.id.slice(image.id.indexOf('-') + 1), ...image.keywords]),
}));

export function declaredDiscipline(q) {
  return subjectOf(text([q.discipline,q.domain,q.category,q.field,q.by]));
}

function subjectOf(str) {
  let best, longest = 0;
  for (const d of subjects) {
    for (const term of d.aliases) {
      if (term.value.length > longest && str.includes(term.needle)) {
        best = d.id;
        longest = term.value.length;
      }
    }
  }
  return best;
}

// A stable choice among equally suitable illustrations; sorting the cards
// or switching tabs never changes the picture on an individual problem.
function tieKey(str) {
  let h = 0;
  for (const c of str) h = (Math.imul(h, 31) + c.codePointAt(0)) >>> 0;
  return h;
}

export function recommend(input, {discipline, tone} = {}) {
  const q = typeof input === 'string' ? {title:input} : input || {};
  const title = text([q.title, q.name, q.question]);
  const topic = text([q.topic, q.tags, q.keywords]);
  const summary = text([q.note, q.description, q.summary, q.problem, q.seed]);
  const subject = declaredDiscipline(q) || subjectOf(title + topic);
  const matches = [], related = [];
  for (const {image, terms} of indexed) {
    if (discipline && image.discipline !== discipline || tone && image.tone !== tone) continue;
    const same = image.discipline === subject;
    const hit = [];
    let score = 0;
    // Only the strongest phrase per field counts. Long descriptions and
    // several synonyms of a single concept must not swamp the title.
    for (const [content, importance] of [[title,10], [topic,7], [summary,3]]) {
      const term = terms.find(t => content.includes(t.needle));
      if (term) {
        hit.push(term.value);
        score += importance * (methods.has(term.value) ? 2 : term.weight + 2);
      }
    }
    const entry = {image, score:score + (same ? 10 : 0), terms:[...new Set(hit)]};
    if (hit.length) matches.push(entry);
    else if (same) {
      if (representatives[subject] === image.id) entry.score++;
      related.push(entry);
    }
  }
  const choices = matches.length ? matches : related;
  const key = title + topic + summary;
  choices.sort((a,b) => b.score - a.score || tieKey(key + a.image.id) - tieKey(key + b.image.id));
  return choices;
}

export function illustrationFor(problem) {
  return byId.get(problem?.illustration) ?? recommend(problem)[0]?.image ?? byId.get(general);
}

// Always derive the path from a known id. Supports both the domain root and BASE subpaths.
export function artworkURL(image) {
  return new URL('./' + (byId.get(image?.id)?.id ?? general) + '.webp', import.meta.url).href;
}

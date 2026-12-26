// 题目怎么排在卡上。写的时候和印出来的用同一个排法，交的那一下字才不会动。
// 单位照 1200 宽的卡：字行宽 1018，第一行基线 1264（三行以上是 1246），行距 1.34。
const pen = document.createElement('canvas').getContext('2d'), FACE = '"Title Serif","Songti SC","Noto Serif CJK SC",serif'
const wide = (text, size) => { pen.font = `400 ${size}px ${FACE}`; return pen.measureText(text).width }
// 先按半句断行，断不匀按词断，再不行才按字断；英文按词断，标点跟着前一个字
const phrases = t => t.match(/[^，、：；,;:]*[，、：；,;:]+\s*|[^，、：；,;:]+/g) ?? [], words = t => { if (!globalThis.Intl?.Segmenter) return null; const out = []; for (const { segment: s } of new Intl.Segmenter('zh', { granularity: 'word' }).segment(t)) out.length && /^[\s，。、：；？！）」』,.;:?!)]+$/.test(s) ? (out[out.length - 1] += s) : out.push(s); return out }, bits = t => t.match(/[A-Za-z0-9][\w.'’%-]*[，。、：；？！）」』,.;:?!)]*\s*|[^\s][，。、：；？！）」』,.;:?!)]*\s*/g) ?? []
function fill(units, size) {
  const out = []; let line = ''
  for (const u of units) { if (line && wide((line + u).trimEnd(), size) > 1018) { out.push(line.trimEnd()); line = '' } line += u }
  if (line) out.push(line.trimEnd())
  return out.every(x => wide(x, size) <= 1018) ? out : null
}
/** end 是最后一行基线最低到哪里：印出来的卡下面是三段线，到 1398；写的时候线在更低处，到 1500。 */
export function typeset(text, end = 1398) {
  const t = text.replace(/\s+/g, ' ').trim()
  for (const [units, least] of [[phrases(t), 54], ...(words(t) ? [[words(t), 40]] : []), [bits(t), 32]]) for (let size = 76; size >= least; size -= 2) {
    const lines = fill(units, size), top = lines?.length > 2 ? 1246 : 1264
    if (lines && top + (lines.length - 1) * size * 1.34 <= end) return { size, lines, top }
  }
  return { size: 32, lines: [t], top: 1264 }
}

// A QR code for a link, for what the site hands out as a picture (a reply card, src/voyage.ts): WeChat shows a picture,
// not a link, so a phone's camera is the way from the card to the page. Byte mode at error correction level M (a
// seventh of the code may be lost to a crease or a glare), the smallest version from 1 to 10 that holds the text, and
// of the eight masks the one ISO/IEC 18004 scores best. Read as rows of dark (1) and light (0) modules.
// ponytail: versions 1–10 only, up to 213 bytes at M; past that it throws, and a longer link needs versions 11–40.

// error correction codewords per block and blocks, level M, by version
const EC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26]
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5]
// the modules a version leaves for data and error correction, once its function patterns are drawn
function rawModules(v: number) {
  let n = (16 * v + 128) * v + 64
  if (v >= 2) {
    const a = Math.floor(v / 7) + 2
    n -= (25 * a - 10) * a - 55
    if (v >= 7) n -= 36
  }
  return n
}
const dataCodewords = (v: number) => Math.floor(rawModules(v) / 8) - EC[v] * BLOCKS[v]

// GF(256) over x^8 + x^4 + x^3 + x^2 + 1
const EXP = new Uint8Array(512), LOG = new Uint8Array(256)
for (let i = 0, x = 1; i < 255; i++, x = (x << 1) ^ (x & 0x80 ? 0x11d : 0)) { EXP[i] = x; LOG[x] = i }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]
export const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0)
// The Reed-Solomon codewords that follow a block: its remainder by the product of (x - α^i), i < n.
export function rsRemainder(data: number[], n: number) {
  let g = [1]
  for (let i = 0; i < n; i++) g = [...g, 0].map((c, j) => c ^ (j ? mul(g[j - 1], EXP[i]) : 0))
  const r = new Array<number>(n).fill(0)
  for (const b of data) {
    const f = b ^ r.shift()!
    r.push(0)
    for (let i = 0; i < n; i++) r[i] ^= mul(g[i + 1], f)
  }
  return r
}

function alignments(v: number) {
  if (v === 1) return []
  const num = Math.floor(v / 7) + 2, step = Math.ceil((v * 4 + 4) / (num * 2 - 2)) * 2, out = [6]
  for (let p = v * 4 + 10; out.length < num; p -= step) out.splice(1, 0, p)
  return out
}
const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

export function qr(text: string): { size: number; rows: string[] } {
  const bytes = [...new TextEncoder().encode(text)]
  let v = 1
  while (v <= 10 && 4 + (v < 10 ? 8 : 16) + 8 * bytes.length > dataCodewords(v) * 8) v++
  if (v > 10) throw new Error(`Too long for a QR code of version 10: ${bytes.length} bytes.`)
  // the bits: mode, count, bytes, a terminator, then pad codewords
  const bits: number[] = [], put = (val: number, len: number) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1) }
  const cap = dataCodewords(v) * 8
  put(4, 4); put(bytes.length, v < 10 ? 8 : 16)
  for (const b of bytes) put(b, 8)
  put(0, Math.min(4, cap - bits.length)); put(0, (8 - (bits.length % 8)) % 8)
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8)
  const data = Array.from({ length: cap / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((a, b) => (a << 1) | b, 0))
  // blocks, each with its error correction, interleaved: the data a codeword from each in turn, then the same for the rest
  const total = Math.floor(rawModules(v) / 8), nb = BLOCKS[v], ec = EC[v], short = nb - (total % nb), len = Math.floor(total / nb) - ec
  const blocks: number[][] = []
  for (let i = 0, k = 0; i < nb; k += len + (i < short ? 0 : 1), i++) blocks.push(data.slice(k, k + len + (i < short ? 0 : 1)))
  const ecs = blocks.map(b => rsRemainder(b, ec))
  const words: number[] = []
  for (let i = 0; i <= len; i++) for (const b of blocks) if (i < b.length) words.push(b[i])
  for (let i = 0; i < ec; i++) for (const e of ecs) words.push(e[i])

  const n = v * 4 + 17
  const dark = Array.from({ length: n }, () => new Array<boolean>(n).fill(false)), fixed = dark.map(r => r.map(() => false))
  const set = (x: number, y: number, on: boolean) => { dark[y][x] = on; fixed[y][x] = true }
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0) }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
    const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy))
    if (x >= 0 && y >= 0 && x < n && y < n) set(x, y, d !== 2 && d !== 4)
  }
  const at = alignments(v), last = at.length - 1
  at.forEach((ay, i) => at.forEach((ax, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
  }))
  // the format bits (level M, the mask) in both their places, and the module that is always dark
  const format = (g: boolean[][], mask: number) => {
    let r = mask // level M's two bits are 00
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537)
    const f = ((mask << 10) | r) ^ 0x5412
    formatCells(n).forEach(([x, y], i) => { g[y][x] = ((f >>> (i % 15)) & 1) === 1; fixed[y][x] = true })
    g[n - 8][8] = fixed[n - 8][8] = true
  }
  format(dark, 0) // reserves its modules before the data goes in
  if (v >= 7) {
    let r = v
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25)
    const vb = (v << 12) | r
    for (let i = 0; i < 18; i++) { const on = ((vb >>> i) & 1) === 1, a = n - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, on); set(b, a, on) }
  }
  // the codewords in two-module columns from the bottom right, up and down in turn, round the timing column
  for (let right = n - 1, i = 0; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < n; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? n - 1 - vert : vert
      if (!fixed[y][x] && i < words.length * 8) { dark[y][x] = ((words[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++ }
    }
  }
  // each mask on a copy with its own format bits, scored by the standard's four penalties: the lowest wins
  const masked = MASKS.map((m, k) => {
    const g = dark.map((row, y) => row.map((on, x) => (fixed[y][x] ? on : on !== m(x, y))))
    format(g, k)
    return { g, score: penalty(g) }
  }).reduce((a, b) => (b.score < a.score ? b : a))
  return { size: n, rows: masked.g.map(row => row.map(on => (on ? '1' : '0')).join('')) }
}
// Where format bit i goes: its first copy round the top-left finder (bits 0–14), then its second, split between the
// bottom-left and the top-right (bits 0–14 again).
function formatCells(n: number): [number, number][] {
  const cells: [number, number][] = []
  for (let i = 0; i <= 5; i++) cells.push([8, i])
  cells.push([8, 7], [8, 8], [7, 8])
  for (let i = 9; i < 15; i++) cells.push([14 - i, 8])
  for (let i = 0; i < 8; i++) cells.push([n - 1 - i, 8])
  for (let i = 8; i < 15; i++) cells.push([8, n - 15 + i])
  return cells
}

// ISO/IEC 18004's penalty for a masked symbol: runs of five or more alike, 2×2 blocks alike, finder-like 1:1:3:1:1
// patterns with four light modules beside them, and dark modules far from half.
function penalty(g: boolean[][]) {
  const n = g.length
  let s = 0
  const lines = [...g, ...g.map((_, x) => g.map(r => r[x]))]
  for (const line of lines) {
    for (let i = 0, run = 1; i < n; i++) {
      if (i + 1 < n && line[i + 1] === line[i]) run++
      else { if (run >= 5) s += run - 2; run = 1 }
    }
    const pad = [false, false, false, false, ...line, false, false, false, false]
    for (let i = 0; i + 11 <= pad.length; i++) {
      const w = pad.slice(i, i + 11).map(Number).join('')
      if (w === '10111010000' || w === '00001011101') s += 40
    }
  }
  for (let y = 0; y + 1 < n; y++) for (let x = 0; x + 1 < n; x++) {
    const c = g[y][x]
    if (g[y][x + 1] === c && g[y + 1][x] === c && g[y + 1][x + 1] === c) s += 3
  }
  const darkCount = g.flat().filter(Boolean).length, total = n * n
  return s + (Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1) * 10
}

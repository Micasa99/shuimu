import { fail } from './core.ts'

// The size an image says it is, from its header: what a browser decodes wherever it shows, whatever the file weighs (a
// PNG of 48 KB can say 20000 × 20000, 1.6 GB decoded). null when the header cannot be read.
export function pixels(type: string, b: Buffer): { w: number; h: number } | null {
  if (type === 'png') return b.length >= 24 && b.toString('ascii', 12, 16) === 'IHDR' ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } : null
  if (type === 'webp') {
    const chunk = b.toString('ascii', 12, 16)
    if (chunk === 'VP8 ' && b.length >= 30) return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff }
    if (chunk === 'VP8L' && b.length >= 25) { const n = b.readUInt32LE(21); return { w: (n & 0x3fff) + 1, h: ((n >>> 14) & 0x3fff) + 1 } }
    if (chunk === 'VP8X' && b.length >= 30) return { w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 }
    return null
  }
  // a JPEG says it in its first frame header (SOF0–SOF15, which DHT, JPG and DAC are not)
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null
    const marker = b[i + 1]
    if (marker === 0xff) { i++; continue }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) }
    i += 2 + b.readUInt16BE(i + 2)
  }
  return null
}
export function rasterType(b: Buffer) {
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png'
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return 'jpeg'
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  return null
}

// A picture as the browser sends it, a data URL: its type and bytes once it is one of the three kinds, light enough and
// no larger than its place needs.
export function pictureIn(dataUrl: string, kb: number, w: number, h = w) {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl), data = Buffer.from(m && m[2].length <= Math.ceil(kb * 1024 / 3) * 4 ? m[2] : '', 'base64')
  if (!m || rasterType(data) !== m[1] || data.length > kb * 1024 || data.toString('base64') !== m[2]) return fail(422, `Upload a PNG, JPEG or WebP image up to ${kb} KB.`)
  const size = pixels(m[1], data)
  if (!size || !size.w || !size.h || size.w > w || size.h > h) return fail(422, `Upload an image of at most ${w} × ${h} pixels.`)
  return { type: `image/${m[1]}`, data }
}

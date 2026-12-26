// Small drawings the shell's screens share: a session's last minutes as bars, what is left of a plan, and the water of a
// race (race-view.js), where how far a fish has swum is how much of the work it has done.
import { LAGOON, SAND } from './ui.js'
const paint = code => text => `\x1b[${code}m${text}\x1b[0m`
const lagoon = paint(LAGOON), sand = paint(SAND), deep = paint('2;' + LAGOON), green = paint('32'), red = paint('31'), dim = paint('2')
const FISH = [`><(('>`, `>‹(('>`], LONG = 6
const BARS = '▁▂▃▄▅▆▇█'

/** What the last minutes held, a bar for each. */
export const pulseBars = pulse => (pulse ? [...pulse].map(c => (c === '0' ? deep('▁') : lagoon(BARS[Number(c)]))).join('') : '')

/** A lane as it stands: ripples drifting back, the fish over them, each with its nose where `sea.at` has it. */
export function water(sea, fish, wide, lane = 0) {
  const cells = Array.from({ length: wide }, (_, i) => (Math.sin((i + sea.tick * 0.2) * 0.9 + lane * 2) + Math.sin((i + sea.tick * 0.11) * 0.23 + lane * 4) > 1.3 ? '~' : ' ')), ink = Array(wide).fill(deep)
  for (const f of fish) {
    const nose = Math.floor(sea.at.get(f.id) ?? LONG), body = FISH[f.still ? 0 : (sea.tick >> 2) % 2]
    for (let i = 0; i < LONG; i++) {
      const x = nose - LONG + i
      if (x >= 0 && x < wide) { cells[x] = body[i]; ink[x] = f.still ? sand : lagoon }
    }
  }
  let out = '', run = '', with_ = deep
  const flush = () => { if (run) out += run.trim() ? with_(run) : run; run = '' }
  cells.forEach((c, i) => { if (ink[i] !== with_) { flush(); with_ = ink[i] } run += c })
  flush()
  return out.trimEnd()
}

/** What is left of a plan, as a short bar and its number. */
export function quotaBar(left, wide = 8) {
  const n = Math.round(Math.min(100, Math.max(0, left)) / 100 * wide), ink = left < 15 ? red : left < 50 ? sand : green
  return ink('█'.repeat(n)) + dim('░'.repeat(wide - n)) + ` ${Math.round(left)}%`
}

// What a person reads in a terminal: the brand's lagoon and sand where it shows colour, plain words anywhere else (an
// agent's tool, a pipe, NO_COLOR), so an agent reading the same output never meets an escape code.
import { fit } from './term.js'

const out = process.stdout
export const COLOR = !!out.isTTY && !process.env.NO_COLOR && process.env.TERM !== 'dumb'
export const TTY = !!out.isTTY

// The Terminal of macOS before 26 takes a colour in 24 bits for other codes: it gets the nearest of its 256.
const few = process.env.TERM_PROGRAM === 'Apple_Terminal' && Number.parseInt(process.env.TERM_PROGRAM_VERSION) < 460 && !/truecolor|24bit/i.test(process.env.COLORTERM || '')
export const LAGOON = few ? '38;5;103' : '38;2;150;135;180', SAND = few ? '38;5;179' : '38;2;217;178;106'
const paint = code => text => (COLOR ? `\x1b[${code}m${text}\x1b[0m` : String(text))
export const lagoon = paint(LAGOON), sand = paint(SAND), bold = paint('1'), dim = paint('2'), red = paint('31'), green = paint('32')

/** A link the terminal can open (OSC 8) where it shows colour; the address itself anywhere else. */
export const link = (url, text = url) => (COLOR ? `\x1b]8;;${url}\x1b\\${bold(text)}\x1b]8;;\x1b\\` : url)

/** The platform's mark in three rows of half blocks: public/brand/favicon.svg on a grid of 8 by 6. */
export const MARK = ['▀▀▀▀▀ ██', '██    ██', '██ ▄▄▄▄▄']
/** The mark with a line beside each of its rows: the head of the shell's first screen, and of what `mark` prints. */
export const markBeside = (beside = [], ink = lagoon) => MARK.map((row, i) => `  ${ink(row)}   ${beside[i] ?? ''}`.trimEnd())

/** The mark, and the word beside it. */
export const mark = (after = '') => (COLOR ? markBeside(['', `${bold(lagoon('shuimu'))}${after ? '  ' + dim(after) : ''}`]).join('\n') + '\n' : '')

export const ok = text => console.log(`${COLOR ? lagoon('✓') : '-'} ${text}`)
export const warn = text => console.log(`${COLOR ? sand('!') : '!'} ${text}`)
export const fail = text => console.log(`${COLOR ? red('✗') : 'x'} ${text}`)
export const line = text => console.log(`  ${text}`)

/** A light crossing the line while something takes its time; nothing moves where nobody watches. One line, which
 * says what is being done now (`say`); `note` puts a line above it that stays. With `steps`, each thing said is a step:
 * the line counts its seconds, and a step that is over stays above as a line of its own, so what was done reads down
 * the screen. The line is cut to the window: one that wraps would leave a copy of itself at every turn.
 * Where nobody watches (a pipe, a log) each of them is a line of its own. */
export function spinner(text, { steps = false } = {}) {
  if (!COLOR) { console.log(text); return { stop: last => { if (last) console.log(last) }, say: t => { if (t) console.log(t) }, note: t => console.log(t) } }
  const frames = ['›··', '·›·', '··›', '···']
  let i = 0, words = text, since = Date.now()
  const took = () => { const s = Math.floor((Date.now() - since) / 1000); return steps && s >= 2 ? `  ${s}s` : '' }
  const row = line => `${fit(line, Math.max(20, (out.columns || 80) - 1))}`
  const draw = () => out.write(`\r\x1b[2K${row(`${lagoon(frames[i++ % frames.length])} ${dim(words + took())}`)}`)
  const over = () => { if (steps && words) { out.write('\r\x1b[2K'); console.log(row(`${dim('✓')}   ${dim(words.replace(/…$/, '') + took())}`)) } }
  draw()
  const t = setInterval(draw, 160)
  return {
    say: t2 => { if (t2 !== words) { over(); since = Date.now() } words = t2; draw() },
    note: line => { out.write('\r\x1b[2K'); console.log(line); draw() },
    stop: last => { clearInterval(t); over(); out.write('\r\x1b[2K'); if (last) console.log(last) },
  }
}

/** A step of something long, said to the command that started this one and shows it on its own line (`shuimu update`
 * runs the new version's `login`): a line that begins with a record separator, and only where that command asked. */
export const STEP = '\x1e'
let own = null
/** Run by a version that does not ask for the steps (before 0.20.1), at a terminal: they are shown here, the same way. */
export function step(text) {
  if (process.env.SHUIMU_STEPS) return void out.write(`${STEP}${text}\n`)
  if (!COLOR) return
  if (own) return own.say(text)
  own = spinner(text, { steps: true })
  process.once('exit', () => own?.stop())
}
/** The steps are over: what is printed next starts on a line of its own. */
export const stepsOver = () => { own?.stop(); own = null }

// The `shuimu` command this repository carries (cli/), packed as npm packs it: a gzipped
// tar of package/ with package.json and the files it lists. The site hands this out
// (src/workbench.ts), so the command and the site that answers it go out together, with no file to copy to the server.
// The same files give the same bytes (sorted, fixed times and owners), so a copy packed by another process of the same
// release is the same file.
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { gzipSync } from 'node:zlib'
import { DATA, ROOT } from './db.ts'

export const CLI_DIR = join(ROOT, 'cli')

/** The files npm would pack, relative to the package: package.json, what `files` lists, and README and LICENSE. */
export function cliFiles(dir = CLI_DIR): string[] {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { files?: string[] }
  const out = new Set(['package.json'])
  const walk = (p: string) => {
    const s = statSync(p, { throwIfNoEntry: false })
    if (!s) return
    if (s.isDirectory()) for (const name of readdirSync(p)) { if (name !== 'node_modules' && name !== '.DS_Store') walk(join(p, name)) }
    else if (s.isFile()) out.add(relative(dir, p).split('\\').join('/'))
  }
  for (const f of [...(pkg.files ?? []), 'README.md', 'LICENSE']) walk(join(dir, f))
  return [...out].sort()
}

// one ustar header block: a path past 100 bytes is split into prefix (155) and name (100) at a slash
function header(path: string, size: number, mode: number): Buffer {
  const b = Buffer.alloc(512)
  let name = path, prefix = ''
  if (Buffer.byteLength(path) > 100) {
    const cut = path.lastIndexOf('/', path.length - 1)
    for (let i = cut; i > 0; i = path.lastIndexOf('/', i - 1)) {
      if (Buffer.byteLength(path.slice(i + 1)) <= 100 && Buffer.byteLength(path.slice(0, i)) <= 155) { name = path.slice(i + 1); prefix = path.slice(0, i); break }
    }
    if (!prefix) throw new Error(`cli/: a path too long to pack: ${path}`)
  }
  const put = (s: string, at: number, len: number) => { b.write(s, at, len, 'utf8') }
  const octal = (n: number, at: number, len: number) => put(n.toString(8).padStart(len - 1, '0') + '\0', at, len)
  put(name, 0, 100); octal(mode, 100, 8); octal(0, 108, 8); octal(0, 116, 8); octal(size, 124, 12)
  octal(499162500, 136, 12) // 1985-10-26, as npm stamps every entry
  b.fill(' ', 148, 156); put('0', 156, 1); put('ustar\0', 257, 6); put('00', 263, 2); put(prefix, 345, 155)
  let sum = 0
  for (const x of b) sum += x
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8)
  return b
}

/** The packed command: package/<file> for each file, executables kept so. */
export function packCli(dir = CLI_DIR): Buffer {
  const parts: Buffer[] = []
  for (const f of cliFiles(dir)) {
    const body = readFileSync(join(dir, f)), exec = (statSync(join(dir, f)).mode & 0o111) !== 0 || f.startsWith('bin/')
    parts.push(header(`package/${f}`, body.length, exec ? 0o755 : 0o644), body, Buffer.alloc((512 - body.length % 512) % 512))
  }
  parts.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(parts), { level: 9 })
}

let packed = ''
/** The packed command as a file under DATA_DIR/cli (made once a process, again if it went), named by its version and
 * content; '' when this checkout has no cli/. */
export function bundledCli(): string {
  if (packed && statSync(packed, { throwIfNoEntry: false })?.isFile()) return packed
  if (!statSync(join(CLI_DIR, 'package.json'), { throwIfNoEntry: false })) return ''
  const tgz = packCli(), version = (JSON.parse(readFileSync(join(CLI_DIR, 'package.json'), 'utf8')) as { version: string }).version
  const dir = join(DATA, 'cli'), file = join(dir, `shuimu-cli-${version}-${createHash('sha256').update(tgz).digest('hex').slice(0, 12)}.tgz`)
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) {
    mkdirSync(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, tgz)
    renameSync(tmp, file)
  }
  return packed = file
}

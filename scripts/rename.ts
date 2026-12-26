// 上游的命令、目录和环境变量叫 shoal。本站用自己的名字 shuimu，两边的命令才能同时装在一台电脑上，互不接管。
// 从上游取来的文件先跑一遍再比较或合并：node scripts/rename.ts <目录>（不给目录就是本仓库）。跑几遍结果都一样。
// 不动的：上游仓库的地址、写明出处的话（「取自 Shoal 的…」）、许可证，和本站自己写的 docs/、scripts/。
import { readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const FROM = ['src', 'channels', 'swarmforge', 'runner', 'cli', 'public', 'deploy', 'test'], TEXT = /\.(ts|js|mjs|cjs|json|md|py|sh|ps1|sql|css|html|yml|yaml|toml|txt|jxa)$/
const SKIP = /^(node_modules|\.git|art|brand|marks|clients|fonts|LICENSE.*)$/
const han = (c?: string) => !!c && /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/.test(c)

export const renamed = (s: string) => s
  .replace(/@shoalclub\/cli/g, 'shuimu-cli')
  .replace(/ ?\bShoal\b ?/g, (m, at: number, all: string) => /(取自|来自|从|比|与)$/.test(all.slice(Math.max(0, at - 2), at)) ? m
    : han(all[at - 1]) || han(all[at + m.length]) ? '水木研智' : m.replace('Shoal', 'Shuimu'))
  .replace(/(?<!ScienceGradient\/)shoal(?!\.club|club)/g, 'shuimu').replace(/SHOAL/g, 'SHUIMU').replace(/Shoal(?=[A-Z])|(?<=[a-z])Shoal/g, 'Shuimu')

function walk(dir: string, n = { files: 0 }) {
  for (const name of readdirSync(dir)) {
    if (SKIP.test(name)) continue
    const p = join(dir, name), st = statSync(p)
    if (st.isDirectory()) { walk(p, n); continue }
    if (TEXT.test(name) || !name.includes('.')) {
      const was = readFileSync(p, 'utf8'), now = renamed(was)
      if (now !== was) { writeFileSync(p, now); n.files++ }
    }
    if (/shoal/.test(name)) renameSync(p, join(dir, name.replaceAll('shoal', 'shuimu')))
  }
  return n
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = process.argv[2] ?? join(import.meta.dirname, '..')
  for (const d of FROM) if (statSync(join(root, d), { throwIfNoEntry: false })) console.log(`${d}: 改了 ${walk(join(root, d)).files} 个文件`)
}

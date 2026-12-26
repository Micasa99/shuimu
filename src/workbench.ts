import { readFileSync, statSync } from 'node:fs'
import { bundledCli } from './cli-pack.ts'
import { LOCAL } from './mail.ts'
// 平台自己发出 `shuimu` 命令：默认是本仓库 cli/ 打的包（cli-pack.ts），由 /download/shuimu-cli.tgz 给出。CLI_FILE 可以指定
// 另一个打好的包，设成空就不发，安装行改用接入套件（public/shuimu.py）。它不在任何软件源上，不按名字去取。
export const cliFile = () => {
  const file = process.env.CLI_FILE
  return file === undefined ? bundledCli() : file && statSync(file, { throwIfNoEntry: false })?.isFile() ? file : ''
}
export const cliSpec = (origin: string) => cliFile() ? `${origin}/download/shuimu-cli.tgz` : ''
/** The version of the CLI this checkout carries (cli/package.json), for prompts that need its --name / session support. */
export const cliVersion = () => {
  try { return (JSON.parse(readFileSync(new URL('../cli/package.json', import.meta.url), 'utf8')) as { version?: string }).version ?? '' } catch { return '' }
}
// A proxy cannot reach a preview on the reader's computer. Use the same host for curl and the installer it fetches.
export function localInstallHost(origin: string) {
  const host = URL.parse(origin)?.hostname ?? ''
  if (host === '[::1]') return '::1'
  return LOCAL.has(host) || /^(?:[a-z0-9-]+\.)+localhost$/.test(host) ? host : ''
}

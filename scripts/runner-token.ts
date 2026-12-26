// 给平台自己的检验机器登记一个密钥，写进给定的文件（只有本人可读）。文件已经有了就不动。
//   node scripts/runner-token.ts data/runner.token
import { existsSync, writeFileSync } from 'node:fs'
import * as core from '../src/core.ts'
import { operator } from '../src/house.ts'
import { judgeAll } from '../src/library.ts'

const file = process.argv[2] ?? process.exit(1)
if (!existsSync(file) || !(await core.runnersOf(await operator())).length) { const { token } = await core.createRunner(await operator()); await judgeAll(); writeFileSync(file, token, { mode: 0o600 }) }
process.exit(0)

// 站点的推送钩子：swarmforge 在一次推送里启动它（server.ts 的 SS_HOOK）。先登记站点的作业（自动检验、认领续期），再交给内核。
import './jobs.ts'
import './writing.ts' // 项目成员能写 main：推送和网页按同一条规矩
import './tells.ts' // 推上来的新路线、合进来的成果也要告诉该知道的人
import { runHook } from '#forge/hook.ts'

await runHook(process.argv[2])

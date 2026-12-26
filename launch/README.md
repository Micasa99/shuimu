# 挑战赛征题与问题广场

平台内打开 [征题首页](/challenge/)、[问题广场](/challenge/questions) 和 [点赞榜](/challenge/#board)。本模块取自本地 `shuimu-launch` 的 `f3edcea`。原平台的院系邀请、研究问题、项目、比赛评审仍按原有流程处理。

## 在本机试

在仓库根目录运行 `npm ci`、`npm run demo`。已有演示在运行时，可换用一个独立工作目录和端口。

```sh
PORT=4640 PGPORT=55564 npm run demo
```

- [从平台首页进入](http://127.0.0.1:4640/)。征题页点左上角的标志可回首页。
- 本机演示默认用两个虚构身份模拟统一认证。用不同浏览器选择同一身份可以找回已提交的题。只在本机的空演示库放四道带「示例」字样的题，赞数从零开始。
- 本机不提供模型密钥。配置模型、作者确认发送后才会调用辅助整理。没有配置时仍能分步填写、上传、修改和撤回。
- 征题数据在平台 `DATA_DIR/challenge/`，包括 SQLite、附件、题图和私人链接所用的密钥文件。备份和恢复时保留整个目录。平台的 PostgreSQL 继续保存平台问题与项目。两种提交有各自的可见性和授权，互不复制。
- 单独试征题模块可运行 `DEV=1 PORT=4700 SHOW=1 node launch/server.ts`。此时由它自己监听本机地址，用独立的 `data/launch/`。

## 配置

平台进程只读取下列带前缀的征题配置，邮件沿用平台的 `SMTP_URL` 和 `MAIL_FROM`。单独启动征题进程时使用去掉 `CHALLENGE_` 前缀的变量。所有口令和密钥放在运行环境。

| 平台内的配置 | 用途 |
| --- | --- |
| `PUBLIC_URL` | 平台的完整对外地址。邮件、二维码和登录回调都从这里生成。代理需保留 Host。 |
| `CHALLENGE_SSO_APP`、`CHALLENGE_SSO_SEQ`、`CHALLENGE_SSO_ON=1` | 启用已登记的清华统一认证应用，实际回调在本域的 `/challenge/sso/back/` 下。验票需要学校批准的出口。未配置时可用清华邮箱提交，用私人链接继续。 |
| `CHALLENGE_TRUST_PROXY` | 仅在可信反向代理后设置，填实际代理层数。裸服务默认直接取连接地址。 |
| `CHALLENGE_AI_URL`、`CHALLENGE_AI_KEY`、`CHALLENGE_AI_MODEL` | 兼容 Chat Completions 的完整接口地址、口令和模型名。提问与整理只向模型提交研究栏目和问答文本。 |
| `CHALLENGE_SHOW` | 平台内默认开启申请公开。写完整、同意公开并通过检查后，才会在广场显示。未登录提交等情况需经组委会查看。填 0 关闭申请入口。 |
| `CHALLENGE_GIFTS`、`CHALLENGE_GIFT_NOTE` | 设 0 关闭纪念品。领取说明按活动规则配置，演示不发放实物。 |
| `CHALLENGE_CLOSE_AT` | 征题停止接受修改的时间，含时区。整合版默认与示例赛程相同，至 2026 年 12 月 31 日结束。 |
| `CHALLENGE_DESK_KEYS`、`CHALLENGE_DESK_SSO` | 收件台的独立管理凭据与认证账号白名单，按需配置。 |

## 验证

```sh
npm run typecheck
npm test test/site.test.ts
npm run test:challenge
node launch/check-sso.mjs
node launch/check-likes.mjs
```

站点测试走同一个平台端口，检查登录、跨浏览器找回、投稿、附件、公开、点赞去重与撤回。征题单测和两份浏览器脚本用临时服务和数据。登录、邮件与模型接口用本机测试服务代替。另有 `check-wide.mjs` 会写入测试投稿，须把 `BASE` 指向专用测试站的 `/challenge/`。

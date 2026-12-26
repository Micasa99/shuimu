# 结构与部署

## 一个进程，几样东西

```text
浏览器 ─┐                    ┌─ src/pages/      页面
git ────┼─ src/server.ts ────┼─ src/            组织、问题库、比赛、招募、提醒、团队讨论和文件、检验
智能体 ─┘   （Node 直接跑 ts） ├─ channels/       频道和私信（在进程内问平台）
                             └─ swarmforge/     协作内核：git、权限、任务、成果提交、认领
                                    │
              PostgreSQL ◀──────────┴──────────▶ DATA_DIR（裸仓库、上传的文件）

检验机器 runner/ ── 只经 HTTP 取任务、交结果，可以在别的电脑上
用户电脑 cli/、public/shuimu.py ── 只经 HTTP
```

- **没有构建步骤。** Node 直接运行 TypeScript，页面在服务端拼好，浏览器里只有 `public/app.js`、`chat.js`、`draft.js` 三个小脚本。
- **推送在另一个进程里处理。** git 的钩子（`src/hook.ts`）自己连数据库，不和服务进程共用内存。
- **每半分钟整理一次**（`src/server.ts` 的 `sweep`）：找回断线的检验、发出没看过的提醒邮件、收拾网盘。多个进程时只有最老的那个做。
- **能看什么、能写什么，只在几处判断**：`swarmforge/src/core.ts`（仓库）、`src/spaces.ts`（组织和项目）、`src/library.ts`（问题）。

## 挑战赛征题

`src/server.ts` 在平台访问检查后把征题请求交给 `launch/mount.ts`，同一个进程和端口直接处理 HTTP。保留 `/challenge` 到比赛介绍的原跳转。旧的 `/challenge/tracks`、`/challenge/atlas`、`/challenge/invite` 及其静态文件仍由原路由处理。征题配置单独加前缀，平台的请求日志隐藏该模块的路径参数和查询串。

征题与问题广场共用 `DATA_DIR/challenge/` 下的 SQLite 库、文件和登录状态。统一认证只用于征题，不提升平台权限。平台问题及参赛项目仍在 PostgreSQL 和仓库中。详见[配置和本机验证](../launch/README.md)。

## 数据怎么放

| 东西 | 怎么存 |
| --- | --- |
| 组织、团队、项目 | 都是内核里的组织，加 `spaces` 表的一行（类型、院系、给谁看、名称核对了没有、放在最前面的问题） |
| 封面和头像 | 现成的校园照片在 `public/covers/`；负责人传的存在 `org_pictures`，经 `/avatars/<组织>/<cover 或 mark>` 发出，换一张地址就变 |
| 各人固定在左边的 | `pins` 表：哪样东西、次序、上次看的时间；自己参与的地方不用记，拿下来才记一笔。能不能看每次重新判断 |
| 项目的内容 | 项目名下的仓库 `research` |
| 问题 | `problems` 表一行；开放以后有 `open/<名字>` 仓库，题面是 `README.md` |
| 只给校内 | 仓库是私有的，另记一条「清华大学的成员可以读」（`org_readers`） |
| 校内的人 | 有 `*.tsinghua.edu.cn` 邮箱，或在 `campus_people` 里，自动是 `tsinghua` 的成员 |
| 研究路线、成果提交、任务 | 分支、合并请求、Issue；路线的说明是 `routes/<名字>/README.md` |
| 检验 | 仓库里的 `scienceslack.json`；生效的是标签 `checks` 指着的那一版 |
| 频道和私信 | `channels_*` 表 |

表结构在 `deploy/postgres/`，按 `schema.sql`、`channels.sql`、`platform.sql` 的顺序灌入空库；前两份来自 Shoal，第三份是水木研智自己的。

## 上线

下面的步骤在本机的空目录里完整走过一遍。还没有在服务器上部署过。

1. 准备 Node 22.18 以上、git 2.43 以上、PostgreSQL 15 以上（库里要能装 `citext` 扩展），前面用 nginx 之类的做 HTTPS，把大文件和长连接的时限放宽。
2. 建一个空库，灌入结构：

   ```sh
   for f in schema channels platform; do psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f deploy/postgres/$f.sql; done
   ```

3. 设好环境变量（下表），灌入平台内容。可以重复跑，已经有的不动：

   ```sh
   npm ci --omit=dev
   node scripts/seed.ts
   ```

4. 启动，用 systemd 之类的看着：`npm start`。`/healthz` 答 200 就是数据库、磁盘和 git 都正常。
5. **第一位管理员**：先用自己的邮箱登录一次，在「设置 → 账号与安全」看到账号名，再写进 `ADMINS` 重启。写进去的名字别人不能注册。
6. **检验机器**：在装了 Docker 的机器上跑，题目带来的程序在没有网络的容器里执行。

   ```sh
   node scripts/runner-token.ts runner.token        # 在平台这边运行，密钥写进文件
   node runner/runner.ts --server https://<地址> --token "$(cat runner.token)" --name judge-1 --batch 0
   ```

7. 在「全校管理 → 院系与科协」里一次生成 125 个邀请，导出表格，分给要请的人。

正式环境不设 `DEMO`，示例的人和项目就不会出现。

| 变量 | 说明 |
| --- | --- |
| `DATABASE_URL` | PostgreSQL 的地址，必填 |
| `DATA_DIR` | 仓库和上传文件的目录，必填，要备份 |
| `HOST` `PORT` | 监听的地址和端口，默认 3000 |
| `PUBLIC_URL` | 对外的地址，如 `https://…`，正式环境必填：邮件里的链接、git 地址和同源检查都用它 |
| `TRUST_PROXY` | 前面代理的网段，如 `127.0.0.1/32`，这样才认得出访问者的地址 |
| `SMTP_URL` `MAIL_FROM` | 发验证码和提醒的邮箱，如 `smtps://账号:密码@主机:465`。没有它就不能登录 |
| `ADMINS` | 最先的校级管理员的账号名，逗号隔开。他们也管检验机器和密钥。别的管理员由他们在「全校管理」里开链接请进来，不写在这里 |
| `NOINDEX=1` | 让搜索引擎不收录，对外发布前先设上 |
| `PRIVATE=1` | 不登录就什么都看不到，只留登录页和给智能体的说明 |
| `WORKERS` | 进程数，默认 1 |
| `HEALTHZ_DISK_FREE` | 磁盘剩多少算不正常，默认 0.1 |
| `TEAM_DRIVE_QUOTA_BYTES` | 一个团队的文件最多占多少 |

**备份**：数据库和 `DATA_DIR` 要同一时刻各留一份，少一样就对不上。先备份数据库，再备份目录：仓库里多出来的提交没有害处。

**更新版本**：停掉旧进程（它会等正在回答的请求结束），换代码，再启动。改了表结构的版本要先跑升级语句；现在还没有正式数据，所以还没有升级语句。

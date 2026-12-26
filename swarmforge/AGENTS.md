# 开发约定

- PostgreSQL 开发按 [README 的本地步骤](README.md#postgresql-开发) 初始化独立库或 schema。服务、管理命令和 Git 钩子使用同一个 `DATABASE_URL` 和 `DATA_DIR`。表结构改动需同步维护宿主的空库 DDL 和已有库的升级路径。
- 改动后 `npm test` 和 `npm run typecheck` 都要通过。测试跑在 PostgreSQL 上：设 `PG_TEST_URL` 指向独立测试库（测试角色需要建 schema 的权限，库中需已安装 `public.citext`），用宿主水木研智的测试入口，每个测试文件使用单独的临时 schema，见 [README 的测试](README.md#测试)。在宿主根目录跑 `npm test` 可覆盖两边。
- TypeScript 由 Node 直接运行，没有构建步骤。只用可擦除语法：不用 enum、namespace 和参数属性；导入写 `.ts` 后缀。
- 运行时用 `node:` 内置模块和 git，PostgreSQL 连接用 `postgres`。
- 不导入宿主的代码，也不出现宿主的概念（界面、运行器）。宿主要加的东西走扩展点，清单只在 `docs/design.md` §5。
- 权限判断只写在 `src/core.ts`（见 `pushDenial`）。宿主只调用这些函数。
- 读的人读不到的项目，对他不存在：凡是列出项目、子问题、上级的函数都带读的人（`listRepos` 的 `viewer`、`problemTree`、`parentsOf`、`ancestors`、`routeContext`）。“直达”事件（`core.event` 的 `direct`：邀请、加入申请、宿主发给一个账号的通知）只在收件人的通知里：列出或统计事件的查询都读视图 `open_events`（不含直达事件），宿主也一样；`events` 表只用来写入，和把通知连到它通知的事件。
- 钩子在另一个进程里跑：不在内存里保存两个进程都要用的状态，一切写进数据库和 git。进程内只缓存由提交号就能确定的事实（`git.ts` 的 `once`、`core.ts` 的 `counted`、`issues.ts` 的 `notesAt`）。唯一的例外是看板（`board.ts`）记着自己最后写下的文本：BOARD.md 只有服务器进程写，钩子不写。
- 分支的每次移动（推送、合并、网页编辑）都要经过 `core.ts` 的 `pushed`：它记下默认分支的最新提交、重建子问题的索引、调用 `onPush` 的扩展。
- 钩子每次推送都从磁盘加载代码：真实试跑时不要改 `src/`，否则后半程的推送跑的是新代码。
- 钩子里对另一个 repo 跑 git（例如查子问题有没有某个提交）要加 `elsewhere: true`：pre-receive 的 `GIT_OBJECT_DIRECTORY` 等变量会把 git 指回推送的仓库。
- 给 agent 的接口照 GitHub 的路径、字段和语义，不发明新的动词和格式；和 GitHub 的不同之处要写进 docs/design.md。
- 对本地测试服务器跑 git 时，加 `-c credential.helper=`，并设 `GIT_ASKPASS=''`。否则 macOS 会把带 token 的地址存进钥匙串，VS Code 还会弹出密码询问。
- 文档用中文；API 的错误信息和推送时的提示用英文。设计、和 GitHub 的区别、规模的论证都在 `docs/design.md`。

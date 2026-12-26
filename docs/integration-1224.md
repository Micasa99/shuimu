# 12 月 24 日整合说明

分支 `integrate/one-1224`，在本机 `http://127.0.0.1:4630` 运行。今天各条开发线的前端都并在这里，用同一套账号、数据库和仓库。原来的工作树和它们的数据没有改动。

## 每一块从哪来

| 页面 | 取自 | 地址 |
| --- | --- | --- |
| 白底两层侧栏、固定、图标、组织主页、四类人的首页和引导 | `shuimu-platform` 的 `org-home` 工作树（到 20:55） | `/`、`/orgs`、`/cs` |
| 问题列表的三种排法，题目页的六栏和题卡 | `ScienceSlack-shuimu-problems` | `/problems`、`/open/bridge-video/statement` |
| 写题：题面、实验室现场、检验方式三段，附件，Word 提交表，署名 | `ScienceSlack-shuimu-questions` 的 V5-2 | `/problems/new` |
| 比赛首页：四条赛道和雪山 | 同上，`landing-2.html` | `/activities/ai4s-2027` |
| 征集题目：月相、院系题卡和海报 | 同上，`landing.html` | `/activities/ai4s-2027?tab=call`、`/challenge/invite` |
| 待办优先的个人首页、17 幅年表、中期说明 | `shuimu-research` | `/?desk=journal`、`/chronicle`、`/activities/ai4s-2027/midterm` |

第一轮合并在 `integrate/shuimu-1224`（`b8871c0`，4628 端口）。这一版在它上面重新对过每条线的原页，补上了当时丢掉的部分和之后的新改动。

## 已经定了的

- 比赛用 Claude 那一版：雪山版作介绍，月相版作征题。
- 「征集题目」是「＋ 新建」里单独的一项，也能固定到左边，和比赛分开。

## 还没定的

打开[版本对比](http://127.0.0.1:4630/compare)，几处做法在同一个框里换着看，都是能点的页面。「就用这一种」只改当前浏览器，记 30 天；「复制我的选择」把结果变成一句话。

| 哪里 | 做法（默认的在前） |
| --- | --- |
| 问题列表 | 桌面、对开、一题一屏 |
| 个人首页 | 研究优先、待办优先 |
| 院系主页的封面 | 融进页面、画框、压暗 |
| 侧栏图标 | 线条选中填实、两种颜色、垫一层浅底 |
| 交流广场和招募 | 两个入口、合成一栏 |

## 没有带进来的

模拟点赞换周边、付费自动配图、运营核销，都留在原来的征题试验里。门户时期的首页和品牌手册另存在 `ScienceGradient/shuimu-frontend`。

## 对外开放之前

- 校名、校徽、院系标识和校园照片取得许可。见[产品说明](product.md)最后一张表。
- 定下比赛的正式名称、时间、赛制和奖项，现在是拟定稿。
- 配好域名、发信的邮箱、数据库，运行时不要设 `DEMO`。这样启动时没有换身份的一栏和版本对比，比赛页也不写「本机预览」。
- 已有的库先跑一遍 `deploy/postgres/platform.sql`，它可以重复执行。`npm run demo` 和 `npm run preview` 每次启动会自己跑。

## 检查

```sh
npm run typecheck
npm test
npm run preview              # 另开一个终端，再跑下面几条
PORT=4630 npm run check:frontend
BASE=http://127.0.0.1:4630/challenge/ node scripts/check-challenge.mjs
```

两份浏览器检查前面加 `WK=1` 就换成 WebKit。示例数据之外的内容不要拿来截图。

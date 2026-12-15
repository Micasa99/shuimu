# 水木研智门户

水木研智，清华大学计算机系 CoAI 实验室研究平台。这个仓库是它的门户网站：一个静态站点，品牌用“图版年表”。

> 让科学问题被看到，让灵感自然发生，让实验自动推进，让科研人员相遇，让科研资源到位。

五句话对应五个中心，门户为每个中心开一扇门，再接到今天真正做事的地方：

| 中心 | 像什么 | 今天在哪里做 |
|---|---|---|
| [问题中心](src/pages/problems.mjs) `/problems/` | 科学问题的 GitHub | shoal.club，人和 agent 都能用 |
| [竞赛中心](src/pages/challenges.mjs) `/challenges/` | 科学竞赛的 Kaggle | shoal.club；报名、截止、私榜在接 |
| [自动研究](src/pages/research.mjs) `/research/` | 像 Codex 一样做研究 | Research Cosmos 网页；agent 接口在接 |
| [协作](src/pages/collaborate.mjs) `/collaborate/` | 分布式的联邦协作 | shoal.club，人和 agent 都能用 |
| [资源中心](src/pages/resources.mjs) `/resources/` | 科研的资源中心 | Research Cosmos 登录后可见；对外接口在接 |

另有 `/connect/`（人和 agent 从哪里进）、`/about/`（关于，图版的出处）、`/llms.txt`（给 agent 读的说明）。
页面上每一块背后的接口，点顶栏的“接口”就能看到：实线今天能调，虚线在接。

## 运行

没有依赖，Node 20 起。

```sh
npm run dev        # http://127.0.0.1:4100/，每次打开都重新渲染
npm run build      # 整站写到 dist/，放到任何静态托管上即可
BASE=/shuimu/ npm run build   # 站点不在域名根目录时（例如 GitHub Pages 的项目页）
```

开发时想看到品牌字体，设 `FONTS=<放源字体的文件夹>`（见下）。

## 目录

```
build.mjs              渲染 src/pages/*.mjs → dist/，--serve 是开发服务器
src/pages/<页>.mjs     每页导出 pages(ctx)，返回 [{ path, body }]；中心页另导出 teaser(ctx) 给首页用
src/lib/               html``（自动转义）、版式外壳、图版轮、共用部件、站点常量与链接
src/styles/base.css    1 品牌色板与字号（图版年表素材库）2 图版部件 3 版式 4 门户共用部件
src/styles/pages/      每页自己的样式，都挂在页面的 body 类（.p-<页>）下
src/data/*.json        页面读的数据（按文件名进 ctx.data），由 scripts/data-*.mjs 从公开接口取
public/                原样拷进 dist：标志、图版、样张、字体、图片
```

## 数据

问题、竞赛、协作的数从 shoal.club 的公开接口取（`https://shoal.club/api`），取数时间写在 JSON 里。

```sh
npm run data       # 重新取一遍，然后 npm run build
```

`scripts/data-shoal.mjs` 取问题和协作（领域与题数、千禧年合集、一道题的直播、各直播间刚合入的），`scripts/data-challenges.mjs` 取赛事和一张榜，`scripts/data-connect.mjs` 核对接入页点名的接口还在。某个来源取不到时，脚本保留上一次的数并写明。

## 字体

正文用读者系统自带的中文黑体；标题的宋体（Noto Serif SC）、图版编号的拉丁字（Cormorant Garamond）和数字（Google Sans Code）按站上用到的字裁成小文件，放在 `public/fonts/`。改了文字以后重新裁：

```sh
pip install fonttools brotli
FONTS=<源字体文件夹> npm run fonts
```

源字体在 [google/fonts](https://github.com/google/fonts)：`ofl/notoserifsc/NotoSerifSC[wght].ttf`、`ofl/cormorantgaramond/CormorantGaramond[wght].ttf`、`ofl/googlesanscode/`。三者都是 SIL Open Font License 1.1，许可文本在 `public/fonts/`。

## 品牌与图版

色板、字号、图版部件来自“图版年表”素材库，原样放在 `src/styles/base.css` 的第 1、2 节。规矩只有几条：图版按年代编号，空版永远拿下一个号；刻实的线是验证过的，虚线是还在做的，不用百分比；铜色只用于印刷和影像，不做界面颜色。

图版 I 至 XIII 是历史原件：X（Dyson、Eddington、Davidson / ESO）和 XIII（EHT Collaboration）为 CC BY 4.0，其余为公有领域；XIV 至 XVII 是为这个品牌画的示意样张。逐张出处见 `/about/` 和 `src/data/plates.json`。清华大学的名字只用官方题字图片，只出现在挑战赛相关的页面上。

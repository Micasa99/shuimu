# 水木研智 · 清华大学科学智能平台

校园门户、挑战赛征题和「图版年表」品牌站共用一个静态构建。门户使用校内公开信息与服务链接，工作台和征题为本机体验。没有接入统一认证、实时额度或云端调度。

## 本机查看

使用 Node.js 20 以上。运行门户和静态构建无需安装依赖。

```sh
npm run dev
npm run build
npm run preview
```

开发与预览默认都使用 4100 端口，请分开运行。要发布在子目录下，构建和预览使用相同的前缀，例如 `BASE=/shuimu/ npm run build` 和 `BASE=/shuimu/ npm run preview`。只托管生成的 `dist/` 目录。

| 入口 | 用途 |
|---|---|
| [首页](http://127.0.0.1:4100/) · [云智能体](http://127.0.0.1:4100/?slide=wake) · [开普勒](http://127.0.0.1:4100/?slide=sky) · [雪景](http://127.0.0.1:4100/?cover=winter) | 查看专题、查资源、添加日历、收藏课题或撰写研究提纲 |
| [征题首页](http://127.0.0.1:4100/submit/) · [直接试写](http://127.0.0.1:4100/submit/?demo=1) · [填写示例](http://127.0.0.1:4100/submit/?demo=example) | 桌面连续写作、手机分段编辑。可下载 ZIP，静态页面不会登录或交件 |
| [工作台](http://127.0.0.1:4100/?panel=desk) · [问题目录](http://127.0.0.1:4100/?panel=directory) | 继续研究、查看本机收藏，进入公开协作项目 |
| [品牌总览](http://127.0.0.1:4100/brand/) · [手册](http://127.0.0.1:4100/manual/) | 图版年表、素材库、物料与设计依据 |

[门户与素材来源](docs/portal.md) · [复算圆柱绕流](scripts/wake/README.md) · [征题说明、离线手机文件和独立服务](submission/README.md)

### 科研配图

[素材库中的科研配图](http://127.0.0.1:4100/kit/#research)收录 12 个学科的 100 张横图。门户根据题名和学科在本机选图，题目卡片与详情共用配图。可在素材库中输入中英文题名、按学科或色彩筛选并下载。详见[素材目录与匹配规则](public/kit/graphics/research/README.md)。

[扩展素材清单与出处](docs/collections.md) · [52 张续图版](public/kit/graphics/plates-52/) · [6 张院系海报](public/kit/graphics/posters/)

## 中断后继续

首页的「发起研究」会自动暂存。刷新可回到编辑中的提纲，关闭后可从工作台继续。征题试写按校内、校外、自由试写和示例改写分开保存。在工作台的「征题试写」下可以继续，或在编辑器顶部管理草稿。

草稿只属于当前浏览器和站点。附件仅保留文件名，刷新后需重新选择。共用设备请在离开前清空草稿，重要内容请另行下载。存储受限时页面会提示。

## 目录

| 路径 | 内容 |
|---|---|
| [public/index.html](public/index.html) · [public/campus/](public/campus/) | 首页、栏目目录、交互与专题媒体 |
| [public/submit/](public/submit/) | 一套响应式编辑器，供门户、离线预览和独立服务复用 |
| [submission/](submission/) | 可选的本机收题服务和隔离测试。不会被打包进门户 |
| [`docs/`](docs/README.md) | 上下文：[水木研智](docs/shuimu.md)、[图版年表](docs/brand.md)、[物料清单](docs/applications.md)、[怎么做的](docs/making.md)、[出处与许可](docs/provenance.md)、[待定](docs/open.md) |
| [`public/manual/`](public/manual/) | 品牌手册，73 页网页版和 PDF |
| [`public/kit/`](public/kit/) | 素材库：标志、图版、半刻样张、图注、编号、版框、空版、年表、`tokens.css`。规矩在 [`kit/README.md`](public/kit/README.md) |
| [`public/print/`](public/print/) | 印刷物料 14 件：实景、平面稿、规格 |
| [`public/space/`](public/space/) | 空间、活动与周边 12 件 |
| [`public/digital/`](public/digital/) | 数字：网页示意、社交、幻灯片模板（PPTX）、邮件签名、动效、短片 |
| [`public/film/`](public/film/) | 影片《图版年表》29 秒，开场和长廊的循环 |
| `src/` | 品牌站页面：总览、素材库、上下文（`src/pages/*.mjs`），样式（`src/styles/`） |

`public/` 下的手册和三个物料文件夹是成品页面，原样放着；站点给它们加了顶栏（`site-bar.css`），宽屏上和站点自己的页面一样收进居中的一栏，约 1180 px（手册的 `manual/column.css` 是手写的，打印和 PDF 不受影响；三个物料页的 `column.css` 由 `scripts/columns.py` 生成）。

## 验证与打包

完整检查和离线打包使用 Node.js 22.18 以上。开发工具只有 Playwright 与 esbuild。

```sh
npm ci
npx playwright install chromium webkit
npm test
npm run test:submission
npm run test:portal
BROWSER=webkit npm run test:portal
npm run test:editor
BROWSER=webkit npm run test:editor
npm run test:recovery
npm run test:offline
```

需要单独发送手机试写文件时，构建后运行 `npm run offline`，取 `dist/submit/mobile.html`。浏览器测试使用本机随机端口、示例身份和模拟收件。实体手机输入法与校方系统仍需另行验证。

## 字体

改了界面文案后重新切字。需要 Python、fontTools 与 brotli。源文件来自 [Google Fonts](https://github.com/google/fonts)，放在 `FONTS` 指定的目录中。沿用品牌站的 NotoSerifSC[wght].ttf、CormorantGaramond[wght].ttf 与 GoogleSansCode-400.ttf，另将 Noto Sans SC 可变字体命名为 NotoSansSC-variable.ttf。

```sh
FONTS=<源字体目录> npm run fonts:ui  # 门户与征题共用的中文字体
FONTS=<源字体目录> npm run fonts     # 品牌站及拉丁字和数字
```

## 规矩

用素材库里的文件，不要重画标志、不要自己写图注。图版的顺序就是年代，空版永远拿下一个号码。铜色只在印刷和影像里。清华大学的名字只用官方题字图片，只上挑战赛物料，不用校徽。一页的规矩见 [`docs/brand.md`](docs/brand.md)，每一条的图解见手册。

历史图版 I–XIII 为公有领域或 CC BY 4.0（X、XIII，必须署名），出处见 [`docs/provenance.md`](docs/provenance.md)。字体都是 SIL Open Font License 1.1。

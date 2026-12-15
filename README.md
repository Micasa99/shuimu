# 水木研智 · 图版年表

水木研智，清华大学的科学智能（AI for Science）平台。这个仓库放它的品牌「图版年表」：品牌手册、素材库、印刷与空间物料、数字物料、影片，和用这套品牌时要知道的上下文。水木研智的门户前端以后另行设计，在那之前，这里的站点就是品牌本身的展示。

> 每一次发现，最后都成了一张编号的图版。水木研智接着往下排：人和人工智能一起做的研究是刻到一半的样张，验证过的成果编号入表，最后一张留给下一次发现。
> **科学发现的年表，在这里续写。**

## 在哪里

| 路径 | 是什么 |
|---|---|
| [`docs/`](docs/README.md) | 上下文：[水木研智](docs/shuimu.md)、[图版年表](docs/brand.md)、[物料清单](docs/applications.md)、[怎么做的](docs/making.md)、[出处与许可](docs/provenance.md)、[待定](docs/open.md) |
| [`public/manual/`](public/manual/) | 品牌手册，73 页网页版和 PDF |
| [`public/kit/`](public/kit/) | 素材库 v1.4：标志、图版、半刻样张、图注、编号、版框、空版、年表、`tokens.css`。规矩在 [`kit/README.md`](public/kit/README.md) |
| [`public/print/`](public/print/) | 印刷物料 14 件：实景、平面稿、规格 |
| [`public/space/`](public/space/) | 空间、活动与周边 12 件 |
| [`public/digital/`](public/digital/) | 数字：网页示意、社交、幻灯片模板（PPTX）、邮件签名、动效、短片 |
| [`public/film/`](public/film/) | 影片《图版年表》29 秒，开场和长廊的循环 |
| `src/` | 站点自己的页面：总览、素材库、上下文（`src/pages/*.mjs`），样式（`src/styles/`） |

`public/` 下的手册和三个物料文件夹是成品页面，原样放着；站点给它们加了顶栏（`site-bar.css`），宽屏上和站点自己的页面一样收进居中的一栏，约 1180 px（手册的 `manual/column.css` 是手写的，打印和 PDF 不受影响；三个物料页的 `column.css` 由 `scripts/columns.py` 生成）。

## 看和改

只要 Node 20 以上，没有依赖：

```sh
npm run dev        # http://127.0.0.1:4100 ，每次打开都重新渲染
npm run build      # 生成 dist/
BASE=/shuimu/ npm run build   # 放在子路径下，比如 GitHub Pages
```

网页上的宋体、罗马数字和等宽字只带用到的字。改了站点自己页面上的文字以后重切一次（要 Python 的 fontTools 和 brotli，字体源文件从 Google Fonts 取）：

```sh
FONTS=<放源字体的文件夹> npm run fonts
```

## 规矩

用素材库里的文件，不要重画标志、不要自己写图注。图版的顺序就是年代，空版永远拿下一个号码。铜色只在印刷和影像里。清华大学的名字只用官方题字图片，只上挑战赛物料，不用校徽。一页的规矩见 [`docs/brand.md`](docs/brand.md)，每一条的图解见手册。

历史图版 I–XIII 为公有领域或 CC BY 4.0（X、XIII，必须署名），出处见 [`docs/provenance.md`](docs/provenance.md)。字体都是 SIL Open Font License 1.1。

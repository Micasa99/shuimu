# 字体 · Fonts

全部是 SIL OFL 1.1，可以嵌入、子集化、商用。源文件从 Google Fonts 取（[github.com/google/fonts](https://github.com/google/fonts) 的 `ofl/` 下），代码字体在本文件夹的 `fonts/`。

| 用在哪 | 字体 | 字重 | 文件 | tokens.css |
|---|---|---|---|---|
| 大标题、主张、证书上的名字 | Noto Serif SC | **300** | `ofl/notoserifsc/NotoSerifSC[wght].ttf` | `--font-display` |
| 长文正文（印刷） | Noto Serif SC | 400 | 同上 | `--font-display` |
| 小标题、字标 | Noto Serif SC | 500 | 同上 | `--font-display` |
| 图版号（罗马数字）、拉丁大写、英文标题 | Cormorant Garamond | **600** | `ofl/cormorantgaramond/CormorantGaramond[wght].ttf` | `--font-latin` |
| 界面、图注、表格、正文（屏幕） | Noto Sans SC | 400 / 500 | `ofl/notosanssc/NotoSansSC[wght].ttf` | `--font-ui` |
| 年份、编号、数据、代码 | Google Sans Code | 400 | `kit/fonts/GoogleSansCode-400.ttf`（合成用）、`kit/fonts/google-sans-code-latin-400-normal.woff2`（网页） | `--font-data` |

- 只用这四家、这几档字重。不加粗宋体，不用斜体中文，不给罗马数字换字体。
- 中文大标题：字距 +0.02 至 +0.05 em，行距 1.2 至 1.35。拉丁大写：字距 +0.17 em。图版号：字距 +0.04 em。
- 中文和拉丁字母、数字之间空一格；标点用全角；破折号用“——”。
- 竖排只用 Noto Serif SC，字与字之间 +0.16 em；阿拉伯数字改写成汉字，拉丁字母不进竖排。
- 已经描成曲线、可以直接放的：`logo/*`、`graphics/numerals/`、`graphics/captions/`、`graphics/frames/`。标志里的字永远用文件，不要重新打字。

网页子集（每页只带用到的字）：

```sh
python3 -m fontTools.varLib.instancer "NotoSerifSC[wght].ttf" wght=300 -o serif-300.ttf
pyftsubset serif-300.ttf --text-file=used.txt --flavor=woff2 --layout-features='*' --output-file=serif-300.woff2
```


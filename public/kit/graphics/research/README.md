# 水木研智 · 科研配图

本目录包含 100 张独立横图。每张均为 1720 × 800 WebP，适合「问题与协作」卡片。素材由 OpenAI 内置图像生成工具依据用户提供的科研卡片样式分别生成，细线刻画配暖白纸底，分淡彩与设色两类。它们用于主题示意，不宜据图读取观测数据、推导结论或判断进度。文件名前缀是素材检索号，与品牌图版年表独立。

## 选图与试配

运行本地站点后打开 `/kit/#research`。可输入中英文题名、关键词或素材编号，按学科和色彩筛选，点击插图打开大图，或点「下载」。未填写搜索条件时，先显示每学科一幅精选。

- [catalog.js](catalog.js) 是页面和门户共享的目录。每项包含唯一的 `id`、学科、标题、色彩、适合手机裁切的主体位置、中文和英文关键词。图片名为 `<id>.webp`。
- [match.js](match.js) 在本地比较题名、主题、标签、简介和学科，不向外部服务发送题目。题名权重最高，同一字段只计最具体的一个短语，机器学习等通用方法词降权。命中同分时根据内容稳定排序。只有学科信息时先用该学科代表图，完全没有线索时使用抽象的摆线图。
- 现有卡片读 `name`、`topic`、`by`、`note` 和 `seed`。新题也可提供 `title`、`discipline`、`tags`、`description` 等字段。无须填写历史图版编号。题目要指定某张图时，把已存在的素材 ID 填入 `illustration`。未知 ID 退回自动匹配，外部地址不会被当成配图。
- 卡片和普通详情使用同一选择。带专门演示视频的详情保留视频。图片放在窄屏容器内时按 `focus` 对齐，减少主体被切掉的情况。

## 接入其他页面

```js
import { illustrationFor, artworkURL, recommend } from './match.js';

const problem = { title: '跨海台风路径预测', discipline: '大气科学', tags: ['机器学习'] };
const art = illustrationFor(problem);
const src = artworkURL(art);
const candidates = recommend(problem).slice(0, 3);
```

扩充时，把新的 WebP 文件放在此目录，同步补齐目录条目与关键词。本地可从仓库根目录运行 `node --test test/illustrations.test.mjs` 核对文件、分类和代表题目。

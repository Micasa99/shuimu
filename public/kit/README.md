# 水木研智 · 图版年表 — kit

一句话：每一次发现都成了一张编号的图版；水木研智接着往下排，最后一张空着。
主张：**科学发现的年表，在这里续写。** Discovery, continued.

## 标志 `logo/`
- 标志「空版」：四张图版围着一张空的，从左边逆时针，一张比一张窄（每张是上一张的 0.8）。**不要重画，不要旋转，不要在空版里放东西。**
- 用哪个：默认 `lockup-horizontal`；要英文用 `lockup-bilingual`；居中的封面、证书用 `lockup-stacked`；书脊、道旗、立牌用 `lockup-vertical`。
- 颜色：紫色（无后缀，#4C3F60）放浅底；`-reverse` 放深底；`-black` 单色印刷；`-copper` 只给烫铜、专色。没有第五种。
- 净空 = 标志边长的 1/4，四边都留。最小：横版 24 px 高 / 7 mm；双语版 40 px / 12 mm；单独标志 32 px / 7 mm；小标志 16 px / 3 mm。
- **24 px 和更小，换小标志**：`mark-small`（16 的倍数）、`mark-small-24`。96 px 以上可用带刻痕的 `mark-display`。
- `lockup-tsinghua`（浅）/ `-reverse`（深）只用在挑战赛的物料上。清华大学四个字是官方题字图片（嵌在 `lockup-tsinghua.svg` / `-reverse.svg` 里），不重打、不改色、不裁、不放进我们的字标；通用周边不放。
- `favicon.svg` 自带底色，深浅标签栏都看得见。
- 动起来用 `mark-animated.svg`、`lockup-animated.svg`（各有 `-reverse`）：一刀刻一圈，左 480 ms、下 390、右 310、上 250，字标最后浮现，全长 1.14 秒，只播一次。做视频时照这几个时间和 `cubic-bezier(.2,0,0,1)`，不要另编一套。

## 图版 `graphics/plates/`
- `plate-01.jpg` … `plate-18.jpg`：仓库里是 1600 px 方图（300 dpi 印 13.5 cm）；网页用 `900/`。印刷原尺寸 2400 px 不在仓库里（见 docs/making.md）。名称、年份、画法、出处、许可都在 `sequence.json`，图注从这里取，不要自己写。
- **顺序就是年代，不能打乱，不能抽掉中间一张却保留编号。** 可以取连续的一段。
- I–XIII 是历史图版；XIV–XVII 是刻到一半的样张，画的是一类问题，不是成果，旁边写一次“示意”；XVIII 是空版。
- **第 X 张现在是 1919 年日食底版**（海德堡藏本扫描，24 000 px）。暗淡蓝点已经撤下；地出是 XI，脚印是 XII，黑洞是 XIII。
- 署名必须带的两张：X `F. W. Dyson, A. S. Eddington & C. Davidson / ESO, CC BY 4.0`；XIII `EHT Collaboration, CC BY 4.0`。成组使用时在同一版面底部写一行：
  `图版 I–XIII 为历史原件；X：Dyson, Eddington & Davidson / ESO，XIII：EHT Collaboration，均为 CC BY 4.0；XIV–XVII 为示意。`
- IV 换成了日本国立国会图书馆藏本的原页扫描（v1.3），和其余各张一样可以放大。
- 所有线刻图版都印在同一张纸（#F4F1EA）上：放在纸色底上时可以不要框，图会和纸连在一起。放在白底或照片上时加 1 px / 0.25 pt 的银浅线。

## 图版框、编号、图注
- `graphics/frames/`：`frame-plain`（图＋图注）、`frame-platemark`（带压痕），`-night` 是深底。图的位置是透明的，把图垫在下面。
- 图注的写法固定：**编号　年份**（同一行，编号 Cormorant 600，年份 Google Sans Code），下一行是名字；画法靠右。单张大图版的名字用宋体，成组的小图注用黑体。18 张的图注都已描好：`graphics/captions/`。
- 编号用罗马数字大写，`graphics/numerals/roman-01…30.svg`（`currentColor`，按高度缩放）。
- **空版永远拿下一个号码。** 征榜阶段空版是 XVIII；发榜以后十道赛题排 XVIII–XXVII，空版退到 XXVIII。一个号码只给一张图版，用过不收回。
- 网页直接用 `graphics/plate.css`。

## 半刻样张（进行中的工作）
- 刻好的线 = 验证过的：实线，墨，粗细随刻刀变化。还在做的 = 引线：细虚线，银中 #ABA59A（0.5 pt，4/4）。再往外是空的纸。
- 只许一层淡彩 #B9C8CF，只铺在刻好的部分，边缘在刻线前收住。
- 刻好的部分在左下，空的部分在右上（和标志里空版的方向一致）。**不用百分比进度条、不用对号图标代替线。**
- 一张图版分五态（版画里每改一次版叫一态）：第一态只起了头，第三态是刻到一半，第五态刻完。画面上用五态表示进度；界面里直接写哪几条结论验证过，不说百分之几。
- **矢量样张 `graphics/proofs/`**（v1.1）：八张，线都是算出来的，放多大都清楚。`proof-<名>.svg` 刻到一半，`-night.svg` 深底，`states/proof-<名>-1…5.svg` 五态。名称和编号在 `index.json`：
  `transit` XIV 恒星前的影子 · `street` XV 圆柱后的涡街 · `sphere` XVII 球面上的一圈线 · `lattice` XVIII 晶格里的空位 · `tree` XIX 谁和谁更近 · `isobars` XX 明天的气压 · `attractor` XXI 不重复的一条路 · `waves` XXII 两道缝后的条纹。
  后五张给发榜以后的赛题卡、赛题页做示意；正式赛题公布前，凡是当赛题用都写“示意”。要别的进度，用生成脚本 `proofs.py` 的 `make(名, 0…1)`（不在仓库里，见 docs/making.md）。
- SVG 里三层有类名：`.cut` 刻线、`.guide` 引线、`.wash` 淡彩，内联后可以分开上色或做动画。刻在铜上、压凹、激光雕只用 `.cut`。
- 网页里一条结论一道短线：刻好的是实线，没刻的是虚线，见 `plate.css` 的 `.cuts`。

## 空版 `graphics/empty-plate/`
- 压出来的边，里面什么都不印。照片 `plates/plate-18.jpg`（压痕是横的，四周是纸）；矢量 `empty-plate.svg`、带主张的 `empty-plate-caption.svg`；`platemark-relief.png` 是透明的光影层，盖在任何纸的照片上就是压痕；`empty-cell.svg` 是表格里留着的格子。
- 每一组图版的最后一格都留着空版。获奖成果挂上去以后，再往后留一格。

## 年表成品 `graphics/chronology/`
`strip-18x1`（横条，长墙、腰封、屏幕）· `grid-6x3`（海报、幻灯、桌面）· `grid-9x2`（横幅）· `grid-3x6`（竖版、道旗、手机）· `row-last-six`（从黑洞到空版）；前两种有 `-night` 深底。JPG，纸色底，图注已排好。要别的排法，用生成脚本 `graphics.py` 的 `chronology(文件名, 列数, 单格像素)`（不在仓库里）。

## 颜色
品牌色是紫 #4C3F60，和 Research Cosmos 同一个紫。它只上三处：标志、一屏一个主按钮、至多一行点睛的字（`--accent`，比如标题的第二行）；不做底色，不写正文。深底上标志反白，主按钮用夜墨，点睛的字换成 #B8A9D1。

墨、纸、银做九成，墨写正文和标题；铜只在印刷和影像里出现，界面里不用；淡彩只在图版里。状态色只给产品界面。数值和角色见 `tokens.css`。

## 文案
清华大学科学智能平台 / AI for Science Platform, Tsinghua University。带日期或奖项的物料写一次“示意，以正式通知为准”。

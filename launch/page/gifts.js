// 赞够了送什么。两种赞分开算：网站的赞自动数，够一档送一样；朋友圈的赞网站数不到，凭截图领。
// 几个赞、送什么、图都只在这里改；清空 gifts、把 moments 设成 null，就不送、页面也不提。想一下子全关掉，在 challenge.env 里写 GIFTS=0。
// 图取自《赛事视觉与物料设计手册》，是设计稿。kind 管另外两张图：prize-<kind> 是挂在绳上的，view-<kind> 是点开看的大图。领取的时间地点写在 challenge.env 的 GIFT_NOTE 里。
// 要知道的一条规矩：微信《外部链接内容管理规范》2.1.2 把“用奖品诱导分享、集赞”算作违规，处理办法是限制链接在微信里打开。真碰上了，先关掉这里再去申诉。
export const gifts = [
  { at: 10, name: '贴纸一套', kind: 'stickers', pic: 'gift-stickers.webp' },
  { at: 20, name: '月面徽章', kind: 'pin', pic: 'gift-pin.webp' },
  { at: 50, name: '月面\u00a0T\u00a0恤', kind: 'tshirt', pic: 'gift-tshirt.webp' }
]
export const moments = { at: 20, name: '图版卡一套', kind: 'cards', pic: 'gift-cards.webp' }
// 发朋友圈的文案，配题卡那张图。去掉一句、换个说法都在这里
export const caption = ({ title, until }) => `这一次，换我出题：${title}

让 1% 的灵感有所回报，让 99% 的探索有人同行。
清华“水木研智”科学智能挑战赛正在征题，好问题也有奖，${until}截止。
扫题卡上的码，给这道题点个赞，也写下你的。`

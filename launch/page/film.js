// 赛制这一段：征榜、发榜、揭榜、开榜。文字只写在这里，两套拍法共用：a 是铜版，d 是静态长卷。?film=d 可以直接看后者。
// 一套拍法就是一个 film-x.js：export default (host, { acts, prizes }) => 往 host 里放一段“钉住一屏、跟着滚动走”的场景。
// 关掉动态效果、没有 WebGL、画布丢了，都退回 film-d 的静态长卷。
import { $, closed, el, lastDay, site } from './kit.js'
import { moving } from './stage.js'

export const acts = [
  { key: 'call', name: '征榜', when: closed() ? '已经截止' : `现在，到 ${lastDay}`, say: `${site.open ? '校内外一起' : '全校师生'}出题，汇聚科研一线的真实难题。`, you: '从一句话写起，截止以前随时回来补。' },
  { key: 'post', name: '发榜', when: '1 月 17 日以前，分批', say: '学术委员会遴选，分批次发布问题榜单。', you: '你的题选中了，会先找你确认题面和署名。' },
  { key: 'take', name: '揭榜', when: '1 月 20 日至 26 日', say: '1 至 6 人自由组队，借助 AI 跨学科攻关。', you: '你可以讲题、答疑，也可以只看结果。' },
  { key: 'open', name: '开榜', when: '1 月底，2 月初', say: '分赛道评审，表彰优秀出题人和攻关团队。', you: '解没解决，按你写的办法检验。' }]
export const prizes = [['特等奖', 30000], ['一等奖', 20000], ['二等奖', 10000], ['三等奖', 5000]]
export const fine = '奖金为拟设，奖牌为设计示意，以赛事通知为准。'

// 不想看动画的人，四步先列在前面，也能直接去下一段
const host = $('.film'); host.before(el('div', { className: 'sheet path-in' }, el('ol', {}, ...acts.map(a => el('li', {}, el('b', { textContent: a.name }), el('span', { textContent: a.when })))), el('button', { type: 'button', className: 'link', textContent: '跳过，看大家的题', onclick: () => import('./main.js').then(m => m.goTo($('#wall'))) })))
const want = new URLSearchParams(location.search).get('film') || 'a'
const gl = () => { try { return !!document.createElement('canvas').getContext('webgl2') } catch { return false } }
const pick = want === 'a' && moving() && gl() ? 'a' : 'd'
host.dataset.film = pick
export const ready = import(`./film-${pick}.js`).catch(e => { console.error(e); host.dataset.film = 'd'; return import('./film-d.js') }).then(m => m.default(host, { acts, prizes, fine }))

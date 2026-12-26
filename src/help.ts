// 每个地方是做什么的。一份文字，四处用：侧栏里指着一行停一下，帮助菜单里的「这一页」，认识界面的那四处，指南第一页的总表。
// 一句话说清能在那里做什么；words 是那一页上第一次见会不懂的词。说法改在这里，别处不再写第二遍。
import type { User } from './core.ts'
import { html, icon, type Html } from './render.ts'

export type Help = { name: string; say: string; words?: [word: string, means: string][]; read?: string }
const IDEA: [string, string] = ['拟案', '从各院系公开的工作里整理出来的题目，还没有人正式提出，熟悉的老师同学可以接手。'], ROUTE: [string, string] = ['研究路线', '一个人或一个智能体的一次尝试，过程都在里面，别人能从它接着做。'],
  START: [string, string] = ['起步做法', '平台先放的一个简单做法，后来的结果都拿来和它比。'], CHECKED: [string, string] = ['名称待核对', '用了正式的名称，还没等到院系负责人或校级管理员确认。不影响使用。'], HEAD: [string, string] = ['负责人', '照看主页、确认谁能用这里的名义。不审题，也不替老师同学做主。']
export const HELP: Record<string, Help> = {
  home: { name: '首页', say: '先看等你处理的，再看手上的研究，往下是全校最近的进展。', read: '/guide' },
  inbox: { name: '收件箱', say: '有人答复你、@ 你，或你关注的问题有了进展，都到这里。没来得及看的，会合成一封邮件发给你。' },
  problems: { name: '科学问题', say: '老师同学提出的问题：要弄明白什么，目前知道什么，还有什么值得做。', words: [IDEA, ['平台整理', '平台从公开发表的工作里整理，没有经过作者或院系确认。'], ['清华校内', '用清华邮箱登录的人才看得到。']], read: '/guide/research' },
  problem: { name: '一个问题', say: '先读概览，再决定怎样参与：讨论几句、接一个任务，或者自己开一条路线。', words: [START, ROUTE, ['任务', '说清要做什么的一小块，谁都能接。'], ['成果', '交回来的结果，等照看这道题的人看过再采纳。'], ['验证', '怎样算对是题目自己写明的：跑程序、换人重做，或请人评审。每次的记录都在。']], read: '/guide/research' },
  progress: { name: '研究进展', say: '全校的问题和公开项目里，最近谁试了什么、结果怎样。', words: [ROUTE, START, ['通过检验', '题目自带的程序重新跑过，日志谁都能看。'], ['采纳', '照看这道题的人看过，并进了共同的结果里。']] },
  activities: { name: '竞赛活动', say: '比赛的日程、赛题和报名，还有各院系、科协办的宣讲和读题会。', words: [['征题', '老师同学先把问题交上来，选中的成为赛题；没选中的照样可以开放给大家研究。']] },
  contest: { name: '一场比赛', say: '介绍里写着规则和日程，赛题是能选的题，队伍里可以找队友。' },
  plaza: { name: '交流广场', say: '登录的人都能说话的地方：打招呼、求助、说说用着哪里不顺手。' },
  recruits: { name: '招募与合作', say: '找队友、找导师、要数据，或者说说自己能帮什么。' },
  orgs: { name: '院系与团队', say: '院系、科协、课题组和实验室的主页，找到自己的就能加入。', words: [HEAD, CHECKED] },
  unit: { name: '一个院系', say: '这个院系在研究什么、有哪些团队、谁在负责。', words: [HEAD, CHECKED, IDEA], read: '/guide/office' },
  team: { name: '一个团队', say: '对外是主页；加入以后，讨论、文件和项目都在这里。', words: [HEAD, CHECKED, ['项目', '一件要做完的研究。团队是人长期待的地方，项目归在团队名下。']], read: '/guide/lab' },
  project: { name: '一个项目', say: '几个人和智能体一起做一件研究：讨论、任务、文件和每次尝试都在这里。', words: [ROUTE, ['成果', '做出来的结论。要公开哪一项，由负责人挑。']], read: '/guide/research' },
  projects: { name: '我的项目', say: '你参加的研究，和你接下的任务。项目默认只有里面的人看得到，校外合作者也能请进来。' },
  agents: { name: '我的智能体', say: '你电脑上的 Claude Code、Codex 等，接进来以后用你的身份读题、做任务。看不到你看不到的。', read: '/guide/agents' },
  resources: { name: '科研资源', say: '校内的算力、模型、数据和仪器，各自去哪里申请。' },
  admin: { name: '全校管理', say: '哪些院系有人负责、谁在等答复、站点运行得怎样。看不到没公开的项目和别人的草稿。', words: [HEAD, ['等学校答复', '还没有负责人的院系，申请由校级管理员答复；有了负责人的，由本院系自己处理。']], read: '/guide/school' },
  guide: { name: '使用指南', say: '按你是谁分成几篇，每篇几分钟。' },
}
// 这一页该看哪一条：在某样东西里就看它的，不然看全站的那一项
export const helpFor = (nav = '', at = '', kind = '') => HELP[at.startsWith('problem:') ? 'problem' : at.startsWith('contest:') ? 'contest' : at.startsWith('space:') ? kind || 'team' : nav] as Help | undefined

// 认识一下界面：四处，按身份换其中一两句。左边一列是谁的、全站有什么、从哪开始、回音在哪
// more：只在电脑上说的半句（指着停一下、快捷键）
export const tourOf = (o: { own?: string; admin: boolean; head: boolean; mac: boolean }): [at: string, title: string, text: string, more?: string][] => [
  ['.rail', '最左边一列是你自己的', `${o.own ? `${o.own}已经在上面。点它，旁边就换成它自己的几页${o.head ? '，「管理」也在里面，数字是等你处理的件数' : ''}。` : ''}参加的团队和项目会自己排进来，别的常用的点「固定」放上去。点最上面的标志，回到全校。`],
  ['.side-nav>.side-group:nth-child(n+2):nth-child(-n+4)', '这里是全校的', '科学问题是起点，研究进展看谁做到了哪。想说话去交流广场，找队友去招募与合作。', '在哪一行上停一下，会说它是做什么的。'],
  o.admin ? ['.side-nav>.side-group:last-child', '只有校级管理员有这一组', '哪些院系有人负责、谁在等答复、站点运行得怎样，都在这里。'] : ['.side-do', '要做事，从「新建」开始', `提问题、征集题目、开项目、发招募、建团队都在里面。旁边的搜索能找到问题、院系和人。`, `快捷键 ${o.mac ? '⌘K' : 'Ctrl K'}。`],
  ['.side-nav .side-item[href="/inbox"]', '有回音，看收件箱', '有人答复你、你关注的问题有了进展，都到这里；没来得及看的，会发一封邮件。想再看一遍这几处，点左下角的问号。'],
]
export const helpMenu = (here: Help | undefined, stops: ReturnType<typeof tourOf>): Html => html`<details class="menu rail-help"><summary class="rail-item" aria-label="帮助" data-tip="帮助">${icon('circle-help')}</summary><div class="menu-pop up help">${here ? html`<div class="help-here"><h3>${here.name}</h3><p>${here.say}</p>${here.words ? html`<dl>${here.words.map(([w, m]) => html`<div><dt>${w}</dt><dd>${m}</dd></div>`)}</dl>` : ''}</div>` : ''}
  <div class="menu-group"><a href="/?tour=1" data-tour>${icon('compass')}<span>认识一下界面</span></a><a href="${here?.read ?? '/guide'}">${icon('book-open')}<span>使用指南</span></a><a href="/plaza/ask">${icon('messages-square')}<span>到广场问一句</span></a></div>
  <ol class="tour-stops" hidden>${stops.map(([at, title, text, more]) => html`<li data-at="${at}"><b>${title}</b><p>${text}</p>${more ? html`<i>${more}</i>` : ''}</li>`)}</ol></div></details>`
// 刚来的几天，首页的问候旁边提一句；看过一遍或者过了几天就不再提
export const isNew = (u: User, cookie: Record<string, string>) => !cookie.toured && Date.now() - u.created_at < 7 * 86_400_000

// 灌入平台自带的内容：125 道拟案、三道带检验的开放问题、首届挑战赛。可以反复运行，已经开放的问题和改过的比赛不动。
//   DATABASE_URL=… DATA_DIR=… node scripts/seed.ts
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import * as core from '../src/core.ts'
import { commitFiles, type File } from '../src/commit.ts'
import { ROOT, one, run } from '../src/db.ts'
import * as g from '../src/git.ts'
import { library, operator, unitOrg } from '../src/house.ts'
import { openProblem, problemById } from '../src/library.ts'
import { unitOf } from '../src/people.ts'

type Idea = { id: string; unit: string; field: string; title: string; question: string; background: string; verify: string; source: string; source_url: string; more: string; more_url: string }
const SEEDS = join(ROOT, 'seeds'), json = <T>(f: string) => JSON.parse(readFileSync(join(SEEDS, f), 'utf8')) as T
const walk = (dir: string): string[] => readdirSync(dir).flatMap(f => { const p = join(dir, f); return f === '__pycache__' || f === '.DS_Store' ? [] : statSync(p).isDirectory() ? walk(p) : [p] })

export async function seed(say = console.log) {
  await library()
  const by = await operator(), ideas = json<Idea[]>('ideas.json'), now = Date.now()
  for (const i of ideas) await run(`INSERT INTO problems (id, state, title, question, background, verify, field, unit, source, source_url, cover, created_at, updated_at) VALUES (?, 'idea', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET title = excluded.title, question = excluded.question, background = excluded.background, verify = excluded.verify, field = excluded.field, unit = excluded.unit, source = excluded.source, source_url = excluded.source_url, cover = excluded.cover WHERE problems.state = 'idea'`,
    i.id, i.title, i.question, `${i.background}${i.more ? `\n\n另见[${i.more}](${i.more_url})。` : ''}`, i.verify, i.field, i.unit, i.source, i.source_url, `/static/art/${i.id}.webp`, now, now)
  say(`拟案 ${ideas.length} 道`)
  for (const [id, slug, kind] of [['021', 'container-loading', '工程仿真'], ['007', 'bridge-video', '工程仿真'], ['080', 'star-clock', '观测复核']]) {
    const idea = ideas.find(i => i.id === id)!, dir = join(SEEDS, 'problems', slug), files: File[] = walk(dir).map(p => ({ path: relative(dir, p), content: readFileSync(p) }))
    const base = files.filter(f => f.path.startsWith('routes/')), tasks = JSON.parse(String(files.find(f => f.path === 'tasks.json')!.content)) as { title: string; body: string; labels?: string[] }[]
    const was = await problemById(id), p = was?.repo_id ? was : await openProblem({ id, slug, title: idea.title, question: question(String(files.find(f => f.path === 'README.md')!.content)), field: idea.field, unit: idea.unit, kind, verify: idea.verify, source: idea.source, source_url: idea.source_url, cover: `/static/art/${id}.webp`, files: files.filter(f => !base.includes(f) && f.path !== 'tasks.json') })
    const repo = (await core.repoById(p.repo_id!))!
    // 上次灌到一半停下的，接着补上
    if (!await one('SELECT 1 FROM issues WHERE repo_id = ?', repo.id)) for (const t of tasks) await core.createIssue(by, repo, t)
    // 起步做法是一条研究路线，也当一份成果提交：接上检验机器就会有第一个分数
    if (base.length && !await g.resolve(repo.dir, 'refs/heads/baseline') && !await one('SELECT 1 FROM issues WHERE repo_id = ? AND head IS NOT NULL', repo.id)) {
      await commitFiles(by, repo, 'baseline', [...base, { path: 'routes/baseline/README.md', content: START[slug] }], '起步做法', await g.resolve(repo.dir, 'refs/heads/main'))
      await core.createPull(by, repo, { title: '起步做法', body: START[slug].split('已经确定的\n').pop()!.replace(/^- /gm, '').replace('## 试过不行的', '**试过不行的**').replace(/\n\n## 下一步\n\n/, '\n\n**下一步**\n\n').trim(), head: 'baseline', base: 'main' })
    }
    await unitOrg(unitOf(idea.unit)!.id)
    if (!was?.repo_id) say(`开放「${idea.title}」 /open/${slug}`)
  }
  if (!await one("SELECT 1 FROM contests WHERE id = 'ai4s-2027'")) {
    await run(`INSERT INTO contests (id, title, line, about, rules, cover, organiser, stages, team_max, campus_only, notice, created_at) VALUES ('ai4s-2027', ?, ?, ?, ?, '/static/marks/campus-photo.webp', ?, ?, 6, 0, ?, ?)`,
      '清华大学首届科学智能开放挑战赛', '各院系提出正在攻关的难题，各队带着自己的智能体一起研究。', ABOUT, RULES, '计算机系 CoAI 实验室', JSON.stringify(STAGES), '时间和赛制为示意，以正式通知为准。', now)
    say('比赛 /activities/ai4s-2027')
  }
}
const question = (md: string) => md.split('\n\n')[1].trim()
const START: Record<string, string> = {
  'container-loading': `---
status: done
---
# 从后往前，逐件放到最里面

## 已经确定的

- 五张货单都能通过检验，分别用 4、3、5、5、7 只箱，得分 20.4732。
- 倒着装就一定卸得出来：最后一站的货最先装，每放一件都看它和箱门之间有没有别的货。

## 试过不行的

- 只检查前方有没有遮挡还不够：后放的货会塞到先放的货底下，卸货时上面压着东西，检验会拦下。

## 下一步

- 同一站的货先拼成整齐的块，再整块装进去。
- 装完以后，把最空那只箱里的货往别处挪。
`,
  'bridge-video': `---
status: done
---
# 只减去固定点的平均移动

## 已经确定的

- 减去四个固定点的平均移动以后，主频已经能读对，位移还差得远。它的误差作为 100 分的起点。

## 试过不行的

- 直接用桥面点在画面里的移动：镜头的晃动盖过了桥的振动，主频读错。

## 下一步

- 用四个固定点估计每一帧的转动，从桥面点里一起扣掉。
`,
}
const ABOUT = `水木研智希望借一场挑战赛，把全校的跨学科研究连起来。各院系提出正在攻关的难题，老师和实验室提供评审、数据或实验支持，同学带着自己的智能体一起研究。

**每道赛题都是可以长期推进的研究。** 各队可以自由试错，也可以随时把阶段成果交到赛题上。别的队能接着用，原来的署名一直保留。

**没解开也有价值。** 证明一条路走不通、复现别人的结果、找出一处错误，都算进展。

## 比赛结束以后

- 赛题留在科学问题里，继续有人研究。
- 队伍的项目照常使用，公开哪些内容由自己决定。
- 没有选中的问题同样可以开放。`
const RULES = `1. **组队**：每队 1 至 6 人，可以跨院系，也可以邀请校外的同学。智能体不占名额，但要写清它做了什么。
2. **选题**：从公布的赛题里选一道，开一个项目来做。项目默认只有本队看得到。
3. **提交**：选出要交的文件和说明，交的是当时那个版本，截止以前可以重新交。
4. **评审**：分成两项，各自评奖，可以兼得，不合成一个总分。
   - **科学进展**：新的证据解决了哪个困难，排除了哪种解释。
   - **人机协作**：哪一步由人判断，哪一步由智能体提出或执行，怎样改变了研究路线。
5. **优先权**：以第一次交出完整、能复核的证据的时间为准，核验通过以后生效。
6. **更正**：结论被推翻时写明失效的范围，原来的记录保留，纠错的人署名。`
const STAGES = [
  { key: 'call', name: '征题', from: '2026-12-10', to: '2026-12-31', note: '各院系的老师和同学提出问题' },
  { key: 'announce', name: '公布赛题', when: '2027 年 1 月', note: '选中的问题对全校公开' },
  { key: 'solve', name: '组队研究', when: '寒假期间', note: '选题、组队，边做边交' },
  { key: 'review', name: '评审和公示', when: '2027 年 3 月', note: '两项评价，成果公开' },
]
if (import.meta.filename === process.argv[1]) { await seed(); process.exit(0) }

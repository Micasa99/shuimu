-- 水木研智自己的表：校内身份与院系归属、组织与项目、科学问题、招募、活动、成果、比赛。
-- 学校、院系、团队、项目都是内核里的一个组织（users.kind = 'org'），这里记它是哪一种、谁看得到、怎么进。

-- 校内身份：邮箱是清华域名的自动算（src/people.ts），其余由管理员登记在这里。
CREATE TABLE IF NOT EXISTS campus_people (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  by_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
);
-- 院系归属：一个人可以有几个。unit 是 src/units.json 里的编号。
CREATE TABLE IF NOT EXISTS affiliations (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  unit TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, unit)
);
CREATE INDEX IF NOT EXISTS affiliations_unit ON affiliations (unit);

-- 组织。清华大学是最上一级，校内的人都在里面；院系是第二级；科协、课题组、实验室是团队；项目可以挂在任何一级，也可以谁都不挂。
-- 团队属于哪个院系只看 unit，院系有没有负责人都不影响它。
CREATE TABLE IF NOT EXISTS spaces (
  org_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('school', 'unit', 'team', 'project')),
  form TEXT NOT NULL DEFAULT '',                 -- 团队的形式：学生科协、课题组、实验室…
  title TEXT NOT NULL,
  line TEXT NOT NULL DEFAULT '',                 -- 一句话介绍
  about TEXT NOT NULL DEFAULT '',                -- 详细介绍，Markdown
  unit TEXT NOT NULL DEFAULT '',                 -- 所在院系（src/units.json 的 id）
  parent_id BIGINT REFERENCES users(id) ON DELETE SET NULL, -- 项目归哪个组织
  sees TEXT NOT NULL DEFAULT 'members' CHECK (sees IN ('members', 'team', 'campus', 'public')),
  door TEXT NOT NULL DEFAULT 'ask' CHECK (door IN ('campus', 'ask', 'invite')), -- 校内的人直接进、先申请、只能邀请
  contact TEXT NOT NULL DEFAULT '',              -- 对外写的联系方式
  link TEXT NOT NULL DEFAULT '',                 -- 官网
  cover TEXT NOT NULL DEFAULT '',                -- 主页的封面：图的地址
  mark TEXT NOT NULL DEFAULT '',                 -- 组织的头像：图的地址，空着用 public/marks 里的标志或名称的头一个字
  pin TEXT NOT NULL DEFAULT '',                  -- 放在主页最前面的问题
  repo_id BIGINT REFERENCES repos(id) ON DELETE SET NULL,   -- 项目的主仓库
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'done', 'archived')),
  certified_at BIGINT,                           -- 名称核对过：团队由所在院系或平台核对；院系和学校一直算核对过
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  CHECK (kind = 'project' OR parent_id IS NULL)
);
ALTER TABLE spaces ADD COLUMN IF NOT EXISTS mark TEXT NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS pin TEXT NOT NULL DEFAULT ''; -- 在这之前建的库
CREATE UNIQUE INDEX IF NOT EXISTS spaces_unit ON spaces (unit) WHERE kind = 'unit';
CREATE INDEX IF NOT EXISTS spaces_parent ON spaces (parent_id);
-- 负责人传上来的封面和头像。地址里带着时间，换一张就是新地址。
CREATE TABLE IF NOT EXISTS org_pictures (
  org_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  what TEXT NOT NULL CHECK (what IN ('cover', 'mark')),
  type TEXT NOT NULL,
  data BYTEA NOT NULL,
  PRIMARY KEY (org_id, what)
);
-- 侧栏最左边那一列，各人自己的一份：item 是 space:<短名>、problem:<编号>、contest:<编号>、agent:<名字>、plaza。
-- kept 是 0：我参与的地方本来自己就在，被我拿下来了。pos 是我排的次序。
CREATE TABLE IF NOT EXISTS pins (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  kept INTEGER NOT NULL DEFAULT 1,
  pos INTEGER NOT NULL DEFAULT 0,
  seen BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, item)
);
-- 职责：谁以什么身份代表这个组织。邮箱只证明是校内的人；能代表组织，靠平台或现任负责人点名。
CREATE TABLE IF NOT EXISTS duties (
  org_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  duty TEXT NOT NULL,                            -- 教务、科研秘书、主席、导师…
  by_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (org_id, user_id)
);
-- 点名邀请一位负责人，或请一位还没来过的人做成员：链接只给这一个人，用一次。
CREATE TABLE IF NOT EXISTS passes (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,                            -- 组织的短名；还没建的，接受时照 unit、form、title 建
  unit TEXT NOT NULL DEFAULT '',
  form TEXT NOT NULL DEFAULT '',                 -- 空着是院系本身
  title TEXT NOT NULL,
  to_name TEXT NOT NULL DEFAULT '',              -- 怎么称呼收到链接的人
  duty TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'member')),
  by_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  opened_at BIGINT,
  used_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  used_at BIGINT
);
ALTER TABLE passes ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'member')); -- 在这之前建的库
CREATE INDEX IF NOT EXISTS passes_name ON passes (name);
-- 没人邀请、自己来说「我负责这里」的：由平台或现任负责人答复。
CREATE TABLE IF NOT EXISTS duty_asks (
  name TEXT NOT NULL,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  duty TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  PRIMARY KEY (name, user_id)
);

-- 科学问题。开放以后，内容（题面、资料、检验、路线、成果）都在它的仓库里；这里记目录要用的几样，和开放之前的草稿。
CREATE TABLE IF NOT EXISTS problems (
  id TEXT PRIMARY KEY,
  repo_id BIGINT UNIQUE REFERENCES repos(id) ON DELETE SET NULL,
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('idea', 'draft', 'open', 'closed')), -- idea 是平台从公开论文整理的拟案
  sees TEXT NOT NULL DEFAULT 'public' CHECK (sees IN ('campus', 'public')),                 -- 开放以后谁看得到，由提出的人选
  title TEXT NOT NULL,
  question TEXT NOT NULL DEFAULT '',             -- 一句话题面
  background TEXT NOT NULL DEFAULT '',           -- 现在知道什么
  materials TEXT NOT NULL DEFAULT '',            -- 有什么资料、数据、实验条件
  verify TEXT NOT NULL DEFAULT '',               -- 怎样算有进展，怎么检验
  field TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT '',                 -- 检验的方式
  unit TEXT NOT NULL DEFAULT '',
  asker_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  org_id BIGINT REFERENCES users(id) ON DELETE SET NULL,    -- 以哪个组织的名义；它的人也能一起写
  org_ok_by BIGINT REFERENCES users(id) ON DELETE SET NULL, -- 这个组织的负责人确认过。没确认之前只署提出者自己的名字，不耽误开放
  org_ok_at BIGINT,
  idea TEXT REFERENCES problems(id) ON DELETE SET NULL,     -- 从哪个拟案改来
  pen TEXT,                                      -- 请人一起写的链接
  link TEXT,                                     -- 从哪条征题链接来
  source TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  cover TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  opened_at BIGINT,
  CHECK (state IN ('idea', 'draft') OR repo_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS problems_unit ON problems (unit);
CREATE INDEX IF NOT EXISTS problems_asker ON problems (asker_id);
CREATE TABLE IF NOT EXISTS problem_writers (     -- 凭链接来一起写题的人
  problem TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (problem, user_id)
);
CREATE TABLE IF NOT EXISTS problem_follows (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  problem TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, problem)
);
-- 项目在做哪些问题
CREATE TABLE IF NOT EXISTS project_problems (
  org_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  problem TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (org_id, problem)
);
CREATE INDEX IF NOT EXISTS project_problems_problem ON project_problems (problem);

-- 组织办的活动：宣讲、组会、新人营、报告会
CREATE TABLE IF NOT EXISTS meets (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  org_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  starts_at BIGINT NOT NULL,
  ends_at BIGINT,
  sees TEXT NOT NULL DEFAULT 'public' CHECK (sees IN ('members', 'campus', 'public')),
  seats INTEGER NOT NULL DEFAULT 0,              -- 0 是不限
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  cancelled_at BIGINT
);
CREATE INDEX IF NOT EXISTS meets_at ON meets (starts_at);
CREATE TABLE IF NOT EXISTS meet_people (
  meet_id BIGINT NOT NULL REFERENCES meets(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (meet_id, user_id)
);

CREATE TABLE IF NOT EXISTS recruits (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  author_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('project', 'contest', 'mentor', 'verify', 'skill')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  wants TEXT NOT NULL DEFAULT '',                -- 要什么样的人，逗号分开
  org_id BIGINT REFERENCES users(id) ON DELETE SET NULL,    -- 替哪个团队或项目招；通过申请就加进去
  problem TEXT REFERENCES problems(id) ON DELETE SET NULL,
  contest TEXT,
  message_id BIGINT,                             -- 从广场的哪条消息来
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'closed')),
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS recruits_state ON recruits (state, id DESC);
CREATE TABLE IF NOT EXISTS recruit_applications (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  recruit_id BIGINT NOT NULL REFERENCES recruits(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'accepted', 'declined', 'withdrawn')),
  decided_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  decided_at BIGINT,
  UNIQUE (recruit_id, user_id)
);

-- 成果发布：从项目里挑出结论、证据、复现材料和贡献归属，公开成一页；对着一个开放问题的，同时在它的仓库里开一个成果提交。
CREATE TABLE IF NOT EXISTS outcomes (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  org_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repo_id BIGINT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  sha TEXT NOT NULL,                             -- 钉住的版本
  title TEXT NOT NULL,
  claim TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '',
  reproduce TEXT NOT NULL DEFAULT '',
  credits TEXT NOT NULL DEFAULT '[]',            -- [{name, role}]
  files TEXT NOT NULL DEFAULT '[]',              -- 一起公开的文件路径
  problem TEXT REFERENCES problems(id) ON DELETE SET NULL,
  pull INTEGER,                                  -- 在问题仓库里的成果提交编号
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  withdrawn_at BIGINT
);
CREATE INDEX IF NOT EXISTS outcomes_problem ON outcomes (problem);
CREATE INDEX IF NOT EXISTS outcomes_org ON outcomes (org_id);

CREATE TABLE IF NOT EXISTS contests (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  line TEXT NOT NULL DEFAULT '',
  about TEXT NOT NULL DEFAULT '',
  rules TEXT NOT NULL DEFAULT '',
  cover TEXT NOT NULL DEFAULT '',
  organiser TEXT NOT NULL DEFAULT '',
  stages TEXT NOT NULL DEFAULT '[]',             -- [{key, name, from, to, note}]，日期是 YYYY-MM-DD
  team_max INTEGER NOT NULL DEFAULT 6,
  campus_only SMALLINT NOT NULL DEFAULT 1,
  notice TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS contest_staff (
  contest TEXT NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('organiser', 'reviewer')),
  PRIMARY KEY (contest, user_id, role)
);
-- 参加比赛的问题：提出的人送来（sent），主办方选为赛题（chosen）或请他再改改（returned）。没选上的照样能开放、有人做。
CREATE TABLE IF NOT EXISTS contest_problems (
  contest TEXT NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  problem TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'sent' CHECK (state IN ('sent', 'chosen', 'returned', 'passed')),
  note TEXT NOT NULL DEFAULT '',
  sent_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  decided_at BIGINT,
  PRIMARY KEY (contest, problem)
);
ALTER TABLE contest_problems ADD COLUMN IF NOT EXISTS form TEXT NOT NULL DEFAULT ''; -- 报名时的署名、授权和联系方式（JSON），只给写题的人和主办方；在这之前建的库也补上
-- 组织转发出去的征题链接。name 空着是通用的一条；写了就是单给某位老师或某个课题组的，好看出谁还没回音。
CREATE TABLE IF NOT EXISTS call_links (
  code TEXT PRIMARY KEY,
  org_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contest TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  opened_at BIGINT,
  UNIQUE (org_id, contest, name)
);
-- 参赛队伍：一个项目报名一道赛题。交卷钉住当时的版本，之后项目照常往前走。
CREATE TABLE IF NOT EXISTS contest_entries (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  contest TEXT NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  org_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  problem TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  sha TEXT,
  answers TEXT NOT NULL DEFAULT '{}',            -- {known, evidence, reproduce, credits, next}
  submitted_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  submitted_at BIGINT,
  public SMALLINT NOT NULL DEFAULT 0,            -- 队伍同意公开交卷内容
  award TEXT NOT NULL DEFAULT '',
  UNIQUE (contest, org_id)
);
CREATE TABLE IF NOT EXISTS contest_reviews (
  entry_id BIGINT NOT NULL REFERENCES contest_entries(id) ON DELETE CASCADE,
  reviewer_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('science', 'method')), -- 科学进展、人机协作创新，分开评
  score SMALLINT NOT NULL CHECK (score BETWEEN 1 AND 5),
  body TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (entry_id, reviewer_id, kind)
);

-- 平台给一个人的提醒：申请、结果、邀请、要点头的事。内核自己的提醒（@、评审、检验）在 notifications。
CREATE TABLE IF NOT EXISTS tells (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  text TEXT NOT NULL,
  href TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  seen SMALLINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS tells_user ON tells (user_id, seen, id);
-- 没来得及看的消息合成邮件：上次什么时候发的，这个人是不是关掉了
CREATE TABLE IF NOT EXISTS digests (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  sent_at BIGINT NOT NULL DEFAULT 0,
  off SMALLINT NOT NULL DEFAULT 0
);

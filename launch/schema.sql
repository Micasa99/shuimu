-- 征题站的库（SQLite）。八张表：题、每一版的内容、附件、配图、要发的信、真题的赞、拟题示例的赞、走到哪一步的计数。
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;      -- 答「收到了」之前，内容已经落盘
PRAGMA busy_timeout = 5000;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS entries (
  no       INTEGER PRIMARY KEY AUTOINCREMENT,   -- 题号，撤回了也不再用
  idem     TEXT NOT NULL UNIQUE,                -- 浏览器起草时生成；断网重试、连点两下都落在同一题
  state    TEXT NOT NULL DEFAULT 'in' CHECK (state IN ('in', 'out')),   -- out：出题人撤回，内容已删
  email    TEXT NOT NULL,
  email_ok INTEGER,                             -- 点过确认信的时间；没点过为空
  version  INTEGER NOT NULL DEFAULT 1,          -- 现在算数的是第几版
  u        TEXT NOT NULL DEFAULT '',            -- 从哪个院系的链接或海报来，三位编号；不等于出题人的院系
  src      TEXT NOT NULL DEFAULT '',            -- 渠道：p 海报、g 转发、w 公众号……
  mark     TEXT NOT NULL DEFAULT '',            -- 组委会的标记和备注
  note     TEXT NOT NULL DEFAULT '',
  made_at  INTEGER NOT NULL,                    -- 毫秒
  at       INTEGER NOT NULL,
  wall     INTEGER,                             -- 出题人点了“挂出去”的时间；卡面的小图在 DATA_DIR/wall/<题号>.jpg
  hung     INTEGER                              -- 组委会看过、同意挂出来的时间。两样都有才出现在首页的画廊里
  -- 后来补的列，旧库启动时自动加上：via 是看了哪道题的题卡来的（题号）；given 是网站的赞送的纪念品已经发到几个赞那一档；moments 是凭朋友圈截图领走那一份的时间
  -- mark_by、mark_at 是谁、什么时候标的，mark_seen 是他当时看的那份清单几点取的；shut、why 是组委会没挂（或者拿下来）的时间和原因，原因出题人看得到
  -- sso 是交题时（或者后来记到名下时）登录的那个人的学号、工号，不一定是出题人
);
CREATE INDEX IF NOT EXISTS entries_email ON entries(email);

CREATE TABLE IF NOT EXISTS versions (           -- 每改一次多一行，旧的不动
  no   INTEGER NOT NULL REFERENCES entries(no),
  v    INTEGER NOT NULL,
  at   INTEGER NOT NULL,
  form TEXT NOT NULL,                           -- JSON，栏目见 page/form.js，和提交表 V5-2 一一对应
  PRIMARY KEY (no, v)
);

CREATE TABLE IF NOT EXISTS files (              -- 附件的清单；文件本身在 DATA_DIR/files/<id>
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  no   INTEGER NOT NULL REFERENCES entries(no),
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  got  INTEGER NOT NULL DEFAULT 0,              -- 已经收到多少字节；等于 size 才算传完
  sha  TEXT NOT NULL DEFAULT '',                -- 传完时算的 SHA-256
  at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS files_no ON files(no);

CREATE TABLE IF NOT EXISTS pics (               -- 写在各栏里的图，跟着题面；文件在 DATA_DIR/pics/<id>。页面上先压小、去掉拍摄信息再送来
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  no    INTEGER NOT NULL REFERENCES entries(no),
  field TEXT NOT NULL,                          -- 跟着哪一栏：problem tried data goal method
  w     INTEGER NOT NULL,
  h     INTEGER NOT NULL,
  size  INTEGER NOT NULL,
  say   TEXT NOT NULL DEFAULT '',               -- 图说
  ok    INTEGER,                                -- 组委会看过、可以公开的时间；空着的只有本人和组委会看得到
  at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pics_no ON pics(no);

CREATE TABLE IF NOT EXISTS art (                -- 配图的任务，一次一行；图在 DATA_DIR/art/<id>。没有画好的，页面就用月亮
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  no      INTEGER NOT NULL REFERENCES entries(no),
  title   TEXT NOT NULL,                        -- 发给图像服务的只有这两样
  domain  TEXT NOT NULL DEFAULT '',
  state   TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'making', 'ready', 'failed', 'off')),   -- off：组委会撤下了
  tries   INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  made_at INTEGER NOT NULL,
  done_at INTEGER,
  error   TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS art_no ON art(no, id);

CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);            -- 看板的设置：push 推文发出的时间，since 从什么时候开始算
CREATE TABLE IF NOT EXISTS outs (sig TEXT PRIMARY KEY, until INTEGER NOT NULL);       -- 退出过的清华登录：cookie 就算被人抄走，退出以后也进不来。只存验证码那一截，过期就删

CREATE TABLE IF NOT EXISTS mail (               -- 和题目在同一个事务里写入；邮箱没配好时先排着，配好后补发
  id      INTEGER PRIMARY KEY,
  no      INTEGER NOT NULL REFERENCES entries(no),
  to_addr TEXT NOT NULL,
  subject TEXT NOT NULL,
  body    TEXT NOT NULL,
  tries   INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  sent_at INTEGER,
  error   TEXT NOT NULL DEFAULT '',
  made_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mail_due ON mail(next_at) WHERE sent_at IS NULL;

CREATE TABLE IF NOT EXISTS replies (            -- 组委会给出题人留的话，收件台里的人写，值守程序（duty/）也写。撤回题目时一起删
  id   INTEGER PRIMARY KEY,
  no   INTEGER NOT NULL REFERENCES entries(no),
  at   INTEGER NOT NULL,
  who  TEXT NOT NULL,                           -- 收件台里的名字，值守程序是「小助手」；出题人只看到「组委会」或「AI 助手」
  text TEXT NOT NULL,                           -- 纯文本，换行分段
  kind TEXT NOT NULL DEFAULT '',                -- held 现在没有公开、怎么改，ask 问能不能公开：都只说当时的情形，改好了、放出去了就不再给出题人看
  seen INTEGER                                  -- 出题人头一次看到的时间
);
CREATE INDEX IF NOT EXISTS replies_no ON replies(no);

CREATE TABLE IF NOT EXISTS likes (              -- 赞，一台设备对一道题只算一个。只有算过的短码，认不出人
  no  INTEGER NOT NULL REFERENCES entries(no),
  who TEXT NOT NULL,                            -- 设备；登录了的是人，以 s: 开头
  net TEXT NOT NULL,                            -- 当天的网络（前八位）加机型（后四位），用来限量
  at  INTEGER NOT NULL,
  PRIMARY KEY (no, who)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS unit_likes (         -- 院系拟题示例的赞，各栏和上面一样；示例不在 entries 里，所以另放
  n   TEXT NOT NULL,                            -- 单位编号，三位，和海报一致
  who TEXT NOT NULL,
  net TEXT NOT NULL,
  at  INTEGER NOT NULL,
  PRIMARY KEY (n, who)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS events (             -- 匿名计数和收件台操作记录；不放姓名、邮箱、题目内容
  id   INTEGER PRIMARY KEY,
  at   INTEGER NOT NULL,
  sid  TEXT NOT NULL,                           -- 这一次打开页面的随机号，关掉就没了
  name TEXT NOT NULL,                           -- view scene write step last sent error …；收件台的以 desk_ 开头
  n    INTEGER,
  note TEXT NOT NULL DEFAULT '',
  u    TEXT NOT NULL DEFAULT '',
  src  TEXT NOT NULL DEFAULT '',
  dev  TEXT NOT NULL DEFAULT '',                -- wx-ios wx-android ios android pc
  rel  TEXT NOT NULL DEFAULT '',                -- 页面版本
  who  TEXT NOT NULL DEFAULT '',                -- 当天的盐、地址、机型算出来的短码，只够数当天有几个人；盐每天换、旧的扔掉，隔天对不上，也推不回地址
  kind TEXT NOT NULL DEFAULT ''                 -- own 自己人（登录过收件台的设备），bot 机器人；看板默认都不算
);
CREATE INDEX IF NOT EXISTS events_name ON events(name, at);

CREATE TABLE IF NOT EXISTS shares (             -- 谁同意过把清华身份带到哪个站，勾了哪几样。who 是给那个站的编号，看不出学号。提供记录要留三年，收回只记时间，不删
  who    TEXT NOT NULL,
  client TEXT NOT NULL,
  what   TEXT NOT NULL,                         -- name department email 里勾了的，空格隔开
  at     INTEGER NOT NULL,
  off    INTEGER,                               -- 本人收回的时间；再去会重新问
  PRIMARY KEY (who, client, at)
) WITHOUT ROWID;

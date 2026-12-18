// 公开机构页与校内服务目录，2026-12-18 整理。随条目保留原文链接。
// source 是说明来源，url 是可访问的目的地。没有统一身份或预约代理。
export const resources = [
  {
    id:'cluster', name:'高性能计算平台', type:'算力与环境', by:'高性能计算中心', icon:'chip',
    brief:'并行计算、数值模拟与大内存作业', tags:'CPU GPU 算力申请 超算 集群 高性能计算平台',
    note:'先确认作业的并行方式、预计核时和内存需求，再向计算中心咨询开户。申请材料、计费方式和集群使用要求见中心指南。',
    url:'https://hpcc.cs.tsinghua.edu.cn/sjzn/zhsqzn.htm', action:'查看开户指南',
    source:'https://hpcc.cs.tsinghua.edu.cn/lxwm.htm', secondary:'联系计算中心'
  },
  {
    id:'credits', name:'清华专属算力券', type:'模型与工具', by:'清华大学', icon:'model',
    brief:'校内大模型服务与 API 密钥', tags:'模型 接入 算力券 领券 科研 token 大语言模型 DeepSeek 推理 WorkBuddy',
    note:'在清华专属算力券页面用学校统一身份认证登录。领取后可在原平台查看模型、额度和 API 密钥。具体可领范围以该平台显示为准。',
    url:'https://easycompute.cs.tsinghua.edu.cn/', action:'前往领券',
    source:'https://edu.cs.tsinghua.edu.cn/cca/classes/14/easycompute/', secondary:'模型接入教程'
  },
  {
    id:'cmfd', name:'中国区域地面气象驱动数据集', type:'数据与文献', by:'地球系统科学系等', icon:'data',
    brief:'CMFD 2.0 · 气温、气压、降水等要素', tags:'气候 天气 地学 水文 数据集',
    note:'CMFD 2.0 收录 1951 至 2020 年的气象数据，时间间隔为 3 小时，网格分辨率为 0.1°。进入发布页可查看各变量和数据下载地址。',
    url:'https://www.dess.tsinghua.edu.cn/info/1108/6505.htm',action:'查看数据发布页'
  },
  {
    id:'instrument', name:'大型仪器共享服务平台', type:'仪器与实验', by:'清华大学', icon:'scope',
    brief:'仪器检索、机时预约与送样测试', tags:'仪器预约 预约仪器 设备 实验 测试 电镜',
    note:'按仪器名或测试需求检索机组。首次使用时，请核对培训、上机与送样条件，再到仪器平台预约。具体时段以仪器平台为准。',
    url:'https://yqgx.tsinghua.edu.cn/',action:'查找并预约仪器',
    source:'https://ac.tsinghua.edu.cn/info/1029/1284.htm',secondary:'校内使用说明'
  },
  {
    id:'nightlight', name:'中国区域夜间灯光数据集', type:'数据与文献', by:'地球系统科学系', icon:'data',
    brief:'EVAL · 1986 至 2024 年夜间灯光重建', tags:'深度学习 遥感 地学 城市 数据集',
    note:'研究团队用深度学习重建长时间序列夜间灯光数据，可用于研究城市空间变化。下载与引用方式见国家青藏高原科学数据中心。',
    url:'https://data.tpdc.ac.cn/zh-hans/data/10.11888/HumanNat.tpdc.302930',action:'获取数据',source:'https://www.dess.tsinghua.edu.cn/info/1108/6823.htm',secondary:'研究介绍'
  },
  {
    id:'library',name:'图书馆数据库导航',type:'数据与文献',by:'图书馆',icon:'explore',
    brief:'按学科、资源类型或名称检索', tags:'文献 论文 数据库 图书馆 检索',
    note:'从数据库导航查找订购资源。部分全文需要校园网或校外访问服务，开放资源可另从 OpenSign 检索。',
    url:'https://ecollection.lib.tsinghua.edu.cn/databasenav',action:'打开数据库导航',
    source:'https://opensign.lib.tsinghua.edu.cn/',secondary:'查找开放资源'
  },
  {
    id:'science',name:'科学与工程计算公共平台',type:'算力与环境',by:'信息国家研究中心',icon:'chip',
    brief:'工程计算、统计学习与存储',tags:'高性能计算 计算环境 CPU GPU',
    note:'可在平台介绍中查阅硬件、运行环境和应用支持信息，使用范围以中心说明为准。',
    url:'https://www.bnrist.tsinghua.edu.cn/ptfw/llwtxxxy.htm',action:'了解计算环境'
  },
  {
    id:'stats', name:'统计系高性能计算平台',type:'算力与环境',by:'统计与数据科学系',icon:'chip',
    brief:'统计计算与大规模数据分析', tags:'CPU GPU 数据分析 服务器',
    note:'适用于统计系师生及与本系教师有科研合作的学生。申请步骤和表格见院系说明。',
    url:'https://www.stat.tsinghua.edu.cn/kxyj/ptjs/jspt.htm',action:'查看申请条件'
  },
  {
    id:'assistant',name:'图书馆 AI 导航助手',type:'模型与工具',by:'图书馆',icon:'agent',
    brief:'查找文献与图书馆服务',tags:'检索 AI 助手 问答',
    note:'从图书馆网站查找 AI 导航助手，咨询文献获取、资源使用与图书馆服务。',
    url:'https://lib.tsinghua.edu.cn/',action:'前往图书馆',source:'https://lib.tsinghua.edu.cn/info/1073/7366.htm',secondary:'查看助手介绍'
  },
  {
    id:'sigs',name:'深圳研究生院仪器共享平台',type:'仪器与实验',by:'深圳国际研究生院',icon:'scope',
    brief:'深圳校区的仪器检索与培训',tags:'设备 仪器预约 机时 送样',
    note:'查找深圳国际研究生院共享仪器、培训安排和开放平台。预约时请在院内服务平台确认权限和使用条件。',
    url:'https://dygx.sigs.tsinghua.edu.cn/app',action:'查看深圳校区仪器'
  },
  {
    id:'guide',name:'人工智能通识教育红皮书',type:'模型与工具',by:'计算机系',icon:'explore',
    brief:'了解人工智能方法与学科应用',tags:'学习 课程 入门 人工智能',
    note:'从基础方法到应用场景，按研究领域了解人工智能的常见问题与方法。',url:'https://aige.cs.tsinghua.edu.cn/redbook/',action:'浏览在线手册'
  }
]

export const events=[
  {id:'health',date:'12-21',start:'15:00',place:'图书馆老馆第一阅览室',name:'AI 未来会如何影响我们的健康',speaker:'刘洋',by:'智能产业研究院等',
    url:'https://www.rwxy.tsinghua.edu.cn/info/1162/10425.htm',note:'「学在清华·真人图书馆」系列讲座。对 AI 与医疗健康交叉研究感兴趣的师生可查看现场参与和直播方式。'},
  {id:'omics',date:'12-22',start:'17:05',end:'18:40',place:'求真书院 Shuimo-LG014',name:'组学与健康研究中的统计与计算方法',by:'丘成桐数学科学中心',
    url:'https://ymsc.tsinghua.edu.cn/info/1050/5328.htm',note:'秋季课程的最后一个排课日。课程涉及组学数据预处理、降维、机器学习与多组学分析，具体上课安排请查阅课程原页。'},
  {id:'systems',date:'12-23',start:'10:00',end:'11:30',place:'百川楼 312A 会议室',name:'从人到智能体，重新思考数据系统的易用性',speaker:'Zhengjie Miao',by:'计算机系',
    url:'https://www.cs.tsinghua.edu.cn/info/1089/7440.htm',note:'计算机系学术报告，讨论数据系统的使用者从人扩展到智能体之后，系统设计面临的新问题。'},
  {id:'seminar',date:'12-25',start:'16:00',end:'17:00',place:'双清综合楼 C548',name:'测量误差下主成分空间的稀疏回归',speaker:'周乐',by:'丘成桐数学科学中心',
    url:'https://ymsc.tsinghua.edu.cn/info/1053/3996.htm',note:'统计研讨班，讨论如何在测量误差条件下进行基于秩的稀疏回归。'}
]


export const news=[
  {id:'museum',date:'12-17',type:'通知公告',by:'科学博物馆',name:'科博文化周 · AI 时代的知识与创造',
    note:'科学史、哲学、工程与艺术领域的学者将从各自的工作出发，讨论如何判断 AI 参与创造的成果是否可信。报名方式见科学博物馆公告。',url:'https://tsm.tsinghua.edu.cn/?p=17354',img:'./space/shots/corridor.jpg'},
  {id:'dbtalk',date:'12-16',type:'通知公告',by:'计算机系',name:'当智能体成为数据系统的使用者',
    note:'12 月 23 日，Zhengjie Miao 将在百川楼讨论面向智能体的数据系统。',url:events[2].url,related:'systems'},
  {id:'physical',date:'12-15',type:'学术观点',by:'清华新闻网',name:'从数字空间走向物理世界，AI 面临哪些难题？',
    note:'孙茂松从数据的表示、反馈和验证出发，讨论具身智能的研究难点。',url:'https://www.tsinghua.edu.cn/info/1182/129920.htm'},
  {id:'callnews',date:'12-10',type:'通知公告',by:'挑战赛筹备组',name:'首届科学智能开放挑战赛面向全校征集科研问题',related:'contest',
    note:'欢迎各院系师生和课题组介绍研究背景、现有条件和检验方式。征题日期与赛制为示意，以正式通知为准。'},
  {id:'protein',date:'12-09',type:'科研进展',by:'药学院',name:'自动化平台对比 18 种蛋白质邻近标记技术',
    note:'药学院秦为课题组与合作者比较了不同场景下的邻近标记方法，为研究蛋白质相互作用提供选择依据。',url:'https://www.sps.tsinghua.edu.cn/info/1043/2794.htm'},
  {id:'lithium',date:'11-04',type:'科研进展',by:'化工系',name:'用人工智能筛选含锂量更低的固态电解质',
    note:'化工系张强团队与合作者探索如何兼顾低锂含量与离子传输性能，缩小候选材料的筛选范围。',url:'https://www.tsinghua.edu.cn/info/1175/129100.htm'},
  {id:'chem',date:'11-03',type:'学术观点',by:'化工系',name:'从催化剂到聚合物，回顾机器学习参与材料研发的十年',
    note:'化工系王笑楠梳理了机器学习在化工材料研发中的应用与挑战。',url:'https://www.chemeng.tsinghua.edu.cn/info/1073/3143.htm'},
  {id:'dielectric',date:'10-15',type:'科研进展',by:'材料学院',name:'材料学院团队用机器学习设计微型电容介电材料',
    note:'研究人员把材料知识和机器学习结合，用有限样本筛选出值得实验验证的候选材料。',url:'https://www.tsinghua.edu.cn/info/1175/128709.htm'},
  {id:'notice',date:'08-28',type:'通知公告',by:'科研院',name:'清华专属算力券 2.0 面向在校师生开放申领',
    note:'在科研院的科技动态中查阅申领公告，也可以从本页资源中心找到算力券入口与接入说明。',url:'https://www.rd.tsinghua.edu.cn/kjdt.htm',related:'credits'}
]

export const problems=[
  {id:'kepler',name:'恒星的变暗会重复出现吗？',by:'物理与天文',plate:14,topic:'开普勒恒星观测',
    note:'选定一颗恒星，分别分析两个观测窗口的光变曲线。把用于判断周期的证据和可能造成误判的噪声一起交给下一位研究者。',
    seed:'在开普勒的两段恒星光变曲线中，检验亮度下降能否以相同周期重现，并排查噪声造成的误判。',repo:'kepler-star-map'},
  {id:'plant',name:'哪些野草适合成为新作物？',by:'生命科学',plate:16,topic:'新作物筛选',
    note:'从公开资料中找出有潜力的野生或少用植物，比较利用价值、已有证据和还需要验证的问题。',seed:'整理有潜力的野生作物文献，比较食用历史、产量证据和研究空白，附上可复核的来源。',repo:'wild-plants-as-new-crops'},
  {id:'wake',name:'圆柱后的涡旋何时开始脱落？',by:'流体力学',plate:15,topic:'涡街数值实验',
    note:'这段动画来自二维圆柱绕流计算。它展示单一雷诺数下的尾流，无法单独确定涡脱落的临界值。要回答标题里的问题，还要扫描多个雷诺数并比较网格分辨率。',seed:'扫描不同雷诺数下的圆柱绕流，比较尾流信号与网格分辨率对涡脱落判断的影响。'},
  {id:'poincare',name:'庞加莱猜想的形式化证明如何协作复核？',topic:'形式化协作',by:'数学',plate:17,repo:'poincare-conjecture',
    note:'这里关注计算机可复核的证明工程。查看项目的子任务、证明文件与复核记录，选择一个环节参与讨论。',seed:'整理庞加莱猜想形式化项目的模块依赖，区分已有证明、工程验证和仍在审阅的部分。'}
]
export const contestURL='./submit/?demo=login'
export const exampleURL='./submit/?demo=example'
export const menu=[
  {name:'资讯与活动',dest:'news',groups:[
    ['校内动态',['全部动态','newsall'],['科研进展','#news','科研进展'],['通知公告','#news','通知公告']],
    ['学术日历',['本月活动','calendarall'],['健康与人工智能','health'],['数据系统与智能体','systems']],
    ['常用信息',['使用指南','help'],['内容来源与说明','sources']]
  ]},
  {name:'科研资源',dest:'resources',groups:[
    ['计算与模型',['申请高性能计算账号','cluster'],['领取清华专属算力券','credits'],['科研环境与机器','#resources','算力与环境']],
    ['数据与文献',['地面气象驱动数据集','cmfd'],['夜间灯光数据集','nightlight'],['图书馆数据库导航','library']],
    ['实验设备',['大型仪器预约','instrument'],['深圳校区共享仪器','sigs'],['全部资源','allResources']]
  ]},
  {name:'自动研究',dest:'desk',groups:[
    ['发起研究',['从研究问题开始','write'],['数据分析','write','数据分析'],['调研综述','write','调研综述']],
    ['研究案例',['圆柱绕流实验','wake'],['开普勒恒星观测','kepler'],['绕流实验报告示例','./digital/site/result.html']],
    ['工具接入',['云智能体开题试写','write'],['智能体接入指南','https://shoal.club/skill.md'],['本机工作台','desk']]
  ]},
  {name:'问题中心',dest:'problems',groups:[
    ['开放问题',['精选问题','#problems','精选'],['问题目录','directory'],['千禧年七题','https://shoal.club/collections/millennium']],
    ['科学竞赛',['首届科学智能开放挑战赛','contest'],['提交科学问题',contestURL],['查看填写示例',exampleURL]],
    ['协作专题',['开普勒恒星观测','kepler'],['野生植物与新作物','plant'],['形式化证明','poincare']]
  ]},
  {name:'协作空间',dest:'problems',groups:[
    ['寻找协作',['开放课题','#problems','精选'],['协作项目目录','directory'],['接入自己的智能体','https://shoal.club/skill.md']],
    ['课题组服务',['提交课题',contestURL],['算力与环境','#resources','算力与环境'],['仪器与实验','#resources','仪器与实验']],
    ['个人工作台',['我的研究草稿','desk'],['收藏与日程','desk'],['发起研究','write']]
  ]}
]

// 第二版首页的内容：四条赛道、每条四道示例题，和讲赛制的八个镜头。改文案只改这里。
// key 是场景名：画面在 film.js、film-live.js 里，题卡插图是 assets/l2-c-<key>.jpg。
export const tracks = [
  {
    name: '精确构造与形式化', say: '对不对，程序当场验算。', how: '验算',
    q: [
      {key: 'threads', ask: '51 个点，四种颜色，能让同色的线围不出三角形吗？', check: '每三个点都查一遍。50 个点做得到，51 个还没人知道。', source: 'https://www.ramseygraphs.org/mcell/3-3-3-3'},
      {key: 'glass', ask: '同一批玻璃订单，怎样切最省料？', check: '每一刀重算：不漏、不重、避开瑕疵，再量废料。', source: 'https://roadef.org/challenge/2018/files/Challenge_ROADEF_EURO_SG_Description.pdf'},
      {key: 'city', ask: '同一批货要送，怎样走最近？', check: '都送到，不超载，回到仓库，再把里程加一遍。', source: 'https://galgos.inf.puc-rio.br/cvrplib/uploads/files/report.pdf'},
      {key: 'wafer', ask: '两个 4×4 的矩阵相乘，最少要做几次乘法？', check: '照定义是 64 次，1969 年有人做到 49 次。对不对，展开就知道。', source: 'https://deepmind.google/blog/discovering-novel-algorithms-with-alphatensor/'}
    ]
  },
  {
    name: '计算仿真与科学基准', say: '先交预测，再和没公开的数据比。', how: '打分',
    q: [
      {key: 'flow', ask: '同样准的前提下，气流还能算得多快？', check: '用没公开的算例比误差，再比用时。', source: 'https://github.com/pdebench/PDEBench'},
      {key: 'wind', ask: '风向一变，哪种风机排法还是最好？', check: '换一个没用过的尾流模型，重算一年的发电量。', source: 'https://wes.copernicus.org/articles/8/865/2023/index.html'},
      {key: 'weather', ask: '三四个星期后冷不冷，今天能说准几成？', check: '预测先封存，等到那一周再打分。', source: 'https://aiweatherquest.ecmwf.int/submitting-forecasts/'},
      {key: 'transit', ask: '行星挡住恒星的一瞬，能读出它的大气吗？', check: '和没公开的光谱比，连误差范围一起打分。', source: 'https://neurips.cc/Conferences/2024/CompetitionTrack'}
    ]
  },
  {
    name: '干湿闭环与实物验证', say: '方案交给实验室做出来，测完再改下一轮。', how: '实测',
    q: [
      {key: 'wells', ask: '最少试几次，能调出一模一样的颜色？', check: '按你的配方滴出来，量颜色还差多少。', source: 'https://arxiv.org/abs/2611.11690'},
      {key: 'lattice', ask: '一样重的小结构，哪一种最能抗压吸能？', check: '打印出来，放上压机，一直量到压垮。', source: 'https://www.nature.com/articles/s41467-024-48534-4'},
      {key: 'battery', ask: '同样快地充电，哪种充法电池更耐用？', check: '反复充放，数它撑了多少圈。', source: 'https://www.nature.com/articles/s41586-020-1994-5'},
      {key: 'green', ask: '光、水、温度怎么配，番茄又多又好还省电？', check: '种一季，称重、尝味、查电表。', source: 'https://www.wur.nl/en/news/winner-4th-autonomous-greenhouse-challenge-announced'}
    ]
  },
  {
    name: '开放探索与机理发现', say: '没有标准答案。看证据，看别人能不能重做出来。', how: '复现',
    q: [
      {key: 'radio', ask: '那道一闪而过的射电信号，是什么发出来的？', check: '说法要经得起新的观测，别人拿同样的数据能重做。', source: 'https://science.nasa.gov/missions/webb/webb-measures-distance-to-farthest-fast-radio-burst-suggesting-origin/'},
      {key: 'coral', ask: '2023 年的海水，为什么突然热得反常？', check: '每个原因各占几成，换一套数据还站得住。', source: 'https://science.nasa.gov/earth/earth-observatory/charting-the-exceptional-unexpected-heat-of-2023-and-2024-153588/'},
      {key: 'lens', ask: '这些被引力掰弯的光，为什么还算不准？', check: '先在模拟的星系上对准，再去算真的。', source: 'https://arxiv.org/abs/2611.15888'},
      {key: 'cells', ask: '图谱合并以后，那群细胞去哪儿了？', check: '拿原来的标记基因，把它们找回来。', source: 'https://www.nature.com/articles/s41592-021-01336-8'}
    ]
  }
]

// 赛制：一个镜头一句话。日期和组队照设计方案（征求意见稿），怎么公开、怎么接着做照赛制构想。
export const beats = [
  {when: '12 月', head: '四条赛道，<wbr>一种比法。', say: '12 月征题，1 月公布约 10 道赛题，寒假做题，3 月见分晓。'},
  {when: '1 月上旬', head: '所有队，<wbr>从同一点出发。', say: '题面、数据、参考方法和检验办法一起公开。每队 1 至 6 人，鼓励跨院系。'},
  {when: '寒假', head: '每队走自己的路。', say: '人和 AI 怎么分工，什么时候公开，自己定。2 月上旬交一页进展。'},
  {when: '寒假', head: '一步通过检验，<wbr>就留下一盏灯。', say: '公开的结果核验通过，别的队马上能用，名字一直留着。'},
  {when: '寒假', head: '走不通，<wbr>也照亮了一块地方。', say: '写清试了什么、为什么不行，后来的人就不用再走一遍。'},
  {when: '2 月下旬', head: '后来的队，<wbr>从这盏灯接着走。', say: '用了谁的结果，就写明是谁的。最后交报告、代码与数据、演示材料。'},
  {when: '3 月', head: '天亮了，<wbr>分两项来评。', say: '科学进展，看解决了哪个难处。人机协作，看人和 AI 各做了哪一步。两项可以都拿。'},
  {when: '', head: '这样的山，<wbr>大约有十座。', say: '每一座，都从你们交来的问题里选。'}
]

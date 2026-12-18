import {labels,options} from '../public/submit/form.js'
const hues = ['Gray','Wathet','Purple','Blue','Orange','Green']
const select = (name, names, multiple=false) => ({name,type:'select',multiple,options:names.map((name,i)=>({name,hue:hues[i]}))})
const text = name => ({name,type:'text'})
export const fields = [
  ...Object.entries(labels).map(([k,name]) => options[k] ? select(name, options[k], k!=='cycle') : text(name)),
  select('筛选状态',['待评估','待补材料','限时赛候选','长期开放候选','暂缓','联调示例']),
  {name:'提交时间',type:'created_at',style:{format:'yyyy-MM-dd HH:mm'}},
  {name:'征题材料包',type:'attachment'}, select('收件状态',['材料上传中','已收齐']),
  ...['登录标识','文件清单','云盘目录','收件编号','评估备注','院系与课题组'].map(text),
  // 旧版记录保留原字段，正文改为三个独立的 Markdown 长文本字段。
  ...['背景与目标','现有最好结果','起始数据与基线','设备配置与来源','软件与环境','人力与用时','AI 用法与难点','评价指标','复核条件与材料'].map(text)
]

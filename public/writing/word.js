// 读填好的《先导赛题目提交表》（.docx），按表里的栏名取内容。解压和解析都用浏览器自带的。
import {labels, options, many, fields} from './form.js'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
// 表里印好的说明，不算填写的内容
const printed = ['（选填）', '学生选填指导教师姓名和单位。', '请填写学科和方法关键词，供划分赛道参考。',
  '请说明研究背景、已有条件和希望团队解决的核心问题。', '用过哪些AI工具或方法？请举例说明遇到的困难。尚未尝试可填“无”。',
  '希望参赛团队交付什么成果？结果应达到什么水平？', '请写明比较基准、评价指标或人工核验方法。',
  '请列明数据来源、规模、访问条件和参考文献。', '可填写链接或将已获授权的文件拖至平台上传。',
  '请列明可提供的设备、额度、限制和所需支持。']

// .docx 是 ZIP：从末尾的目录找到这一个文件，单独解开
async function unzip(file, name) {
  const bytes = new Uint8Array(await file.arrayBuffer()), view = new DataView(bytes.buffer)
  let at = bytes.length-22
  while (at>=0 && view.getUint32(at,true)!==0x06054b50) at--
  if (at<0) return ''
  let pos = view.getUint32(at+16,true)
  for (let left = view.getUint16(at+10,true); left--;) {
    const size = view.getUint16(pos+28,true)
    if (new TextDecoder().decode(bytes.subarray(pos+46,pos+46+size))===name) {
      const start = view.getUint32(pos+42,true), from = start+30+view.getUint16(start+26,true)+view.getUint16(start+28,true)
      const packed = new Blob([bytes.subarray(from,from+view.getUint32(pos+20,true))])
      const stream = view.getUint16(pos+10,true) ? packed.stream().pipeThrough(new DecompressionStream('deflate-raw')) : packed.stream()
      const reader = stream.getReader(), chunks = []
      let total = 0
      for (;;) {
        const {value,done} = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > 6*1024*1024) { await reader.cancel(); throw Error('表格过大') }
        chunks.push(value)
      }
      return new Blob(chunks).text()
    }
    pos += 46+size+view.getUint16(pos+30,true)+view.getUint16(pos+32,true)
  }
  return ''
}
const within = (el, name) => [...el.getElementsByTagNameNS(W,name)]
// 一格里的文字：一段一行，自动编号写成列表，勾选框写成 ☑ 或 ☐
function read(cell) {
  let out = ''
  for (const el of cell.getElementsByTagNameNS(W,'*')) {
    if (el.localName==='p') out += (out&&'\n')+(within(el,'numPr').length?'- ':'')
    else if (el.localName==='t') out += el.textContent
    else if (el.localName==='br'||el.localName==='cr') out += '\n'
    else if (el.localName==='tab'&&el.parentNode.localName==='r') out += ' '
    else if (el.localName==='sym') out += /^F0(5[234]|F[BCDE])$/i.test(el.getAttributeNS(W,'char'))?'☑':'☐'
  }
  return out
}
// 只认紧挨在选项前面的勾，免得把「教师√　　博士后」读成博士后
const ticked = (text, option) => new RegExp('[☑☒✓✔√■●🗹✅] ?(?:入选后)?'+option,'u').test(text)

// 不是这张表就返回 null。只带回填了的栏目；lost 是没法带进来的东西。
export async function readForm(file) {
  const xml = new DOMParser().parseFromString(await unzip(file,'word/document.xml'),'application/xml')
  const cells = Object.create(null)
  for (const row of within(xml,'tr')) {
    const list = [...row.childNodes].filter(n => n.localName==='tc')
    for (let i = 0; i+1<list.length; i += 2) cells[read(list[i]).trim().replace(/[\s（(][^]*/,'')] ??= list[i+1]
  }
  if (!cells[labels.title]||!cells[labels.problem]) return null
  const got = {}, lost = new Set()
  for (const [key,label] of Object.entries(labels)) {
    const cell = cells[label]
    if (!cell) continue
    const text = read(cell)
    if (options[key]) {
      const on = options[key].filter(o => ticked(text,o))
      if (on.length) got[key] = many.includes(key)?on:on[0]
      continue
    }
    const value = printed.reduce((t,p) => t.replace(p,''),text).trim()
    if (value) got[key] = fields.some(f => f.key===key&&f.rows)?value:value.replace(/\s*\n\s*/g,' ')
    for (const [tag,name] of [['drawing','图片'],['pict','图片'],['oMath','公式'],['tbl','表格']])
      if (cell.getElementsByTagNameNS('*',tag).length) lost.add(name)
  }
  // 这两行和勾选项写在同一格里
  const line = (label,mark,note) => (cells[label]?read(cells[label]):'').split(mark)[1]?.replace(note,'').replace(/_+/g,'').trim()
  const unit = line(labels.naming,labels.unit,'（须经单位确认）'), peers = line(labels.invite,labels.peers,'（可另附名单）')
  return {...got, ...unit&&{unit}, ...peers&&{peers}, lost:[...lost].join('、')}
}

// 保留手册的月面刻线，叠加矢量制图标记。轨道仅用于示意。
const back = document.getElementById('orbit')
const front = document.getElementById('foreground')
const cross = (x,y,r=4)=>'<path d="M'+(x-r)+' '+y+'h'+2*r+'M'+x+' '+(y-r)+'v'+2*r+'"/>'
const dot = (x,y,r=1.2) => '<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="currentColor" stroke="none"/>'
const tick = (angle, r, len) => '<path transform="rotate('+angle+' 240 181)" d="M240 '+(181-r)+'v-'+len+'"/>'
const ticks = Array.from({length:180}, (_,i) => tick(i*2,137,i%15===0?9:i%5===0?5:2)).join('')
let seed=127
const rand=()=>((seed=seed*48271%2147483647)/2147483647)
const flecks = Array.from({length:270},()=>{
  const x=rand()*426+27, y=rand()*312+25
  return Math.hypot((x-240)*.75, y-181) < 174 ? dot(x,y,.25+rand()**5*1.05):''
}).join('')
back.innerHTML = `
  <g opacity=".58">${flecks}</g>
  <g opacity=".53" stroke-width=".7">
    <path stroke-dasharray="2 4" d="M240 5V356M18 181H462M59 307 419 56"/>
    <path d="M232 181h16M240 173v16"/>
    <circle cx="240" cy="181" r="137"/>
    <circle cx="240" cy="181" r="152" stroke-dasharray="1 3.2"/>
    ${ticks}
    <ellipse cx="240" cy="181" rx="246" ry="68" transform="rotate(-27 240 181)"/>
    <ellipse cx="240" cy="181" rx="220" ry="103" transform="rotate(-27 240 181)" stroke-dasharray="4 4"/>
    <path d="M43 93H99L138 121M334 242L383 282H435"/>
    ${cross(35,181,5)}${cross(445,181,5)}${cross(240,16)}${cross(240,346)}
  </g>
  <g stroke-width="1">${cross(84,134,3)}${cross(402,204,3)}${cross(350,41,4)}${cross(117,309,3)}
  ${dot(47,93,2)}${dot(434,282,2)}${dot(35,181,1.3)}
  ${dot(426,69,4.2)}${dot(61,296,2)}${dot(94,243,1.6)}</g>
  <g class="letter"><text x="45" y="84">A</text><text x="426" y="302">B</text></g>`
front.innerHTML = `<g transform="rotate(-27 240 181)" stroke-width=".85">
  <path opacity=".9" d="M-6 181a246 68 0 0 0 492 0"/>
  <circle cx="80" cy="232.64" r="5" fill="#f4f1ea"/>
  ${dot(80,232.64,2)}${dot(443,219.42,2.4)}</g>`

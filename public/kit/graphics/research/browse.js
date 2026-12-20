import { illustrations } from './catalog.js';
import { recommend, illustrationFor } from './match.js';

const root = document.querySelector('.research');
const controls = root.querySelector('.research-controls');
const query = controls.querySelector('input');
const field = controls.querySelector('[name=discipline]');
const tone = controls.querySelector('[name=tone]');
const more = root.querySelector('.research-more');
const status = root.querySelector('.research-status');
const grid = root.querySelector('.research-grid');
const nodes = new Map([...grid.children].map(el => [el.dataset.art, el]));
const initial = [...nodes.keys()];
const page = 12;
let expanded = false;

function show() {
  const q = query.value.trim();
  const allowed = new Set(illustrations.filter(i =>
    (!field.value || field.value === i.discipline) && (!tone.value || tone.value === i.tone)).map(i => i.id));
  let ids, message;
  if (q) {
    const matches = recommend(q, { discipline:field.value, tone:tone.value });
    const direct = initial.filter(id => allowed.has(id) && id.startsWith(q.toLowerCase()));
    ids = [...new Set([...direct, ...matches.map(m => m.image.id)])];
    const first = matches[0];
    if (direct.length) message = '按素材编号检索';
    else if (first) message = (first.terms.length ? '推荐「' : '按学科推荐「') + first.image.title + '」' +
      (first.terms.length ? '　·　匹配 ' + first.terms.join('、') : '');
    else if (field.value || tone.value) {
      message = '没有直接匹配，请放宽筛选条件或更换关键词。';
    } else {
      const general = illustrationFor(q);
      ids = [general.id];
      message = '未找到相关主题，卡片将使用通用配图「' + general.title + '」。';
    }
  } else {
    ids = initial.filter(id => allowed.has(id));
    message = field.value || tone.value ? '筛选结果' : expanded ? '全部配图' : '学科精选';
  }
  const displayed = expanded ? ids : ids.slice(0,page);
  grid.replaceChildren(...displayed.map(id => nodes.get(id)));
  status.textContent = message + (ids.length ? '　·　显示 ' + displayed.length + ' / ' + ids.length + ' 张' : '');
  more.hidden = ids.length <= page;
  more.textContent = expanded ? '收起' : '查看全部 ' + ids.length + ' 张　↓';
  more.setAttribute('aria-expanded', String(expanded));
}
function refresh() { expanded = false; show(); }
controls.addEventListener('input', e => { if (!e.isComposing) refresh(); });
query.addEventListener('compositionend',refresh);
controls.querySelector('button').onclick = () => {
  query.value = field.value = tone.value = '';
  refresh();
  query.focus();
};
more.onclick = () => {
  expanded = !expanded;
  show();
  if (!expanded) controls.scrollIntoView({block:'start'});
  else grid.children[page]?.querySelector('a').focus({preventScroll:true});
};
controls.hidden = false;
show();

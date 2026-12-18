// What every page shares: where the site lives and the sections of the brand site.
export const BASE = (process.env.BASE || '/').replace(/\/?$/, '/');
/** A path inside this site, written from its root: url('/kit/'), url('/print/shots/box.jpg'). */
export const url = (p = '/') => BASE + String(p).replace(/^\//, '');

export const NAME = '水木研智';
export const BRAND = '图版年表';
export const DESC = '清华大学科学智能平台';
export const REPO = 'https://github.com/Micasa99/shuimu';

/** The sections of the site, in the bar's order. Folders under public/ are pages made by the brand's lanes, copied as they are. */
export const NAV = [
  { id: 'brand', name: '品牌总览', path: '/brand/' },
  { id: 'manual', name: '品牌手册', path: '/manual/' },
  { id: 'kit', name: '素材库', path: '/kit/' },
  { id: 'print', name: '印刷', path: '/print/' },
  { id: 'space', name: '空间与活动', path: '/space/' },
  { id: 'digital', name: '数字', path: '/digital/' },
  { id: 'docs', name: '上下文', path: '/docs/' },
];

export function context(data) {
  return { data, url, NAV };
}

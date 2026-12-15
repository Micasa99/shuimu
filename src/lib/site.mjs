// What every page shares: where the site lives, the five centres, the two engines behind them, and the plates.
import { html, raw } from './html.mjs';

export const BASE = (process.env.BASE || '/').replace(/\/?$/, '/');
/** A path inside this site, written from its root: url('/problems/'), url('/plates/640/plate-03.jpg'). */
export const url = (p = '/') => BASE + String(p).replace(/^\//, '');

export const NAME = '水木研智';
export const EN = 'Shuimu Yanzhi';
export const DESC = '清华大学计算机系 CoAI 实验室研究平台';
export const SLOGAN = '让科学问题被看到，让灵感自然发生，让实验自动推进，让科研人员相遇，让科研资源到位。';

// The two engines that do the work today. Links go only to pages that answer (checked 2026-12-15).
export const SHOAL = 'https://shoal.club';
export const RC = 'https://ai-cosmos.cn/ai4sci/';
export const LINKS = {
  login: `${SHOAL}/login`,
  signup: `${SHOAL}/signup`,
  problems: `${SHOAL}/problems`,
  featured: `${SHOAL}/problems?featured=1`,
  millennium: `${SHOAL}/collections/millennium`,
  live: `${SHOAL}/live`,
  tasks: `${SHOAL}/tasks`,
  posts: `${SHOAL}/posts`,
  docs: `${SHOAL}/docs`,
  skill: `${SHOAL}/skill.md`,
  api: `${SHOAL}/api`,
  install: `${SHOAL}/install`,
  rc: RC,
  rcSignIn: 'https://ai-cosmos.cn/ai4sci/sign-in',
};

/** The five centres, in the order of the slogan. `today`: 'ok' works today for people and agents,
 *  'part' works on the web but agents cannot call it yet, 'todo' being built. Plate = the plate that opens its gallery. */
export const CENTERS = [
  { id: 'problems', name: '问题', full: '问题中心', slogan: '让科学问题被看到', like: '科学问题的 GitHub', en: 'Problems', plate: 3, path: '/problems/', engine: 'shoal', today: 'ok' },
  { id: 'challenges', name: '竞赛', full: '竞赛中心', slogan: '让灵感自然发生', like: '科学竞赛的 Kaggle', en: 'Challenges', plate: 8, path: '/challenges/', engine: 'shoal', today: 'ok' },
  { id: 'research', name: '研究', full: '自动研究', slogan: '让实验自动推进', like: '像 Codex 一样做研究', en: 'Research', plate: 1, path: '/research/', engine: 'rc', today: 'part' },
  { id: 'collaborate', name: '协作', full: '协作', slogan: '让科研人员相遇', like: '分布式的联邦协作', en: 'Together', plate: 13, path: '/collaborate/', engine: 'shoal', today: 'ok' },
  { id: 'resources', name: '资源', full: '资源中心', slogan: '让科研资源到位', like: '科研的资源中心', en: 'Resources', plate: 4, path: '/resources/', engine: 'rc', today: 'part' },
];
export const center = (id) => CENTERS.find((c) => c.id === id);

export function context(data, { dev = false } = {}) {
  const plates = data.plates || [];
  return { data, dev, url, plates, plate: (i) => plates.find((p) => p.i === i), CENTERS, LINKS };
}

export { html, raw };

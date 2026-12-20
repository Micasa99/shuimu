import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { disciplines, illustrations } from '../public/kit/graphics/research/catalog.js';
import { illustrationFor, artworkURL, recommend, declaredDiscipline } from '../public/kit/graphics/research/match.js';
import { problems } from '../public/campus/library.js';
import { researchLibrary } from '../src/lib/research.mjs';

test('every research asset has an indexed, locally served WebP and a unique title', () => {
  const dir = new URL('../public/kit/graphics/research/', import.meta.url);
  const files = readdirSync(dir).filter(f => f.endsWith('.webp'));
  assert(illustrations.length >= 100);
  assert.equal(new Set(illustrations.map(i=>i.title)).size, illustrations.length);
  assert.deepEqual(files.sort(), illustrations.map(i=>i.id+'.webp').sort());
  for (const i of illustrations) {
    assert.match(i.id, /^\d+-[a-z0-9-]+$/);
    assert(disciplines.some(d=>d.id===i.discipline));
    assert(['left','center','right'].includes(i.focus));
    assert(['color','light'].includes(i.tone));
    assert(i.keywords.some(k=>/\p{Script=Han}/u.test(k)) && i.keywords.some(k=>/[a-z]/i.test(k)));
    assert.equal(artworkURL(i),new URL(i.id+'.webp',dir).href);
    assert.equal(readFileSync(new URL(artworkURL(i))).toString('ascii',8,12),'WEBP');
    assert.equal(illustrationFor(i.title).id,i.id);
  }
  const html = String(researchLibrary());
  assert.equal(html.split('data-art="').length - 1,illustrations.length);
  for (const d of disciplines) assert(html.includes(d.label));
});

test('current cards match on subject, independently of id, order or plate number', () => {
  const expected = {kepler:'51-stellar-transit',plant:'58-wild-grass',wake:'32-vortex-street',poincare:'71-topological-sphere'};
  for (const p of problems.slice().reverse()) {
    if (expected[p.id]) assert.equal(illustrationFor({...p,id:'unrelated',plate:98}).id, expected[p.id]);
  }
});

test('Chinese and English topics, technical acronyms, cross-disciplinary research and typography', () => {
  const cases = [
    ['基于机器学习的光伏发电预测','94-solar-panels'],
    ['如何用神经网络预测蛋白质结构？','61-protein-folding'],
    ['用机器学习预测台风路径','54-cyclone'],
    ['开普勒观测是否发现系外行星','51-stellar-transit'],
    ['如何预测海平面气压？','57-isobars'],
    ['Poincaré conjecture','71-topological-sphere'],
    ['ＧＰＵ算子优化','87-microchip'],
    ['DNA测序','29-double-helix'],
    ['Navier–Stokes turbulence','38-smoke-plume'],
    ['How do we model a black hole?','52-black-hole'],
    ['枫树翅果的传播','16-maple-samara'],
    ['古建筑斗拱的承载力','98-dougong'],
    ['城市交通预测','100-urban-map'],
    [{title:'如何加速？',tags:['Transformer','LLM']},'86-attention-matrix'],
    [{name:'重复实验',description:'锂离子电池储能'},'81-battery-ions'],
    [{title:'机械臂抓取',note:'小麦 '.repeat(50)},'91-robot-gripper'],
  ];
  for(const [problem,expected] of cases)assert.equal(illustrationFor(problem).id,expected,JSON.stringify(problem));
});

test('filters, explicit selections and predictable fallbacks never use arbitrary URLs', () => {
  assert.equal(illustrationFor({title:'恒星',illustration:'11-ginkgo'}).id,'11-ginkgo');
  assert.equal(illustrationFor({title:'恒星',illustration:'../unknown'}).id,'51-stellar-transit');
  assert.equal(illustrationFor({domain:'数学'}).discipline,'math');
  assert.equal(declaredDiscipline({by:'生命科学',illustration:'71-topological-sphere'}),'bio');
  assert.equal(illustrationFor('chair').id,'40-pendulum-curves');
  assert.equal(illustrationFor({}).id,'40-pendulum-curves');
  assert.equal(recommend('太阳能',{discipline:'astro'}).length,0);
  assert.equal(recommend('光伏发电',{tone:'color'})[0].image.id,'94-solar-panels');
  assert.equal(recommend('光伏发电',{tone:'light'}).length,0);
  assert.equal(illustrationFor('星系和星环').id,illustrationFor('星系和星环').id);
});

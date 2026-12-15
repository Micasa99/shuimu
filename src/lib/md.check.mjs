// node src/lib/md.check.mjs — the few things docs/*.md rely on.
import assert from 'node:assert/strict';
import { md } from './md.mjs';

const [h, heads] = md('# T\n\n## 五个功能\n\na **b** `c<` [d](x.md) <i>\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- one\n  more\n- two\n\n> q\n\n```\n<x>\n```', (u) => u.replace(/\.md$/, '/'));
assert.deepEqual(heads, [['五个功能', '五个功能']]);
assert.match(h, /<h1 id="t">T<\/h1>/);
assert.match(h, /<p>a <b>b<\/b> <code>c&lt;<\/code> <a href="x\/">d<\/a> &lt;i&gt;<\/p>/);
assert.match(h, /<table><tr><th>a<\/th><th>b<\/th><\/tr><tr><td>1<\/td><td>2<\/td><\/tr><\/table>/);
assert.match(h, /<ul><li>one more<\/li><li>two<\/li><\/ul>/);
assert.match(h, /<blockquote><p>q<\/p><\/blockquote>/);
assert.match(h, /<pre><code>&lt;x&gt;<\/code><\/pre>/);
console.log('md ok');

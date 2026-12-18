import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import { makePackage } from '../public/submit/package.js';

// Read the ZIP directory independently of the write path. Check every local offset
// and byte count, then verify the payload with Node's CRC implementation.
async function read(blob) {
  assert.equal(blob.type, 'application/zip');
  const b = Buffer.from(await blob.arrayBuffer());
  const end = b.length - 22;
  assert.equal(b.readUInt32LE(end), 0x06054b50);
  let cursor = b.readUInt32LE(end + 16);
  assert.equal(cursor + b.readUInt32LE(end + 12), end);
  const files = new Map();
  while (cursor < end) {
    assert.equal(b.readUInt32LE(cursor), 0x02014b50);
    const size = b.readUInt32LE(cursor + 24);
    const n = b.readUInt16LE(cursor + 28);
    const start = b.readUInt32LE(cursor + 42);
    assert.equal(b.readUInt32LE(start), 0x04034b50);
    assert.equal(b.readUInt16LE(start + 6), 0x0800);
    assert.equal(b.readUInt16LE(start + 8), 0);
    const name = b.toString('utf8', cursor + 46, cursor + 46 + n);
    assert.equal(b.toString('utf8', start + 30, start + 30 + n), name);
    const bytes = b.subarray(start + 30 + n, start + 30 + n + size);
    assert.equal(crc32(bytes), b.readUInt32LE(cursor + 16));
    assert.equal(crc32(bytes), b.readUInt32LE(start + 14));
    files.set(name, bytes);
    cursor += 46 + n;
  }
  assert.equal(cursor, end);
  assert.equal(files.size, b.readUInt16LE(end + 10));
  return files;
}

const data = {
  context:'## 测试条件\n\n使用两张卡', checks:'运行 `test.sh`', title: '稀疏矩阵加速', domain: '科学计算', problem: '稀疏矩阵与向量相乘', best: '每秒 240 次',
  baseline: 'https://example.org/data', compute: ['CPU 集群', 'GPU'], resources: '两张卡',
  tools: 'Python', effort: '一人两周', ai: '辅助排错，仍需人工检查',
  verify: ['脚本自动检验', '专用硬件实测'], criteria: '比较吞吐量', cycle: '当天', details: '实验室复测',
  contact: 'CONFIDENTIAL_PERSON', email: 'CONFIDENTIAL_EMAIL', lab: 'CONFIDENTIAL_LAB', status: 'CONFIDENTIAL_STATUS',
};

test('三份中文材料分开归档，不打包联系人与评估字段，保留空文件夹', async () => {
  const { name, blob } = await makePackage(data);
  const files = await read(blob);
  assert.equal(name, '稀疏矩阵加速.zip');
  assert.equal(files.size, 5);
  const root = '科学计算/稀疏矩阵加速/';
  assert.equal(files.get(root + '01_problem/baseline/').length, 0);
  assert.equal(files.get(root + '03_verify/checks/').length, 0);
  const sections = [
    ['01_problem/README.md', ['title', 'domain', 'problem']],
    ['02_context/SETUP.md', ['context']],
    ['03_verify/VERIFY.md', ['checks', 'cycle']],
  ];
  for (const [path, keys] of sections) {
    const content = files.get(root + path).toString();
    assert.ok(!content.includes('CONFIDENTIAL'));
    for (const key of keys) assert.ok(content.includes([data[key]].flat().join('、')), key);
  }
});

test('附件只复制原始字节，路径、隐藏文件、控制符和保留名均处理', async () => {
  const bytes = Buffer.from([0, 255, 80, 75, 3, 4, 13, 10, 0]);
  const baselineFile = new File([bytes], '..\\..\\.资料\u202e.zip');
  const checksFile = new File(['raise Exception()'], 'C:\\test\\aux.py');
  const { blob, name } = await makePackage({ domain: '．．／.模型', title: '.测试../题' }, { baselineFile, checksFile });
  const files = await read(blob);
  assert.equal(files.size, 7);
  assert.equal(name, '测试.. 题.zip');
  assert.deepEqual(files.get('模型/测试.. 题/01_problem/baseline/资料.zip'), bytes);
  assert.equal(files.get('模型/测试.. 题/03_verify/checks/_aux.py').toString(), 'raise Exception()');
  assert.match(files.get('模型/测试.. 题/03_verify/VERIFY.md').toString(), /checks\/_aux\.py/);
});

test('超长多字节名称按字符截断，保留扩展名并避免空目录名', async () => {
  const long = '🌱'.repeat(180);
  const { blob, name } = await makePackage({ title: '..', domain: long }, { checksFile: new File(['ok'], long + '.csv') });
  assert.equal(name, '未命名问题.zip');
  const entries = [...(await read(blob)).keys()];
  assert.ok(entries.some(k => k.endsWith('.csv')));
  for (const path of entries) {
    assert.ok(!path.includes('\ufffd'));
    for (const part of path.split('/')) assert.ok(Buffer.byteLength(part) <= 255);
  }
});

test('附件按段落归档，重名时保留两个文件和原文', async () => {
  const {blob,manifest}=await makePackage(data,{contextFile:[new File(['a'],'SETUP.md'),new File(['b'],'setup.md')]})
  const files=await read(blob)
  assert.equal(files.get('科学计算/稀疏矩阵加速/02_context/2-SETUP.md').toString(),'a')
  assert.equal(files.get('科学计算/稀疏矩阵加速/02_context/3-setup.md').toString(),'b')
  for(const f of manifest) assert.deepEqual(files.get('科学计算/稀疏矩阵加速/'+f.path),Buffer.from(f.bytes))
})

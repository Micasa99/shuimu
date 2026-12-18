// 目录和附件只取安全的单段名称。保留扩展名，不把另一个压缩包解开。
function component(input, fallback, isFile = false) {
  let value = String(input ?? '').normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, '')
    .replace(/[\\/\u2044\u2215]/gu, '/');
  if (isFile) value = value.split('/').at(-1);
  value = value.replace(/[<>:"/\\|?*`]+/gu, ' ').replace(/\s+/gu, ' ')
    .replace(/^[.\s-]+|[.\s]+$/gu, '');
  if (!value) return fallback;
  if (/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\s*(?:\.|$)/iu.test(value)) value = '_' + value;
  const ext = isFile ? value.match(/\.[a-z0-9]{1,12}$/iu)?.[0] ?? '' : '';
  const stem = value.slice(0, value.length - ext.length);
  // Allow all 80 Chinese characters in a title. Reserve bytes for the extension.
  let segment = '', length = 0;
  for (const point of stem) {
    length += encoder.encode(point).length;
    if (length > 240) break;
    segment += point;
  }
  return segment.replace(/[.\s]+$/u, '') + ext;
}

const encoder = new TextEncoder();
const polynomial = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n;
});

function crc32(bytes) {
  let n = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) n = (n >>> 8) ^ polynomial[(n ^ bytes[i]) & 255];
  return (n ^ 0xffffffff) >>> 0;
}

// ZIP32, store only. Reuse the local header's 26 shared bytes in each central entry.
async function zip(entries) {
  const parts = [], directory = [];
  let offset = 0, directorySize = 0;
  for (const [path, source] of entries) {
    const name = encoder.encode(path);
    const bytes = typeof source === 'string' ? encoder.encode(source) : new Uint8Array(await source.arrayBuffer());
    if (offset + bytes.length + 30 + name.length >= 0xffffffff) throw new RangeError('材料过大，无法打包。');
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8
    local.setUint16(12, 0x21, true); // Stable DOS date, 1980-01-01.
    local.setUint32(14, crc32(bytes), true);
    local.setUint32(18, bytes.length, true);
    local.setUint32(22, bytes.length, true);
    local.setUint16(26, name.length, true);
    parts.push(local, name, bytes);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer, 6, 26).set(new Uint8Array(local.buffer, 4));
    central.setUint32(38, path.endsWith('/') ? 0x10 : 0x20, true);
    central.setUint32(42, offset, true);
    directory.push(central, name);
    directorySize += 46 + name.length;
    offset += 30 + name.length + bytes.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
}

import {sections} from './form.js'

// The same manifest drives the local ZIP and the server-side cloud archive.
export async function makePackage(data, files={}) {
  const domain = component(data.domain,'未分类')
  const title = component(data.title,'未命名问题')
  const root = domain + '/' + title + '/'
  const entries = [], manifest = []
  const taken = new Set(sections.map(s => s.path.toLowerCase()))
  for (const section of sections) {
    const {key,heading,dir,path} = section
    if (key!=='context') entries.push([root+dir+'/',''])
    const names=[]
    for (const file of [files[section.files]||[]].flat()) {
      const original=component(file.name,'附件',true)
      let name=original
      for (let i=2;taken.has((dir+'/'+name).toLowerCase());i++) name=i+'-'+original
      const full=dir+'/'+name
      taken.add(full.toLowerCase())
      names.push(full.slice(full.indexOf('/')+1))
      manifest.push({path:full, bytes:new Uint8Array(await file.arrayBuffer())})
      entries.push([root+full, file])
    }
    const head = key==='problem' ? '# '+(data.title||title)+'\n\n研究领域　'+domain : '# '+heading
    let body = head+'\n\n'+(data[key]||'暂未提供。')+'\n'
    if (key==='checks' && data.cycle) body+='\n预计验证周期　'+data.cycle+'\n'
    if (names.length) body+='\n## 附件\n\n'+names.map(n=>'- `'+n+'`').join('\n')+'\n'
    entries.push([root+path,body])
    manifest.push({path,bytes:encoder.encode(body)})
  }
  return {blob:await zip(entries), name:title+'.zip', manifest}
}

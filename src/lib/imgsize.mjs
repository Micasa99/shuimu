// Width and height of a JPEG or PNG, read from its header, so pictures keep their place while they load.
import { openSync, readSync, closeSync } from 'node:fs';

export function imgsize(file) {
  const fd = openSync(file, 'r'), b = Buffer.alloc(65536);
  try {
    const n = readSync(fd, b, 0, b.length, 0);
    if (b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];        // PNG: IHDR
    let i = 2;                                                                                  // JPEG: walk to a SOF marker
    while (i + 9 < n) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1], len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + len;
    }
  } finally { closeSync(fd); }
  return null;
}

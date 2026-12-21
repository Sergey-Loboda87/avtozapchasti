// Генерация PNG-иконок PWA без внешних зависимостей (чистый Node: zlib + ручной PNG-энкодер).
// Запуск: node scripts/make-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

/** Рисует иконку: синий скруглённый квадрат, белое колесо с 5 спицами и жёлтая ступица. */
function drawIcon(size, { maskable = false } = {}) {
  const buf = Buffer.alloc(size * size * 4);
  const c = size / 2;
  // Для maskable-иконки фон заполняет весь квадрат, а рисунок меньше (безопасная зона 80%)
  const scale = maskable ? 0.72 : 1;
  const R = size * 0.3 * scale; // внешний радиус колеса
  const rIn = R * 0.62; // внутренний радиус обода
  const rHub = R * 0.24;
  const corner = maskable ? 0 : size * 0.22;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      // фон: вертикальный градиент #0f4c81 -> #1b6ca8
      const t = y / size;
      let cr = Math.round(15 + (27 - 15) * t);
      let cg = Math.round(76 + (108 - 76) * t);
      let cb = Math.round(129 + (168 - 129) * t);
      let alpha = 255;

      // скруглённые углы для обычных иконок
      if (corner > 0) {
        const dx = Math.max(corner - x, 0, x - (size - 1 - corner));
        const dy = Math.max(corner - y, 0, y - (size - 1 - corner));
        if (dx > 0 && dy > 0 && Math.hypot(dx, dy) > corner) alpha = 0;
      }

      const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
      if (alpha > 0) {
        let fg = null;
        if (d <= R && d >= rIn - size * 0.004) {
          // обод
          fg = [255, 255, 255];
        } else if (d < rIn && d > rHub) {
          // спицы (5 штук) — узкие радиальные линии
          const ang = Math.atan2(y + 0.5 - c, x + 0.5 - c);
          const frac = (((ang / (Math.PI * 2)) * 5 + 10.5) % 1 + 1) % 1;
          const distFromSpoke = Math.abs(frac - 0.5) * ((Math.PI * 2) / 5) * Math.max(d, 1);
          if (distFromSpoke < size * 0.022 * scale) fg = [255, 255, 255];
        }
        if (d <= rHub) fg = [255, 183, 3];
        if (fg) {
          cr = fg[0];
          cg = fg[1];
          cb = fg[2];
        }
      }
      buf[i] = cr;
      buf[i + 1] = cg;
      buf[i + 2] = cb;
      buf[i + 3] = alpha;
    }
  }
  return encodePng(size, size, buf);
}

fs.writeFileSync(path.join(outDir, 'icon-192.png'), drawIcon(192));
fs.writeFileSync(path.join(outDir, 'icon-512.png'), drawIcon(512));
fs.writeFileSync(path.join(outDir, 'maskable-512.png'), drawIcon(512, { maskable: true }));
console.log('Иконки созданы в', outDir);

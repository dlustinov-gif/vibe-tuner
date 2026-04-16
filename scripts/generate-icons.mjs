import sharp from 'sharp';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, '..', 'public');
mkdirSync(PUBLIC_DIR, { recursive: true });

function svg({ size, padding }) {
  const cx = size / 2;
  const cy = size / 2;
  const r = (size / 2) - padding;
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1a2030"/>
      <stop offset="1" stop-color="#0b0d12"/>
    </linearGradient>
  </defs>
  <rect width="${size}" height="${size}" fill="url(#bg)"/>
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="#14171f" stroke="#4ade80" stroke-width="${size * 0.02}"/>
  <g stroke="#4ade80" stroke-width="${size * 0.018}" stroke-linecap="round">
    <line x1="${cx}" y1="${cy - r * 0.55}" x2="${cx}" y2="${cy - r * 0.35}"/>
    <line x1="${cx + r * 0.5}" y1="${cy - r * 0.2}" x2="${cx + r * 0.32}" y2="${cy - r * 0.13}"/>
    <line x1="${cx - r * 0.5}" y1="${cy - r * 0.2}" x2="${cx - r * 0.32}" y2="${cy - r * 0.13}"/>
  </g>
  <line x1="${cx}" y1="${cy + r * 0.35}" x2="${cx}" y2="${cy - r * 0.05}"
        stroke="#e8ecf4" stroke-width="${size * 0.035}" stroke-linecap="round"/>
  <circle cx="${cx}" cy="${cy + r * 0.35}" r="${size * 0.06}" fill="#e8ecf4"/>
  <text x="${cx}" y="${cy + r * 0.7}" text-anchor="middle"
        font-family="-apple-system, Segoe UI, Roboto, sans-serif"
        font-weight="700" font-size="${size * 0.18}" fill="#4ade80">A4</text>
</svg>`;
}

async function emit(name, size, padding) {
  const buf = Buffer.from(svg({ size, padding }));
  const png = await sharp(buf).png().toBuffer();
  writeFileSync(join(PUBLIC_DIR, name), png);
  console.log(`wrote ${name}`);
}

await emit('icon-192.png', 192, 14);
await emit('icon-512.png', 512, 36);
await emit('icon-512-maskable.png', 512, 80);
await emit('apple-touch-icon.png', 180, 12);

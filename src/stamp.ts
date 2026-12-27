import { coverArea, type Pixels } from './mosaic';
import type { Face } from './yunet';

/** 絵のまわりの すきとおった部分をのぞいた範囲。何もかかれていなければ null */
export function inkBounds({ data, width, height }: Pixels) {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 16) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** まわりの すきまを切り落とす(すきまがあると、スタンプが小さく見えてしまう) */
export function trim(source: HTMLCanvasElement): HTMLCanvasElement | null {
  const ctx = source.getContext('2d', { willReadFrequently: true })!;
  const b = inkBounds(ctx.getImageData(0, 0, source.width, source.height));
  if (!b) return null;
  const out = document.createElement('canvas');
  out.width = b.w;
  out.height = b.h;
  out.getContext('2d')!.drawImage(source, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h);
  return out;
}

export function emojiStamp(emoji: string): HTMLCanvasElement | null {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.font = '320px "Apple Color Emoji", "Noto Color Emoji", "Segoe UI Emoji", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, 256, 256);
  return trim(c);
}

/** スタンプを置く場所。かくす範囲を おおう大きさにする(とても細長い絵は 2倍の長さまで) */
export function stampBox(face: Face, width: number, height: number) {
  const { cx, cy, rx, ry } = coverArea(face);
  const side = Math.max(rx, ry) * 2.1;
  const scale = Math.min(side / Math.min(width, height), (side * 2) / Math.max(width, height));
  const w = width * scale;
  const h = height * scale;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

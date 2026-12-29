import type { Face } from './yunet';

export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** かくす範囲。AI の四角は 髪やあごが切れやすいので、ひとまわり広げる */
export function coverArea(face: Face) {
  return {
    cx: face.x + face.w / 2,
    cy: face.y + face.h * 0.47,
    rx: face.w * 0.72,
    ry: face.h * 0.72,
  };
}

/**
 * 顔をモザイクにする(だ円の形)。
 * ひとマスは、その中の色の「平均」1色だけになる。もとの細かい模様は残らない。
 * blocks: 顔の横はばを いくつのマスに分けるか。少ないほど 強くかくれる。
 */
export function mosaicFace(img: Pixels, face: Face, blocks: number): void {
  const { data, width, height } = img;
  const { cx, cy, rx, ry } = coverArea(face);
  const size = Math.max(4, Math.ceil(Math.max(face.w, face.h) / blocks));
  const nx = Math.ceil(rx / size);
  const ny = Math.ceil(ry / size);
  for (let by = -ny; by < ny; by++) {
    for (let bx = -nx; bx < nx; bx++) {
      // マスの中で いちばん顔の中心に近い点が だ円の中なら、マスごとかくす(すきまを作らない)
      const nearX = bx < 0 ? (bx + 1) * size : bx * size;
      const nearY = by < 0 ? (by + 1) * size : by * size;
      if ((nearX / rx) ** 2 + (nearY / ry) ** 2 >= 1) continue;
      const x0 = Math.max(0, Math.round(cx + bx * size));
      const y0 = Math.max(0, Math.round(cy + by * size));
      const x1 = Math.min(width, Math.round(cx + (bx + 1) * size));
      const y1 = Math.min(height, Math.round(cy + (by + 1) * size));
      if (x0 >= x1 || y0 >= y1) continue;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let y = y0; y < y1; y++) {
        for (let i = (y * width + x0) * 4, end = (y * width + x1) * 4; i < end; i += 4) {
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          a += data[i + 3];
        }
      }
      const n = (x1 - x0) * (y1 - y0);
      r /= n;
      g /= n;
      b /= n;
      a /= n;
      for (let y = y0; y < y1; y++) {
        for (let i = (y * width + x0) * 4, end = (y * width + x1) * 4; i < end; i += 4) {
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = b;
          data[i + 3] = a;
        }
      }
    }
  }
}

/** ふんわり: かくす範囲の何倍までを 完全にかくし、何倍の所で 消えおわるか */
const SOFT_FULL = 1.1;
const SOFT_END = 1.4;

/** 顔のまわりを どこまで取り出せば、かくす計算に足りるか(中心からの はば と 高さ) */
export function reach(face: Face, blocks: number, soft: boolean) {
  const { rx, ry } = coverArea(face);
  const edge = Math.max(face.w, face.h) / blocks + 8;
  return soft ? { x: rx * SOFT_END + edge * 2, y: ry * SOFT_END + edge * 2 } : { x: rx + edge, y: ry + edge };
}

/** となりあう 4つのマスの色を まぜる割合(3次Bスプライン)。t はマスとマスの間の位置 0〜1 */
const mix = (t: number) => [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t ** 2 + 4) / 6, (-3 * t ** 3 + 3 * t ** 2 + 3 * t + 1) / 6, t ** 3 / 6];

/**
 * 顔を ふんわりしたモザイクにする。
 * 先に マスごとの平均の色にしてから、その色だけを なめらかにつなぐ。
 * かくす範囲の中には もとの模様を使わない。もとの写真とまぜるのは、範囲の外がわだけ。
 */
export function softFace(img: Pixels, face: Face, blocks: number): void {
  const { data, width, height } = img;
  const { cx, cy, rx, ry } = coverArea(face);
  const size = Math.max(4, Math.ceil(Math.max(face.w, face.h) / blocks));
  const x0 = Math.max(0, Math.floor(cx - rx * SOFT_END));
  const y0 = Math.max(0, Math.floor(cy - ry * SOFT_END));
  const x1 = Math.min(width, Math.ceil(cx + rx * SOFT_END));
  const y1 = Math.min(height, Math.ceil(cy + ry * SOFT_END));
  if (x0 >= x1 || y0 >= y1) return;

  // マスの平均の色。写真の外のマスは、いちばん近い 中のマスで代わりにする
  const edges = (c: number, from: number, to: number, max: number) => {
    const list: [number, number][] = [];
    const first = Math.floor((from - c) / size) - 2;
    const last = Math.floor((to - c) / size) + 2;
    let start = first;
    for (let i = first; i <= last; i++) {
      const a = Math.max(0, Math.round(c + i * size));
      const b = Math.min(max, Math.round(c + (i + 1) * size));
      if (a < b) {
        if (!list.length) start = i;
        list.push([a, b]);
      }
    }
    return { list, start };
  };
  const cols = edges(cx, x0, x1, width);
  const rows = edges(cy, y0, y1, height);
  const nx = cols.list.length;
  const ny = rows.list.length;
  const cells = new Float32Array(nx * ny * 4);
  rows.list.forEach(([ya, yb], j) =>
    cols.list.forEach(([xa, xb], i) => {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let y = ya; y < yb; y++)
        for (let p = (y * width + xa) * 4, end = (y * width + xb) * 4; p < end; p += 4) {
          r += data[p];
          g += data[p + 1];
          b += data[p + 2];
          a += data[p + 3];
        }
      const n = (xb - xa) * (yb - ya);
      cells.set([r / n, g / n, b / n, a / n], (j * nx + i) * 4);
    }),
  );

  const inside = (i: number, n: number) => Math.min(n - 1, Math.max(0, i));
  // 色は ゆっくりしか変わらないので、横は step おきに計算して、間はまっすぐつなぐ(動画でも 待たせないため)
  const step = Math.max(1, Math.floor(size / 8));
  const knots = Array.from({ length: Math.ceil((x1 - x0) / step) + 1 }, (_, i) => {
    const u = (x0 + i * step + 0.5 - cx) / size - 0.5;
    const at = Math.floor(u);
    return { w: mix(u - at), at: [-1, 0, 1, 2].map((d) => inside(at + d - cols.start, nx) * 4) };
  });
  const color = new Float32Array(knots.length * 4);
  const line = new Float32Array(nx * 4);
  const full2 = SOFT_FULL * SOFT_FULL;
  const end2 = SOFT_END * SOFT_END;
  for (let y = y0; y < y1; y++) {
    const v = (y + 0.5 - cy) / size - 0.5;
    const at = Math.floor(v);
    line.fill(0);
    mix(v - at).forEach((w, d) => {
      const row = inside(at + d - 1 - rows.start, ny) * nx * 4;
      for (let i = 0; i < line.length; i++) line[i] += cells[row + i] * w;
    });
    for (let i = 0; i < knots.length; i++) {
      const { w, at: c } = knots[i];
      for (let k = 0; k < 4; k++)
        color[i * 4 + k] = line[c[0] + k] * w[0] + line[c[1] + k] * w[1] + line[c[2] + k] * w[2] + line[c[3] + k] * w[3];
    }
    const dy = ((y + 0.5 - cy) / ry) ** 2;
    for (let i = 0, left = x0; left < x1; i += 4, left += step) {
      let r = color[i];
      let g = color[i + 1];
      let b = color[i + 2];
      let a = color[i + 3];
      const dr = (color[i + 4] - r) / step;
      const dg = (color[i + 5] - g) / step;
      const db = (color[i + 6] - b) / step;
      const da = (color[i + 7] - a) / step;
      const right = Math.min(x1, left + step);
      for (let x = left, p = (y * width + left) * 4; x < right; x++, p += 4) {
        const dx = (x + 0.5 - cx) / rx;
        const far2 = dx * dx + dy;
        if (far2 <= full2) {
          data[p] = r;
          data[p + 1] = g;
          data[p + 2] = b;
          data[p + 3] = a;
        } else if (far2 < end2) {
          const t = (SOFT_END - Math.sqrt(far2)) / (SOFT_END - SOFT_FULL);
          const cover = t * t * (3 - 2 * t);
          data[p] += (r - data[p]) * cover;
          data[p + 1] += (g - data[p + 1]) * cover;
          data[p + 2] += (b - data[p + 2]) * cover;
          data[p + 3] += (a - data[p + 3]) * cover;
        }
        r += dr;
        g += dg;
        b += db;
        a += da;
      }
    }
  }
}

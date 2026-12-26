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

/** 顔を見つける AI(YuNet)の、入口と出口の計算。画面やブラウザには さわらない。 */

export interface Face {
  x: number;
  y: number;
  w: number;
  h: number;
  /** どれくらい「顔らしい」か(0〜1) */
  score: number;
}

const STRIDES = [8, 16, 32] as const;

/** 写真の長い辺を longSide に合わせたときの大きさ。AI に渡す枠は 32 の倍数にする */
export function fitSize(width: number, height: number, longSide: number) {
  const scale = Math.min(1, longSide / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  return { scale, w, h, padW: Math.ceil(w / 32) * 32, padH: Math.ceil(h / 32) * 32 };
}

/** 画像(RGBA)を、AI が読む形(B・G・R の順の数字)に直す */
export function toInput(rgba: Uint8ClampedArray, width: number, height: number): Float32Array {
  const n = width * height;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    out[i] = rgba[i * 4 + 2];
    out[n + i] = rgba[i * 4 + 1];
    out[n * 2 + i] = rgba[i * 4];
  }
  return out;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** AI の答えを、顔の四角に直す(AI に渡した画像の中での場所) */
export function decode(
  out: Record<string, Float32Array>,
  padW: number,
  padH: number,
  minScore: number,
): Face[] {
  const faces: Face[] = [];
  for (const s of STRIDES) {
    const cols = padW / s;
    const rows = padH / s;
    const cls = out[`cls_${s}`];
    const obj = out[`obj_${s}`];
    const box = out[`bbox_${s}`];
    for (let i = 0; i < rows * cols; i++) {
      const score = Math.sqrt(clamp01(cls[i]) * clamp01(obj[i]));
      if (score < minScore) continue;
      const cx = ((i % cols) + box[i * 4]) * s;
      const cy = (Math.floor(i / cols) + box[i * 4 + 1]) * s;
      const w = Math.exp(box[i * 4 + 2]) * s;
      const h = Math.exp(box[i * 4 + 3]) * s;
      faces.push({ x: cx - w / 2, y: cy - h / 2, w, h, score });
    }
  }
  return faces;
}

/** 同じ顔に何度もついた四角を 1つにまとめる */
export function mergeFaces(faces: Face[], overlap = 0.3): Face[] {
  const kept: Face[] = [];
  for (const f of [...faces].sort((a, b) => b.score - a.score)) {
    const same = kept.some((k) => {
      const iw = Math.min(f.x + f.w, k.x + k.w) - Math.max(f.x, k.x);
      const ih = Math.min(f.y + f.h, k.y + k.h) - Math.max(f.y, k.y);
      if (iw <= 0 || ih <= 0) return false;
      const inter = iw * ih;
      return inter / (f.w * f.h + k.w * k.h - inter) > overlap;
    });
    if (!same) kept.push(f);
  }
  return kept;
}

/** 絵を右に turns×90度 回して見つけた四角を、回す前の場所にもどす。w・h は 回した後の絵の大きさ */
export function turnBack(f: Face, turns: number, w: number, h: number): Face {
  if (turns === 1) return { x: f.y, y: w - f.x - f.w, w: f.h, h: f.w, score: f.score };
  if (turns === 3) return { x: h - f.y - f.h, y: f.x, w: f.h, h: f.w, score: f.score };
  return f;
}

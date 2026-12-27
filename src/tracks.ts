import type { Face } from './yunet';

/** ある時刻(秒)の、顔の場所 */
export interface Key {
  t: number;
  face: Face;
}

/** AI が見た 1場面 */
export interface Look {
  t: number;
  faces: Face[];
  /** ここで 場面が切りかわったか */
  cut: boolean;
}

/** 顔が見えなくなっても、この秒数までは 同じ顔とみなして つなぐ */
const MAX_GAP = 1.2;
/** 見つけた時刻の 前と後ろを、この秒数だけ 長めにかくす */
export const HOLD = 0.6;

/**
 * 場面ごとに見つけた顔を、時間の順につないで「同じ顔の動き」にする。
 * 場面が切りかわったら つながない(ちがう人を 同じ人とまちがえて、出してしまわないように)
 */
export function linkFaces(looks: Look[]): Key[][] {
  const done: Key[][] = [];
  let open: Key[][] = [];
  for (const { t, faces, cut } of looks) {
    if (cut) {
      done.push(...open);
      open = [];
    }
    const still = open.filter((k) => t - k[k.length - 1].t <= MAX_GAP);
    done.push(...open.filter((k) => !still.includes(k)));
    open = still;
    const pairs: { far: number; keys: Key[]; face: Face }[] = [];
    for (const keys of open) {
      const last = keys[keys.length - 1];
      const a = last.face;
      for (const b of faces) {
        const size = Math.max(a.w, a.h, b.w, b.h);
        const ratio = size / Math.min(Math.max(a.w, a.h), Math.max(b.w, b.h));
        const far = Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2) / size;
        if (ratio < 1.8 && far < 0.6 + (t - last.t) * 0.5) pairs.push({ far, keys, face: b });
      }
    }
    pairs.sort((p, q) => p.far - q.far);
    const usedKeys = new Set<Key[]>();
    const usedFaces = new Set<Face>();
    for (const { keys, face } of pairs) {
      if (usedKeys.has(keys) || usedFaces.has(face)) continue;
      usedKeys.add(keys);
      usedFaces.add(face);
      keys.push({ t, face });
    }
    for (const face of faces) if (!usedFaces.has(face)) open.push([{ t, face }]);
  }
  done.push(...open);
  // 一瞬だけの あやしいものは のぞく。はっきり顔に見えたものは 一瞬でも残す
  return done
    .filter((k) => k.length > 1 || k[0].face.score >= 0.75)
    .sort((a, b) => a[0].t - b[0].t);
}

/** その時刻の 顔の場所。あいだの時刻は なめらかにつなぐ。出ていない時刻は null */
export function faceAt(keys: Key[], t: number, from: number, to: number): Face | null {
  if (t < from || t > to || !keys.length) return null;
  if (t <= keys[0].t) return keys[0].face;
  const i = keys.findIndex((k) => k.t >= t);
  if (i < 0) return keys[keys.length - 1].face;
  const a = keys[i - 1];
  const b = keys[i];
  const p = (t - a.t) / (b.t - a.t);
  const mix = (m: number, n: number) => m + (n - m) * p;
  return {
    x: mix(a.face.x, b.face.x),
    y: mix(a.face.y, b.face.y),
    w: mix(a.face.w, b.face.w),
    h: mix(a.face.h, b.face.h),
    score: 1,
  };
}

/** その時刻の場所を 書きこむ(近い時刻の記録は 入れかえる) */
export function setKey(keys: Key[], t: number, face: Face): Key[] {
  return [...keys.filter((k) => Math.abs(k.t - t) > 0.04), { t, face }].sort((a, b) => a.t - b.t);
}

/** 動画は 顔が動くので、写真より ひとまわり大きくかくす */
export function grow(face: Face, times: number): Face {
  const w = face.w * times;
  const h = face.h * times;
  return { ...face, x: face.x - (w - face.w) / 2, y: face.y - (h - face.h) / 2, w, h };
}

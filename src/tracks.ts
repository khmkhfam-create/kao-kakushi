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
/** 見つけた時刻の 前と後ろを、長めにかくす秒数。止まっている顔は長く、速い顔は短く */
const HOLD_STILL = 0.4;
const HOLD_FAST = 0.2;
/** 画面のはしから出ていく(入ってくる)顔は、この秒数まで 画面の外に出きるまで かくす */
const HOLD_LEAVING = 0.5;

/** 動画に出てくる 1つの顔の動きと、かくし始め・終わりの時刻 */
export interface Track {
  keys: Key[];
  from: number;
  to: number;
}

const middle = (f: Face) => ({ x: f.x + f.w / 2, y: f.y + f.h / 2 });
const bigSide = (f: Face) => Math.max(f.w, f.h);

/** 1秒に どれだけ動くか。となりの1回だけだと ゆれるので、少し離れた時刻とくらべる */
function speed(keys: Key[], atEnd: boolean): { x: number; y: number; grow: number } {
  const list = atEnd ? [...keys].reverse() : keys;
  const a = list[0];
  const b = list.find((k) => Math.abs(k.t - a.t) >= 0.09) ?? list[list.length - 1];
  const dt = a.t - b.t;
  if (!dt) return { x: 0, y: 0, grow: 0 };
  const p = middle(a.face);
  const q = middle(b.face);
  return { x: (p.x - q.x) / dt, y: (p.y - q.y) / dt, grow: Math.log(bigSide(a.face) / bigSide(b.face)) / dt };
}

/** 動きをそのまま続けたら、dt 秒後(マイナスなら前)に どこにいるか */
function goOn(face: Face, v: { x: number; y: number; grow: number }, dt: number): Face {
  const times = Math.min(1.5, Math.max(0.67, Math.exp(v.grow * dt)));
  const g = grow(face, times);
  return { ...g, x: g.x + v.x * dt, y: g.y + v.y * dt };
}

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
      const gap = t - last.t;
      // 同じ向きに動き続けているとみて、いまいるはずの場所とくらべる
      const a = goOn(last.face, speed(keys, true), Math.min(gap, 0.4));
      for (const b of faces) {
        const size = Math.max(a.w, a.h, b.w, b.h);
        const ratio = size / Math.min(Math.max(a.w, a.h), Math.max(b.w, b.h));
        const far = Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2) / size;
        if (ratio < 1.8 && far < 0.6 + gap * 0.5) pairs.push({ far, keys, face: b });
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
    .filter((k) => {
      const best = Math.max(...k.map((x) => x.face.score));
      return k.length > 2 || best >= (k.length > 1 ? 0.7 : 0.8);
    })
    .sort((a, b) => a[0].t - b[0].t);
}

/**
 * かくし始めと 終わりを決める。前後の長めにかくす分も、止めておかずに 顔の動きに合わせる。
 * 画面のはしで 半分だけ見えている顔は AI が見つけにくいので、外に出きるまで かくす。
 * cuts は 場面が切りかわった時刻。そこを こえて かくし続けない
 */
export function finish(keys: Key[], cuts: { before: number; after: number }[], width = Infinity, height = Infinity): Track {
  const first = keys[0];
  const last = keys[keys.length - 1];
  const edge = (atEnd: boolean) => {
    const k = atEnd ? last : first;
    const v = speed(keys, atEnd);
    const fast = Math.hypot(v.x, v.y) / bigSide(k.face);
    // 1秒に 顔0.3個分までは「止まっている」、1.5個分からは「速い」とみなす
    const p = Math.min(1, Math.max(0, (fast - 0.3) / 1.2));
    let hold = HOLD_STILL + (HOLD_FAST - HOLD_STILL) * p;
    const outside = (dt: number) => {
      const f = goOn(k.face, v, atEnd ? dt : -dt);
      return f.x > width || f.y > height || f.x + f.w < 0 || f.y + f.h < 0;
    };
    if (fast > 0.3 && outside(HOLD_LEAVING)) while (!outside(hold)) hold += 0.02;
    let t = atEnd ? k.t + hold : k.t - hold;
    for (const c of cuts) {
      if (atEnd && c.before >= k.t) t = Math.min(t, c.after);
      if (!atEnd && c.after <= k.t) t = Math.max(t, c.before);
    }
    // 予想した場所なので 点数は 0。小さな絵には、本当に見つけた顔だけを使う
    return { t, face: { ...goOn(k.face, v, t - k.t), score: 0 } };
  };
  const a = edge(false);
  const b = edge(true);
  return { keys: [...(a.t < first.t ? [a] : []), ...keys, ...(b.t > last.t ? [b] : [])], from: a.t, to: b.t };
}

/**
 * 見失った顔と、すぐ近くで また見つかった顔のあいだを うめる。
 * 横を向いたときなどに AI が見失っても、顔が出ないようにするため。
 * 別の人かもしれないので 1つにはまとめず、前の顔の かくす時間だけを のばす
 */
export function bridge(tracks: Key[][], cuts: { before: number; after: number }[]): Key[][] {
  return tracks.map((a) => {
    const last = a[a.length - 1];
    const v = speed(a, true);
    let best: { near: number; key: Key } | null = null;
    for (const b of tracks) {
      const first = b[0];
      const gap = first.t - last.t;
      if (b === a || gap <= 0 || gap > MAX_GAP || cuts.some((c) => c.after > last.t && c.after <= first.t)) continue;
      const size = Math.max(bigSide(last.face), bigSide(first.face));
      if (size / Math.min(bigSide(last.face), bigSide(first.face)) > 2.2) continue;
      const q = middle(first.face);
      const far = (f: Face) => Math.hypot(middle(f).x - q.x, middle(f).y - q.y) / size;
      const near = Math.min(far(last.face), far(goOn(last.face, v, Math.min(gap, 0.4))));
      if (near < 1 + gap && (!best || near + gap < best.near)) best = { near: near + gap, key: first };
    }
    return best ? [...a, best.key] : a;
  });
}

/** 顔が急に出たり消えたりした所の となりを、細かく調べるための時刻 */
export function edgesToCheck(tracks: Key[][], times: number[], step: number, max: number): number[] {
  const out = new Set<number>();
  const add = (i: number) => {
    if (i < 0 || i + 1 >= times.length) return;
    for (let t = times[i] + step; t < times[i + 1] - step / 2; t += step) out.add(t);
  };
  for (const k of tracks) {
    add(times.indexOf(k[0].t) - 1);
    add(times.indexOf(k[k.length - 1].t));
  }
  const all = [...out].sort((a, b) => a - b);
  // 多すぎるときは、動画ぜんたいから まんべんなく えらぶ
  return all.length <= max ? all : Array.from({ length: max }, (_, i) => all[Math.floor((i * all.length) / max)]);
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

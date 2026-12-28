import { faceAt, grow, setKey, type Key } from './tracks';
import type { Face } from './yunet';

/** 写真の中の、かくす場所 1つ */
export interface Cover {
  id: number;
  /** 写真での場所。動画では「はじめの場所」 */
  face: Face;
  /** 動画のとき：動きと、かくし始め・終わりの時刻 */
  move?: { keys: Key[]; from: number; to: number };
  /** かくすか、出したままにするか */
  on: boolean;
  /** 自動で見つけた所の 大きさの倍率(ふつうは 1)。動画では、出ているあいだ ずっと同じ倍率 */
  size: number;
  /** 自分で足したものか */
  manual: boolean;
}

/** その時刻に かくす場所。動画で、その時刻に出ていなければ null */
export function placeOf(c: Cover, t: number): Face | null {
  const face = c.move ? faceAt(c.move.keys, t, c.move.from, c.move.to) : c.face;
  return face && c.size !== 1 ? grow(face, c.size) : face;
}

/** 自動で見つけた所を 小さくできる限度。これより小さいと、顔のはしが見えてしまう */
export const MIN_SIZE = 0.7;
export const MAX_SIZE = 3;

/** 「もどす」ために、いまのようすを写しておく(場所の記録は 書きかえずに 入れかえるので、浅い写しでよい) */
export const copyCovers = (covers: Cover[]): Cover[] => covers.map((c) => ({ ...c, ...(c.move ? { move: { ...c.move } } : {}) }));

/** 場所を変える。動画では「この時刻は ここ」と記録する */
export function putAt(c: Cover, t: number, face: Face) {
  if (c.move) c.move.keys = setKey(c.move.keys, t, face);
  else c.face = face;
}

/** 自分で足すときの はじめの大きさ。ほかの顔があれば まん中の大きさに合わせる */
export function firstSize(covers: Cover[], width: number, height: number): number {
  const sizes = covers.map((c) => Math.max(c.face.w, c.face.h)).sort((a, b) => a - b);
  return sizes.length ? sizes[Math.floor(sizes.length / 2)] : Math.min(width, height) * 0.16;
}

export const keep = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** まん中を (cx, cy) に置く。写真の外へは 出さない */
export function moveTo(face: Face, cx: number, cy: number, width: number, height: number): Face {
  return { ...face, x: keep(cx, 0, width) - face.w / 2, y: keep(cy, 0, height) - face.h / 2 };
}

/** まん中はそのままで、大きさを変える */
export function resize(face: Face, times: number, width: number, height: number): Face {
  const now = Math.max(face.w, face.h);
  const t = keep(now * times, Math.max(12, Math.min(width, height) * 0.015), Math.max(width, height)) / now;
  const w = face.w * t;
  const h = face.h * t;
  return { ...face, x: face.x + (face.w - w) / 2, y: face.y + (face.h - h) / 2, w, h };
}

export function summary(covers: Cover[], video = false): string {
  const on = covers.filter((c) => c.on).length;
  const off = covers.length - on;
  if (!covers.length) return '顔が見つかりませんでした。かくしたい所があれば、「かくす所を足す」を押してください。';
  if (!on) return 'かくしている所がありません。このままでは保存できません。';
  return `${video ? '動画ぜんたいで、' : ''}${on}か所をかくしています。${off ? `${off}か所は、出たままです。` : ''}`;
}

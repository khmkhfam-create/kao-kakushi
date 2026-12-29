import { describe, expect, it } from 'vitest';
import { copyCovers, firstSize, moveTo, placeOf, resize, summary, type Cover } from '../src/covers';
import { History } from '../src/history';
import { inAppBrowser, isApple } from '../src/device';
import { coverArea, mosaicFace, softFace } from '../src/mosaic';
import { limitSize, MAX_PIXELS, saveName } from '../src/photo';
import { inkBounds, stampBox } from '../src/stamp';
import { nextTime } from '../src/stepper';
import { bridge, edgesToCheck, faceAt, finish, linkFaces, setKey } from '../src/tracks';
import { decode, fitSize, mergeFaces, toInput, turnBack } from '../src/yunet';

const noise = (width: number, height: number) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i++) data[i] = i % 4 === 3 ? 255 : (i * 7919) % 256;
  return { data, width, height };
};

describe('モザイク', () => {
  it('かくす範囲の中は、すべてマスの平均の色になる', () => {
    const img = noise(200, 200);
    const before = img.data.slice();
    const face = { x: 60, y: 60, w: 80, h: 80, score: 1 };
    mosaicFace(img, face, 5);
    const { cx, cy, rx, ry } = coverArea(face);
    let same = 0;
    let total = 0;
    for (let y = 0; y < 200; y++)
      for (let x = 0; x < 199; x++) {
        const i = (y * 200 + x) * 4;
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 0.95) {
          total++;
          if (img.data[i] === img.data[i + 4]) same++;
        }
      }
    // となりと色がちがうのは、マスの境目だけ
    expect(same / total).toBeGreaterThan(0.9);
    // 遠い所は 変わらない
    expect(img.data.slice(0, 200 * 4 * 10)).toEqual(before.slice(0, 200 * 4 * 10));
  });

  it('写真のはしに はみ出した顔でも こわれない', () => {
    const img = noise(50, 50);
    mosaicFace(img, { x: -20, y: -20, w: 60, h: 60, score: 1 }, 5);
    mosaicFace(img, { x: 30, y: 30, w: 60, h: 60, score: 1 }, 5);
    expect(img.data[3]).toBe(255);
  });
});

describe('ふんわりモザイク', () => {
  const face = { x: 60, y: 60, w: 80, h: 80, score: 1 };
  const far = (x: number, y: number) => {
    const { cx, cy, rx, ry } = coverArea(face);
    return Math.hypot((x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry);
  };

  it('かくす範囲の中は なめらかで、もとの細かい模様が残らない', () => {
    const img = noise(200, 200);
    const before = img.data.slice();
    softFace(img, face, 5);
    let step = 0;
    let outside = 0;
    for (let y = 0; y < 200; y++)
      for (let x = 0; x < 199; x++) {
        const i = (y * 200 + x) * 4;
        if (far(x, y) < 1 && far(x + 1, y) < 1) step = Math.max(step, Math.abs(img.data[i] - img.data[i + 4]));
        if (far(x, y) > 1.41) outside = Math.max(outside, Math.abs(img.data[i] - before[i]));
      }
    expect(step).toBeLessThan(6);
    expect(outside).toBe(0);
  });

  it('1色の写真は 色が変わらない', () => {
    const img = { data: new Uint8ClampedArray(200 * 200 * 4).fill(200), width: 200, height: 200 };
    softFace(img, face, 5);
    expect(img.data.every((v) => Math.abs(v - 200) <= 1)).toBe(true);
  });

  it('写真のはしや 外の顔でも こわれない', () => {
    const img = noise(50, 50);
    for (const x of [-20, 30, 500]) softFace(img, { x, y: x, w: 60, h: 60, score: 1 }, 5);
    expect(img.data.every((v, i) => i % 4 !== 3 || v >= 254)).toBe(true);
  });
});

describe('顔を見つけるAIの計算', () => {
  it('枠は 32 の倍数になる', () => {
    expect(fitSize(4000, 3000, 640)).toEqual({ scale: 0.16, w: 640, h: 480, padW: 640, padH: 480 });
    expect(fitSize(100, 50, 640)).toMatchObject({ scale: 1, padW: 128, padH: 64 });
  });
  it('色を B・G・R の順にする', () => {
    expect([...toInput(new Uint8ClampedArray([1, 2, 3, 255]), 1, 1)]).toEqual([3, 2, 1]);
  });
  it('答えを 四角に直す', () => {
    const out: Record<string, Float32Array> = {};
    for (const s of [8, 16, 32]) {
      const n = (64 / s) ** 2;
      out[`cls_${s}`] = new Float32Array(n);
      out[`obj_${s}`] = new Float32Array(n);
      out[`bbox_${s}`] = new Float32Array(n * 4);
    }
    out.cls_16[5] = 1;
    out.obj_16[5] = 0.81;
    const [f] = decode(out, 64, 64, 0.6);
    expect(f).toMatchObject({ x: 8, y: 8, w: 16, h: 16 });
    expect(f.score).toBeCloseTo(0.9);
  });
  it('写真を倒して見つけた場所を もとにもどす', () => {
    // 100×60 の写真の (10,20) にある 30×10 の四角を、回した絵(60×100)の中の場所に直したもの
    const right = { x: 60 - 20 - 10, y: 10, w: 10, h: 30, score: 1 };
    const left = { x: 20, y: 100 - 10 - 30, w: 10, h: 30, score: 1 };
    const back = { x: 10, y: 20, w: 30, h: 10, score: 1 };
    expect(turnBack(right, 1, 60, 100)).toEqual(back);
    expect(turnBack(left, 3, 60, 100)).toEqual(back);
  });
  it('同じ顔は 1つに、別の顔は 別々に', () => {
    const a = { x: 0, y: 0, w: 10, h: 10, score: 0.7 };
    expect(mergeFaces([a, { ...a, x: 1, score: 0.9 }, { ...a, x: 30 }])).toHaveLength(2);
  });
});

it('大きすぎる写真だけ 小さくする', () => {
  expect(limitSize(4000, 3000)).toEqual({ width: 4000, height: 3000, shrunk: false });
  const s = limitSize(12000, 9000);
  expect(s.shrunk).toBe(true);
  expect(s.width * s.height).toBeLessThanOrEqual(MAX_PIXELS);
});

it('保存の名前に もとの名前を使わない', () => {
  expect(saveName(new Date(2026, 0, 2, 3, 4, 5))).toBe('kao-kakushi-20260102-030405.jpg');
});

it('スマホの種類を 見分ける', () => {
  expect(isApple('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0)', 5)).toBe(true);
  expect(isApple('Mozilla/5.0 (Macintosh)', 0)).toBe(false);
  expect(isApple('Mozilla/5.0 (Linux; Android 16)', 5)).toBe(false);
  expect(inAppBrowser('Mozilla/5.0 (iPhone) Safari Line/15.0')).toBe('line');
  expect(inAppBrowser('Mozilla/5.0 (Linux; Android 16) Chrome/140 Mobile Safari/537.36')).toBe(null);
});

describe('スタンプ', () => {
  it('絵のある所だけを切り出す', () => {
    const data = new Uint8ClampedArray(10 * 10 * 4);
    expect(inkBounds({ data, width: 10, height: 10 })).toBeNull();
    data[(3 * 10 + 2) * 4 + 3] = 255;
    data[(5 * 10 + 7) * 4 + 3] = 255;
    expect(inkBounds({ data, width: 10, height: 10 })).toEqual({ x: 2, y: 3, w: 6, h: 3 });
  });
  it('かくす範囲を おおう', () => {
    const face = { x: 100, y: 100, w: 50, h: 60, score: 1 };
    const { cx, cy, rx, ry } = coverArea(face);
    for (const [w, h] of [[100, 100], [200, 100], [100, 180]]) {
      const b = stampBox(face, w, h);
      expect(b.x).toBeLessThanOrEqual(cx - rx);
      expect(b.y).toBeLessThanOrEqual(cy - ry);
      expect(b.x + b.w).toBeGreaterThanOrEqual(cx + rx);
      expect(b.y + b.h).toBeGreaterThanOrEqual(cy + ry);
    }
  });
});

describe('かくす所', () => {
  const face = { x: 40, y: 40, w: 20, h: 20, score: 1 };
  const cover = (on: boolean): Cover => ({ id: 1, face, size: 1, on, manual: false });
  it('動かしても 写真の外に出ない', () => {
    expect(moveTo(face, -50, 500, 100, 100)).toMatchObject({ x: -10, y: 90 });
  });
  it('大きさを変えても まん中は同じ。小さすぎ・大きすぎにならない', () => {
    expect(resize(face, 2, 100, 100)).toMatchObject({ x: 30, y: 30, w: 40, h: 40 });
    expect(resize(face, 0.001, 100, 100).w).toBe(12);
    expect(resize(face, 1000, 100, 100).w).toBe(100);
  });
  it('はじめの大きさ', () => {
    expect(firstSize([], 1000, 500)).toBe(80);
    expect(firstSize([cover(true)], 1000, 500)).toBe(20);
  });
  it('数の説明', () => {
    expect(summary([cover(true), cover(false)])).toBe('1か所をかくしています。1か所は、出たままです。');
    expect(summary([cover(false)])).toContain('保存できません');
  });
});

describe('動画の中の顔', () => {
  const f = (x: number, score = 0.9) => ({ x, y: 0, w: 20, h: 20, score });
  it('動く顔を 1つにつなぐ。ちがう顔は 別々', () => {
    const tracks = linkFaces([0, 1, 2, 3].map((i) => ({ t: i / 8, cut: false, faces: [f(i * 5), f(200 - i * 5)] })));
    expect(tracks).toHaveLength(2);
    expect(tracks.map((k) => k.length)).toEqual([4, 4]);
  });
  it('少し見えなくなっても 同じ顔。長く見えなければ 別の顔', () => {
    const at = (t: number, faces = [f(0)]) => ({ t, cut: false, faces });
    expect(linkFaces([at(0), at(0.1), at(0.5, []), at(1), at(1.1)])).toHaveLength(1);
    expect(linkFaces([at(0), at(0.1), at(1, []), at(2), at(2.1)])).toHaveLength(2);
  });
  it('場面が切りかわったら、同じ場所でも 別の顔にする', () => {
    expect(linkFaces([0, 1, 2, 3].map((i) => ({ t: i / 8, cut: i === 2, faces: [f(0)] })))).toHaveLength(2);
  });
  it('一瞬だけの あやしいものは のぞく', () => {
    expect(linkFaces([{ t: 0, cut: false, faces: [f(0, 0.62), f(100, 0.9)] }])).toHaveLength(1);
  });
  it('あいだの時刻は なめらかにつなぐ', () => {
    const keys = [{ t: 1, face: f(0) }, { t: 2, face: f(10) }];
    expect(faceAt(keys, 1.5, 0.5, 2.5)?.x).toBe(5);
    expect(faceAt(keys, 0.6, 0.5, 2.5)?.x).toBe(0);
    expect(faceAt(keys, 2.4, 0.5, 2.5)?.x).toBe(10);
    expect(faceAt(keys, 3, 0.5, 2.5)).toBeNull();
  });
  it('場所の記録は 時刻の順。同じ時刻は 入れかえる', () => {
    const keys = setKey(setKey([{ t: 1, face: f(0) }], 0.5, f(5)), 1.01, f(9));
    expect(keys.map((k) => k.face.x)).toEqual([5, 9]);
  });
});

describe('もどす・やり直す', () => {
  it('順番にもどり、順番にやり直せる', () => {
    const h = new History<string>();
    expect(h.undo('a')).toBeNull();
    h.remember('a', 1);
    h.remember('b', 2);
    expect(h.undo('c')).toEqual({ state: 'b', t: 2 });
    expect(h.undo('b')).toEqual({ state: 'a', t: 1 });
    expect(h.canUndo).toBe(false);
    expect(h.redo('a')).toEqual({ state: 'b', t: 1 });
    expect(h.redo('b')).toEqual({ state: 'c', t: 2 });
    expect(h.canRedo).toBe(false);
  });
  it('もどしたあとに 新しい作業をすると、やり直せなくなる', () => {
    const h = new History<string>();
    h.remember('a', 0);
    h.undo('b');
    h.remember('a', 0);
    expect(h.canRedo).toBe(false);
  });
  it('写したあとに変えても、写しは変わらない', () => {
    const face = { x: 0, y: 0, w: 10, h: 10, score: 1 };
    const now: Cover[] = [{ id: 1, face, size: 1, on: true, manual: true, move: { keys: [{ t: 0, face }], from: 0, to: 5 } }];
    const old = copyCovers(now);
    now[0].on = false;
    now[0].move!.to = 2;
    now[0].move!.keys = [];
    expect(old[0]).toMatchObject({ on: true, move: { to: 5, keys: [{ t: 0 }] } });
  });
  it('自動の所の倍率は、動画の どの時刻にも かかる', () => {
    const face = { x: 0, y: 0, w: 10, h: 10, score: 1 };
    const c: Cover = { id: 1, face, size: 2, on: true, manual: false, move: { keys: [{ t: 0, face }, { t: 1, face: { ...face, x: 10 } }], from: 0, to: 1 } };
    expect(placeOf(c, 0)).toMatchObject({ x: -5, w: 20 });
    expect(placeOf(c, 1)).toMatchObject({ x: 5, w: 20 });
  });
});

describe('速く動く顔', () => {
  const f = (x: number, y = 0) => ({ x, y, w: 20, h: 20, score: 0.9 });
  it('だんだん速くなっても 1つにつなぐ', () => {
    const looks = Array.from({ length: 12 }, (_, i) => ({ t: i / 30, cut: false, faces: [f(i * i * 1.5)] }));
    expect(linkFaces(looks)).toHaveLength(1);
  });
  it('止まっている顔は長めに、速い顔は短く 動きに合わせて かくす', () => {
    const still = finish([{ t: 5, face: f(0) }, { t: 5.2, face: f(0) }], []);
    expect(still.from).toBeCloseTo(4.6);
    expect(still.to).toBeCloseTo(5.6);
    const fast = finish([{ t: 5, face: f(0) }, { t: 5.1, face: f(10) }], []);
    expect(fast.from).toBeCloseTo(4.8);
    expect(fast.keys[0].face.x).toBeCloseTo(-20);
    expect(faceAt(fast.keys, 5.2, fast.from, fast.to)?.x).toBeCloseTo(20);
  });
  it('予想した場所は 点数 0（小さな絵に使わない）', () => {
    const t = finish([{ t: 5, face: f(0) }, { t: 5.1, face: f(10) }], []);
    expect(t.keys.map((k) => k.face.score)).toEqual([0, 0.9, 0.9, 0]);
  });
  it('画面の外へ出ていく顔は、出きるまで かくす', () => {
    const t = finish([{ t: 5, face: f(50) }, { t: 5.1, face: f(60) }], [], 100, 100);
    expect(t.to).toBeGreaterThan(5.48);
    expect(t.keys.at(-1)!.face.x).toBeGreaterThan(99);
  });
  it('場面の切りかわりを こえて かくさない', () => {
    const t = finish([{ t: 5, face: f(0) }, { t: 6, face: f(0) }], [{ before: 4.9, after: 5 }, { before: 6, after: 6.1 }]);
    expect(t.from).toBeCloseTo(4.9);
    expect(t.to).toBeCloseTo(6.1);
  });
  it('見失って すぐ近くで見つかったら、あいだも かくす。遠ければ そのまま', () => {
    const a = [{ t: 1, face: f(0) }, { t: 1.1, face: f(0) }];
    const near = [{ t: 1.6, face: f(15) }];
    const far = [{ t: 1.6, face: f(300) }];
    expect(bridge([a, near], [])[0].at(-1)).toEqual(near[0]);
    expect(bridge([a, far], [])[0]).toHaveLength(2);
    expect(bridge([a, near], [{ before: 1.2, after: 1.3 }])[0]).toHaveLength(2);
  });
  it('出始めと 消えぎわの となりだけを 細かく見る', () => {
    const times = [0, 0.1, 0.2, 0.3, 0.4];
    const got = edgesToCheck([[{ t: 0.2, face: f(0) }]], times, 0.05, 100);
    expect(got.map((t) => +t.toFixed(2))).toEqual([0.15, 0.25]);
    expect(edgesToCheck([[{ t: 0, face: f(0) }, { t: 0.4, face: f(0) }]], times, 0.05, 100)).toEqual([]);
  });
});

describe('0.1秒ずつ動かす', () => {
  it('目もりにそろえて 進む・もどる', () => {
    expect(nextTime(7.03, 1, 0, 8.4)).toBeCloseTo(7.1);
    expect(nextTime(7.03, -1, 0, 8.4)).toBeCloseTo(7);
    expect(nextTime(2.5, 1, 0.5, 8)).toBeCloseTo(2.6);
  });
  it('100回進んで100回もどると、もとの時刻', () => {
    let t = 0;
    for (let i = 0; i < 100; i++) t = nextTime(t, 1, 0, 30);
    expect(t).toBeCloseTo(10);
    for (let i = 0; i < 100; i++) t = nextTime(t, -1, 0, 30);
    expect(t).toBe(0);
  });
  it('はじめと終わりで止まる', () => {
    expect(nextTime(0, -1, 0, 5)).toBe(0);
    expect(nextTime(4.98, 1, 0, 4.98)).toBe(4.98);
    expect(nextTime(4.98, -1, 0, 4.98)).toBeCloseTo(4.9);
  });
});

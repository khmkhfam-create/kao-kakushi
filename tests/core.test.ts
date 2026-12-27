import { describe, expect, it } from 'vitest';
import { firstSize, moveTo, resize, summary, type Cover } from '../src/covers';
import { inAppBrowser, isApple } from '../src/device';
import { coverArea, mosaicFace } from '../src/mosaic';
import { limitSize, MAX_PIXELS, saveName } from '../src/photo';
import { inkBounds, stampBox } from '../src/stamp';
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
  const cover = (on: boolean): Cover => ({ id: 1, face, on, manual: false });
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

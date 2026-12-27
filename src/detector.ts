import type * as Ort from 'onnxruntime-web';
import { decode, fitSize, mergeFaces, toInput, turnBack, type Face } from './yunet';

/**
 * 小さい顔も 大きい顔も見つけるため、写真の大きさを変えて 何回か見る。
 * turns: 寝ころんだ人の顔も見つけるため、写真を右に 90度×turns 回して見る。
 * minScore: これより「顔らしさ」が低いものは 顔とみなさない
 */
interface LookPlan {
  side: number;
  turns: number;
  minScore: number;
}

const LOOKS: LookPlan[] = [
  { side: 320, turns: 0, minScore: 0.6 },
  { side: 640, turns: 0, minScore: 0.6 },
  { side: 1280, turns: 0, minScore: 0.6 },
  { side: 1920, turns: 0, minScore: 0.6 },
  { side: 320, turns: 1, minScore: 0.7 },
  { side: 640, turns: 1, minScore: 0.7 },
  { side: 1280, turns: 1, minScore: 0.7 },
  { side: 320, turns: 3, minScore: 0.7 },
  { side: 640, turns: 3, minScore: 0.7 },
  { side: 1280, turns: 3, minScore: 0.7 },
];

/** 動画は 何百回も見るので、回数をへらす */
export const VIDEO_LOOKS: LookPlan[] = [
  { side: 320, turns: 0, minScore: 0.6 },
  { side: 640, turns: 0, minScore: 0.6 },
];
/** 小さい顔と 寝ころんだ向きの顔は、時々だけ さがす */
export const VIDEO_LOOKS_CAREFUL: LookPlan[] = [
  { side: 320, turns: 0, minScore: 0.6 },
  { side: 640, turns: 0, minScore: 0.6 },
  { side: 960, turns: 0, minScore: 0.6 },
  { side: 480, turns: 1, minScore: 0.75 },
  { side: 480, turns: 3, minScore: 0.75 },
];

let ready: Promise<{ ort: typeof Ort; session: Ort.InferenceSession }> | null = null;

/** AI の道具を、このアプリと同じ場所から受け取る(ほかのサイトは使わない) */
export function loadDetector() {
  ready ??= (async () => {
    const dir = new URL(`${__AI_DIR__}/`, document.baseURI).href;
    const ort = (await import(/* @vite-ignore */ `${dir}ort.wasm.min.mjs`)) as typeof Ort;
    ort.env.wasm.wasmPaths = dir;
    ort.env.wasm.numThreads = 1;
    const session = await ort.InferenceSession.create(`${dir}yunet.onnx`, { executionProviders: ['wasm'] });
    return { ort, session };
  })();
  // 失敗したら、次に もう一度ためせるようにする
  ready.catch(() => (ready = null));
  return ready;
}

/** AI に渡す絵を かく紙。何度も作ると遅いので 使い回す */
const work = document.createElement('canvas');
const workCtx = work.getContext('2d', { willReadFrequently: true })!;

export async function detectFaces(photo: HTMLCanvasElement, plan = LOOKS): Promise<Face[]> {
  const { ort, session } = await loadDetector();
  const found: Face[] = [];
  const longest = Math.max(photo.width, photo.height);
  for (const { side, turns, minScore } of plan) {
    // 写真より ずっと大きな枠で見ても、同じことの くり返しになる
    if (side > 320 && side / 2 >= longest) continue;
    const sideways = turns % 2 === 1;
    const { scale, w, h, padW, padH } = fitSize(
      sideways ? photo.height : photo.width,
      sideways ? photo.width : photo.height,
      side,
    );
    work.width = padW;
    work.height = padH;
    const ctx = workCtx;
    ctx.resetTransform();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, padW, padH);
    ctx.imageSmoothingQuality = 'high';
    if (turns === 1) ctx.setTransform(0, 1, -1, 0, w, 0);
    if (turns === 3) ctx.setTransform(0, -1, 1, 0, 0, h);
    ctx.drawImage(photo, 0, 0, sideways ? h : w, sideways ? w : h);
    const input = toInput(ctx.getImageData(0, 0, padW, padH).data, padW, padH);
    const result = await session.run({ input: new ort.Tensor('float32', input, [1, 3, padH, padW]) });
    const out: Record<string, Float32Array> = {};
    for (const [name, t] of Object.entries(result)) out[name] = t.data as Float32Array;
    for (const f of decode(out, padW, padH, minScore)) {
      const b = turnBack(f, turns, w, h);
      found.push({ x: b.x / scale, y: b.y / scale, w: b.w / scale, h: b.h / scale, score: b.score });
    }
    // 画面が かたまって見えないように、ひと息おく
    await new Promise((r) => setTimeout(r));
  }
  work.width = work.height = 1;
  return mergeFaces(found);
}

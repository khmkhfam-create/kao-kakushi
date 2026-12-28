import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  CanvasSink,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  canEncodeVideo,
  type InputVideoTrack,
} from 'mediabunny';
import { detectFaces, VIDEO_LOOKS, VIDEO_LOOKS_CAREFUL } from './detector';
import { bridge, edgesToCheck, finish, grow, linkFaces, type Look, type Track } from './tracks';

/** あつかえる長さ(秒)。スマホの写真アプリの「30秒」は 少しはみ出すことがあるので 1秒おまけする */
export const MAX_SECONDS = 30;
const LONG_SIDE = 1920;
const LOOK_SIDE = 960;
/** 1秒に何回 顔をさがすか */
const LOOKS_PER_SECOND = 8;

/** 画面に そのまま出してよい 説明つきのエラー */
export class VideoProblem extends Error {}

export interface Video {
  input: Input;
  track: InputVideoTrack;
  width: number;
  height: number;
  /** はじまりと 終わりの時刻(秒) */
  start: number;
  end: number;
  fps: number;
  hasSound: boolean;
  frames: CanvasSink;
}

export const canUseVideo = () => typeof VideoDecoder !== 'undefined' && typeof VideoEncoder !== 'undefined';

export async function openVideo(file: File): Promise<Video> {
  if (!canUseVideo()) {
    throw new VideoProblem('このブラウザでは、動画をあつかえません。iPhone は iOS 16.4 以上の Safari、Android は新しい Chrome で開いてください。写真なら使えます。');
  }
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new VideoProblem('この動画の形は、読めませんでした。MP4 か MOV の動画でためしてください。');
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new VideoProblem('このファイルには、映像が入っていませんでした。');
    const start = await track.getFirstTimestamp();
    const end = await track.computeDuration();
    if (end - start > MAX_SECONDS + 1) {
      throw new VideoProblem(`この動画は ${Math.round(end - start)}秒あります。${MAX_SECONDS}秒までの動画に対応しています。スマホの写真アプリで短く切ってから、もう一度えらんでください。`);
    }
    if (!(await track.canDecode())) {
      throw new VideoProblem('この動画の記録のしかた（コーデック）は、このスマホのブラウザでは読めませんでした。別の動画でためしてください。');
    }
    const w = await track.getDisplayWidth();
    const h = await track.getDisplayHeight();
    const scale = Math.min(1, LONG_SIDE / Math.max(w, h));
    const even = (v: number) => Math.max(2, Math.round((v * scale) / 2) * 2);
    const width = even(w);
    const height = even(h);
    if (!(await canEncodeVideo('avc', { width, height }))) {
      throw new VideoProblem('このスマホのブラウザでは、この大きさの動画を作れませんでした。小さい画質の動画でためしてください。');
    }
    const stats = await track.computePacketStats(90);
    return {
      input,
      track,
      width,
      height,
      start,
      end,
      fps: stats.averagePacketRate,
      hasSound: (await input.getAudioTracks()).length > 0,
      frames: new CanvasSink(track, { width, height, fit: 'fill', poolSize: 1 }),
    };
  } catch (e) {
    input.dispose();
    throw e;
  }
}

export async function frameAt(v: Video, t: number): Promise<HTMLCanvasElement | null> {
  const got = await v.frames.getCanvas(Math.max(v.start, t));
  return (got?.canvas as HTMLCanvasElement) ?? null;
}

function smallSink(v: Video) {
  const scale = Math.min(1, LOOK_SIDE / Math.max(v.width, v.height));
  const width = Math.round(v.width * scale);
  const height = Math.round(v.height * scale);
  return { sink: new CanvasSink(v.track, { width, height, fit: 'fill', poolSize: 2 }), back: v.width / width };
}

interface Seen extends Look {
  /** 場面が切りかわったかを くらべるための、とても小さな絵 */
  tiny: Uint8ClampedArray;
}

/** となりどうしをくらべて、場面の切りかわりに 印をつける */
function markCuts(looks: Seen[]) {
  looks.forEach((l, i) => (l.cut = i > 0 && difference(looks[i - 1].tiny, l.tiny) > 28));
}

/** 動画ぜんたいから 顔をさがして、同じ顔の動きに まとめる */
export async function findFaces(v: Video, onProgress: (p: number) => void, signal: AbortSignal): Promise<Track[]> {
  const { sink, back } = smallSink(v);
  const tiny = document.createElement('canvas');
  tiny.width = tiny.height = 16;
  const tinyCtx = tiny.getContext('2d', { willReadFrequently: true })!;
  tinyCtx.imageSmoothingQuality = 'high';
  const page = document.createElement('canvas');
  const pageCtx = page.getContext('2d', { willReadFrequently: true })!;

  const lookAt = async (times: number[], careful: (i: number) => boolean, progress: (p: number) => void): Promise<Seen[]> => {
    const looks: Seen[] = [];
    let i = 0;
    for await (const got of sink.canvasesAtTimestamps(times)) {
      signal.throwIfAborted();
      if (got) {
        // 何度も読みとるので、はじめに 1回だけ 読みやすい紙へ写す
        if (page.width !== got.canvas.width || page.height !== got.canvas.height) {
          page.width = got.canvas.width;
          page.height = got.canvas.height;
        }
        pageCtx.drawImage(got.canvas, 0, 0);
        tinyCtx.drawImage(page, 0, 0, 16, 16);
        const faces = await detectFaces(page, careful(i) ? VIDEO_LOOKS_CAREFUL : VIDEO_LOOKS);
        looks.push({
          t: times[i],
          cut: false,
          tiny: tinyCtx.getImageData(0, 0, 16, 16).data,
          faces: faces.map((f) => ({ x: f.x * back, y: f.y * back, w: f.w * back, h: f.h * back, score: f.score })),
        });
      }
      progress(++i / times.length);
      await new Promise((r) => setTimeout(r));
    }
    return looks;
  };

  const times: number[] = [];
  for (let t = v.start; t < v.end; t += 1 / LOOKS_PER_SECOND) times.push(t);
  let looks = await lookAt(times, (i) => i % 4 === 0, (p) => onProgress(p * 0.65));
  markCuts(looks);
  // 顔が急に出たり消えたりした所は、速く動いて見失ったのかもしれない。そのまわりだけ 細かく見直す
  const step = 1 / Math.min(30, Math.max(8, v.fps));
  const more = edgesToCheck(linkFaces(looks), times, step, times.length);
  if (more.length) {
    looks = [...looks, ...(await lookAt(more, () => true, (p) => onProgress(0.65 + p * 0.35)))].sort((a, b) => a.t - b.t);
    markCuts(looks);
  }
  const cuts = looks.flatMap((l, i) => (l.cut ? [{ before: looks[i - 1].t, after: l.t }] : []));
  return bridge(linkFaces(looks), cuts)
    .map((keys) => finish(keys, cuts, v.width, v.height))
    .map((track) => ({ ...track, keys: track.keys.map((k) => ({ t: k.t, face: grow(k.face, 1.15) })) }));
}

export function difference(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / ((a.length * 3) / 4);
}

/** それぞれの顔が いちばんはっきり写っている所を、小さな絵にする */
export async function facePictures(v: Video, tracks: Track[]): Promise<{ t: number; picture: HTMLCanvasElement }[]> {
  const { sink, back } = smallSink(v);
  const best = tracks.map(({ keys }, n) => ({ n, ...keys.reduce((a, b) => (b.face.score * b.face.w > a.face.score * a.face.w ? b : a)) }));
  best.sort((a, b) => a.t - b.t);
  const out: { t: number; picture: HTMLCanvasElement }[] = [];
  let i = 0;
  for await (const got of sink.canvasesAtTimestamps(best.map((b) => b.t))) {
    const { n, t, face } = best[i++];
    const picture = document.createElement('canvas');
    picture.width = picture.height = 112;
    const side = Math.max(face.w, face.h) * 1.3;
    if (got) {
      picture.getContext('2d')!.drawImage(
        got.canvas, (face.x + face.w / 2 - side / 2) / back, (face.y + face.h / 2 - side / 2) / back, side / back, side / back, 0, 0, 112, 112,
      );
    }
    out[n] = { t, picture };
  }
  return out;
}

/** かくした動画を作る。音は そのまま写す */
export async function makeVideo(
  v: Video,
  paint: (ctx: CanvasRenderingContext2D, t: number) => void,
  onProgress: (p: number) => void,
  signal: AbortSignal,
): Promise<{ blob: Blob; soundLost: boolean }> {
  const target = new BufferTarget();
  const canvas = document.createElement('canvas');
  canvas.width = v.width;
  canvas.height = v.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  // できあがりの時刻は「いちばん早い映像か音の はじまり」が 0秒になるので、そのずれを直す
  const shift = Math.max(0, await v.input.getFirstTimestamp());
  const conversion = await Conversion.init({
    input: v.input,
    output: new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target }),
    tracks: 'primary',
    video: {
      codec: 'avc',
      forceTranscode: true,
      width: v.width,
      height: v.height,
      fit: 'fill',
      quality: new Quality('high'),
      // 回す印は使わず、絵そのものを 正しい向きにする
      allowTransformationMetadata: false,
      ...(v.fps > 35 ? { frameRate: 30 } : {}),
      process: (sample) => {
        sample.draw(ctx, 0, 0, v.width, v.height);
        paint(ctx, sample.timestamp + shift);
        return canvas;
      },
    },
    // 撮った場所や 機種などの情報は 写さない
    tags: () => ({}),
    showWarnings: false,
  });
  if (!conversion.isValid || !conversion.utilizedTracks.some((t) => t.isVideoTrack())) {
    throw new VideoProblem('このスマホのブラウザでは、この動画を作り直せませんでした。別の動画でためしてください。');
  }
  const soundLost = v.hasSound && !conversion.utilizedTracks.some((t) => t.isAudioTrack());
  conversion.onProgress = onProgress;
  const stop = () => void conversion.cancel();
  signal.addEventListener('abort', stop);
  try {
    await conversion.execute();
  } finally {
    signal.removeEventListener('abort', stop);
  }
  signal.throwIfAborted();
  return { blob: new Blob([target.buffer!], { type: 'video/mp4' }), soundLost };
}

import './styles.css';
import { copyCovers, firstSize, keep, MAX_SIZE, MIN_SIZE, moveTo, placeOf, putAt, resize, summary, type Cover } from './covers';
import { detectFaces, loadDetector } from './detector';
import { inAppBrowser, isApple } from './device';
import { History, type Step } from './history';
import { coverArea, mosaicFace, reach, softFace } from './mosaic';
import { readPhoto, saveName, toJpeg } from './photo';
import { emojiStamp, stampBox, trim } from './stamp';
import { holdButton, nextTime } from './stepper';
import type { Face } from './yunet';
import type { Video } from './video';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const view = $<HTMLCanvasElement>('view');
const stage = $('stage');
const marks = $('marks');
const file = $<HTMLInputElement>('file');
const ownFile = $<HTMLInputElement>('own-file');
const save = $<HTMLButtonElement>('save');
const compare = $<HTMLButtonElement>('compare');
const add = $<HTMLButtonElement>('add');

const EMOJIS = ['😊', '😂', '😎', '🥰', '🐶', '🐱', '🐻', '🐰', '🌸', '⭐'];

let photo: HTMLCanvasElement | null = null;
let covers: Cover[] = [];
let nextId = 1;
/** いま えらんでいる所 */
let chosen: Cover | null = null;
let adding = false;
const history = new History<Cover[]>();
let shrunk = false;
let showOriginal = false;
let ownStamp: HTMLCanvasElement | null = null;
let ready: Blob | null = null;
/** 動画のとき。video.ts は大きいので、動画をえらんだ時に はじめて読みこむ */
let video: Video | null = null;
let time = 0;
let stopper: AbortController | null = null;
let movie: { blob: Blob; url: string } | null = null;
/** 写真をえらび直したり かくし方を変えたとき、古い仕事の結果を使わないための番号 */
let job = 0;
let timer = 0;

function say(text: string, busy = false) {
  $('status').textContent = text;
  $('status').classList.toggle('busy', busy);
}
const saySummary = () => say(summary(covers, !!video) + (shrunk ? '（写真がとても大きいので、少し小さくしています）' : ''));

const picked = (name: string) => document.querySelector<HTMLInputElement>(`input[name=${name}]:checked`)!.value;

function currentStamp(): HTMLCanvasElement | null {
  if (picked('style') === 'emoji') return emojiStamp(picked('emoji'));
  if (picked('style') === 'image') return ownStamp;
  return null;
}

interface Mosaic {
  blocks: number;
  soft: boolean;
}
const currentMosaic = (): Mosaic => ({ blocks: Number(picked('power')), soft: picked('style') === 'soft' });

/** 顔のまわりだけを取り出して モザイクにする(写真ぜんぶを あつかうより ずっと軽い) */
function mosaicOn(ctx: CanvasRenderingContext2D, face: Face, { blocks, soft }: Mosaic) {
  const { cx, cy } = coverArea(face);
  const r = reach(face, blocks, soft);
  const x = Math.max(0, Math.floor(cx - r.x));
  const y = Math.max(0, Math.floor(cy - r.y));
  const w = Math.min(ctx.canvas.width, Math.ceil(cx + r.x)) - x;
  const h = Math.min(ctx.canvas.height, Math.ceil(cy + r.y)) - y;
  if (w <= 0 || h <= 0) return;
  const part = ctx.getImageData(x, y, w, h);
  (soft ? softFace : mosaicFace)(part, { ...face, x: face.x - x, y: face.y - y }, blocks);
  ctx.putImageData(part, x, y);
}

/** その時刻に かくす所を ぜんぶ かく。写真でも動画でも ここを通る */
function paint(ctx: CanvasRenderingContext2D, t: number, stamp: HTMLCanvasElement | null, mosaic: Mosaic) {
  const faces = covers
    .filter((c) => c.on)
    .map((c) => placeOf(c, t))
    .filter((f) => f !== null)
    .sort((a, b) => b.w * b.h - a.w * a.h);
  // スタンプの すきまから顔が見えないように、下にも 必ず モザイクをかける
  for (const f of faces) mosaicOn(ctx, f, stamp ? { blocks: 5, soft: false } : mosaic);
  if (!stamp) return;
  ctx.imageSmoothingQuality = 'high';
  for (const f of faces) {
    const b = stampBox(f, stamp.width, stamp.height);
    ctx.drawImage(stamp, b.x, b.y, b.w, b.h);
  }
}

function dropMovie() {
  if (movie) URL.revokeObjectURL(movie.url);
  movie = null;
  $('result').hidden = true;
  $<HTMLVideoElement>('movie').removeAttribute('src');
}

/** 画面の絵を かき直す。保存するのは 必ず かくした絵のほう */
function draw() {
  if (!photo) return;
  const mine = ++job;
  clearTimeout(timer);
  ready = null;
  save.disabled = true;
  const ctx = view.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(photo, 0, 0);
  if (!showOriginal) paint(ctx, time, currentStamp(), currentMosaic());
  const on = covers.filter((c) => c.on);
  if (video) {
    save.disabled = !on.length;
    return;
  }
  if (showOriginal) return;
  if (!on.length) return;
  // iPhone は ボタンを押した直後にしか 共有の画面を出せないので、先に作っておく。
  // 続けて直しているあいだは待ち、手が止まってから作る
  timer = window.setTimeout(async () => {
    try {
      const blob = await toJpeg(view);
      if (mine !== job) return;
      ready = blob;
      save.disabled = false;
    } catch (e) {
      console.error(e);
      if (mine === job) say('保存の準備ができませんでした。ほかのアプリを閉じて、写真をえらび直してください。');
    }
  }, 350);
}

function place(el: HTMLElement, face: Face) {
  const { cx, cy, rx, ry } = coverArea(face);
  el.style.left = `${(cx / view.width) * 100}%`;
  el.style.top = `${(cy / view.height) * 100}%`;
  el.style.width = `${((rx * 2) / view.width) * 100}%`;
  el.style.height = `${((ry * 2) / view.height) * 100}%`;
}

/** 顔の上に、タップできる わくを ならべる(わくは 保存する写真には 入らない) */
function drawMarks() {
  marks.hidden = showOriginal;
  // 小さいわくを上に置く(大きいわくに かくれて 押せなくならないように)
  const order = covers
    .map((c) => ({ c, face: placeOf(c, time) }))
    .filter((x): x is { c: Cover; face: Face } => x.face !== null)
    .sort((a, b) => b.face.w - a.face.w);
  marks.replaceChildren(
    ...order.map(({ c, face }, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.id = String(c.id);
      b.setAttribute('aria-pressed', String(c.on));
      b.setAttribute('aria-label', c.manual ? `自分で足した所 ${i + 1}` : `顔 ${i + 1}：${c.on ? 'かくす' : 'かくさない'}`);
      b.classList.toggle('chosen', c === chosen);
      place(b, face);
      b.addEventListener('click', () => tap(c));
      if (c === chosen && c.manual) {
        b.classList.add('movable');
        makeDraggable(b, c, face);
      }
      return b;
    }),
  );
  $('editor').hidden = !chosen || showOriginal;
  $('from-here').hidden = $('to-here').hidden = !video || !chosen?.manual;
  $('remove').hidden = !chosen?.manual;
  $('toggle').hidden = !!chosen?.manual;
  $('toggle').textContent = chosen?.on ? '出す' : 'かくす';
  $<HTMLButtonElement>('smaller').disabled = !!chosen && !chosen.manual && chosen.size <= MIN_SIZE;
  $<HTMLButtonElement>('bigger').disabled = !!chosen && !chosen.manual && chosen.size >= MAX_SIZE;
  $<HTMLButtonElement>('undo').disabled = !history.canUndo;
  $<HTMLButtonElement>('redo').disabled = !history.canRedo;
  if (chosen && !chosen.manual) {
    $('editor-text').textContent = video ? '大きさは、この顔が出ているあいだ、ずっと変わります' : '自動で見つけた顔です';
  } else if (chosen?.move) {
    const { from, to } = chosen.move;
    $('editor-text').textContent =
      `${sec(from)}〜${sec(to)}秒をかくします。相手が動くときは、場面を変えて、わくを指で動かしてください。あいだは自動でついていきます。`;
  } else $('editor-text').textContent = '指で動かせます';
  for (const b of $('people-list').children as HTMLCollectionOf<HTMLElement>) {
    const c = covers.find((x) => String(x.id) === b.dataset.id);
    if (!c) continue;
    b.setAttribute('aria-pressed', String(c.on));
    b.querySelector('span')!.textContent = c.on ? 'かくす' : '出す';
  }
}

/** 動画の はじまりから 何秒目か */
const sec = (t: number) => (t - (video?.start ?? 0)).toFixed(1);

function refresh() {
  dropMovie();
  drawMarks();
  draw();
  saySummary();
}

function tap(c: Cover) {
  if (chosen === c) return;
  chosen = c;
  drawMarks();
}

/** 何かを変える直前に かならず呼ぶ。at は、もどしたときに見せる場面 */
const remember = (at = time) => history.remember(copyCovers(covers), at);

/** もどす・やり直す。動画では、その作業をした場面に移る(何が変わったか 見えるように) */
function travel(step: Step<Cover[]> | null) {
  if (!step) return;
  covers = step.state;
  chosen = covers.find((c) => c.id === chosen?.id) ?? null;
  setAdding(false);
  setOriginal(false);
  refresh();
  if (video) void goTo(step.t);
}
$('undo').addEventListener('click', () => travel(history.undo(copyCovers(covers))));
$('redo').addEventListener('click', () => travel(history.redo(copyCovers(covers))));

function toggle(c: Cover, at = time) {
  remember(at);
  c.on = !c.on;
  refresh();
}
$('toggle').addEventListener('click', () => chosen && toggle(chosen));

function makeDraggable(el: HTMLElement, c: Cover, start: Face) {
  el.addEventListener('pointerdown', (down) => {
    if (!down.isPrimary) return;
    el.setPointerCapture(down.pointerId);
    const scale = view.width / view.clientWidth;
    let now = start;
    const move = (e: PointerEvent) => {
      const cx = start.x + start.w / 2 + (e.clientX - down.clientX) * scale;
      const cy = start.y + start.h / 2 + (e.clientY - down.clientY) * scale;
      now = moveTo(start, cx, cy, view.width, view.height);
      place(el, now);
    };
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      if (now === start) return;
      remember();
      putAt(c, time, now);
      refresh();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  });
}

function setAdding(on: boolean) {
  adding = on;
  stage.classList.toggle('adding', on);
  add.setAttribute('aria-pressed', String(on));
  add.textContent = on ? '足すのをやめる' : 'かくす所を足す';
}

function setOriginal(on: boolean) {
  showOriginal = on;
  const what = video ? '場面' : '写真';
  compare.textContent = on ? `かくした${what}にもどす` : `もとの${what}を見る`;
  compare.setAttribute('aria-pressed', String(on));
}

const isVideo = (f: File) => f.type.startsWith('video/') || (!f.type && /\.(mp4|mov|m4v|webm)$/i.test(f.name));

function showStage(width: number, height: number) {
  view.width = width;
  view.height = height;
  $('frame').style.setProperty('--ratio', String(width / height));
  stage.hidden = false;
  $('tools').hidden = false;
  $('history').hidden = false;
  $('pick-text').textContent = '別の写真・動画をえらぶ';
  save.textContent = video ? 'かくした動画を作る' : 'かくした写真を保存する';
  $('check-title').textContent = video ? '動画を作る前に、場面を動かして見てください。' : '保存する前に、写真のすみまで見てください。';
  setOriginal(false);
  refresh();
}

/** 時間のかかる仕事のあいだ、進みぐあいと「やめる」を出し、画面が暗くならないようにする */
async function longWork<T>(text: string, work: (onProgress: (p: number) => void, signal: AbortSignal) => Promise<T>): Promise<T> {
  const mine = new AbortController();
  stopper = mine;
  const lock = await navigator.wakeLock?.request('screen').catch(() => null);
  const bar = $<HTMLProgressElement>('progress');
  bar.value = 0;
  say(text, true);
  $('working').hidden = false;
  file.disabled = true;
  try {
    return await work((p) => (bar.value = p), mine.signal);
  } finally {
    $('working').hidden = true;
    file.disabled = false;
    stopper = null;
    void lock?.release();
  }
}

async function openMovie(chosenFile: File, mine: number) {
  say('動画を読みこんでいます…', true);
  const tool = await import('./video').catch(() => null);
  if (!tool) return say('動画の道具を受け取れませんでした。電波のよい所で、もう一度えらんでください。');
  let v: Video | null = null;
  try {
    v = await tool.openVideo(chosenFile);
    const opened = v;
    await loadDetector();
    const found = await longWork('動画の中の顔をさがしています…画面は、開いたままにしてください。', async (onProgress, signal) => {
      const tracks = await tool.findFaces(opened, onProgress, signal);
      return { tracks, pictures: await tool.facePictures(opened, tracks) };
    });
    const first = await tool.frameAt(v, v.start);
    if (mine !== job || !first) throw new Error('no frame');
    video = v;
    v = null;
    time = video.start;
    photo = first;
    shrunk = false;
    covers = found.tracks.map((track) => ({
      id: nextId++,
      face: track.keys[0].face,
      move: track,
      size: 1,
      on: true,
      manual: false,
    }));
    $('people-list').replaceChildren(
      ...covers.map((c, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.id = String(c.id);
        b.setAttribute('aria-label', `見つけた顔 ${i + 1}`);
        b.append(found.pictures[i].picture, document.createElement('span'));
        b.addEventListener('click', () => {
          // 「もどす」で 中身が入れかわるので、番号でさがす
          const now = covers.find((x) => x.id === c.id);
          chosen = null;
          if (now) toggle(now, found.pictures[i].t);
          void goTo(found.pictures[i].t);
        });
        return b;
      }),
    );
    $('people').hidden = !covers.length;
    const slider = $<HTMLInputElement>('time');
    slider.min = String(video.start);
    slider.max = String(range().end);
    $('timeline').hidden = false;
    showStage(video.width, video.height);
    showTime();
  } catch (e) {
    if ((e as Error).name === 'AbortError') return say('やめました。もう一度えらべます。');
    if (e instanceof tool.VideoProblem) return say(e.message);
    console.error(e);
    say('この動画は、うまく読めませんでした。短く切るか、別の動画でためしてください。');
  } finally {
    v?.input.dispose();
  }
}

/** 見られる場面の はじめと終わり(ちょうど終わりの時刻には 絵がないので、少し手前まで) */
const range = () => ({ start: video!.start, end: Math.max(video!.start, video!.end - 0.02) });

function showTime() {
  if (!video) return;
  $<HTMLInputElement>('time').value = String(time);
  $('time-text').textContent = `${sec(time)}秒 / ${sec(video.end)}秒`;
  const { start, end } = range();
  $<HTMLButtonElement>('back').disabled = time <= start;
  $<HTMLButtonElement>('forward').disabled = time >= end;
}

/** 場面を変える。指で すばやく動かしたときは、とちゅうを とばして 最後の場面だけ出す */
let wanted: number | null = null;
async function goTo(t: number) {
  const busy = wanted !== null;
  wanted = t;
  if (busy) return;
  const v = video;
  stage.setAttribute('aria-busy', 'true');
  try {
    const tool = await import('./video');
    while (wanted !== null && v && v === video) {
      const next: number = wanted;
      const frame = await tool.frameAt(v, next);
      if (v !== video) break;
      if (frame) {
        photo = frame;
        time = next;
        showTime();
        drawMarks();
        draw();
      }
      if (wanted === next) break;
    }
  } catch (e) {
    console.error(e);
  } finally {
    wanted = null;
    stage.setAttribute('aria-busy', 'false');
  }
}
$('time').addEventListener('input', () => void goTo(Number($<HTMLInputElement>('time').value)));
/** 絵が追いつく前に続けて押されても、押した回数だけ動くように、行き先から数える */
function stepScene(dir: 1 | -1): boolean {
  if (!video) return false;
  const { start, end } = range();
  const now = wanted ?? time;
  const to = nextTime(now, dir, start, end);
  if (to === now) return false;
  void goTo(to);
  return true;
}
holdButton($('back'), () => stepScene(-1));
holdButton($('forward'), () => stepScene(1));

const player = $<HTMLVideoElement>('movie');
let playerWanted: number | null = null;
function stepMovie(dir: 1 | -1): boolean {
  if (!Number.isFinite(player.duration)) return false;
  player.pause();
  const now = playerWanted ?? player.currentTime;
  const to = nextTime(now, dir, 0, Math.max(0, player.duration - 0.02));
  if (to === now) return false;
  playerWanted = to;
  // 前の場面が出る前に 次へ動かすと 絵が止まって見えるので、出てから動かす
  if (!player.seeking) player.currentTime = to;
  return true;
}
holdButton($('movie-back'), () => stepMovie(-1));
holdButton($('movie-forward'), () => stepMovie(1));
function showMovieTime() {
  const all = Number.isFinite(player.duration) ? player.duration : 0;
  $('movie-time').textContent = `${player.currentTime.toFixed(1)}秒 / ${all.toFixed(1)}秒`;
}
player.addEventListener('seeked', () => {
  if (playerWanted !== null && Math.abs(player.currentTime - playerWanted) > 0.01) player.currentTime = playerWanted;
  else playerWanted = null;
  showMovieTime();
});
for (const name of ['timeupdate', 'loadedmetadata']) player.addEventListener(name, showMovieTime);
player.addEventListener('play', () => (playerWanted = null));

$('cancel').addEventListener('click', () => stopper?.abort(new DOMException('stop', 'AbortError')));

async function makeMovie() {
  const v = video;
  if (!v) return;
  dropMovie();
  chosen = null;
  setAdding(false);
  setOriginal(false);
  drawMarks();
  draw();
  const stamp = currentStamp();
  const mosaic = currentMosaic();
  // 作っている とちゅうで 直されると 中身がまざるので、道具と わくを しまっておく
  $('tools').hidden = true;
  $('history').hidden = true;
  $('timeline').hidden = true;
  marks.hidden = true;
  const tool = await import('./video');
  try {
    const made = await longWork('動画を作っています…画面は、開いたままにしてください。', (onProgress, signal) =>
      tool.makeVideo(v, (ctx, t) => paint(ctx, t, stamp, mosaic), onProgress, signal),
    );
    movie = { blob: made.blob, url: URL.createObjectURL(made.blob) };
    $<HTMLVideoElement>('movie').src = movie.url;
    $('result').hidden = false;
    say(made.soundLost ? '動画ができました。ただし、このスマホでは音を残せませんでした。' : '動画ができました。下で見て、確かめてください。');
    $('result').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } catch (e) {
    if ((e as Error).name === 'AbortError' || (e as Error).name === 'ConversionCanceledError') say('動画を作るのをやめました。');
    else if (e instanceof tool.VideoProblem) say(e.message);
    else {
      console.error(e);
      say('動画を作れませんでした。ほかのアプリを閉じるか、短く切った動画でためしてください。');
    }
  } finally {
    $('tools').hidden = false;
    $('history').hidden = false;
    $('timeline').hidden = false;
    marks.hidden = false;
  }
}

async function open(chosenFile: File) {
  const mine = ++job;
  clearTimeout(timer);
  dropMovie();
  photo = null;
  video?.input.dispose();
  video = null;
  time = 0;
  covers = [];
  history.clear();
  ready = null;
  chosen = null;
  $('timeline').hidden = true;
  $('people').hidden = true;
  $('history').hidden = true;
  setOriginal(false);
  setAdding(false);
  $('tools').hidden = true;
  $('editor').hidden = true;
  stage.hidden = true;
  file.disabled = true;
  try {
    if (isVideo(chosenFile)) return await openMovie(chosenFile, mine);
    say('写真を読みこんでいます…', true);
    let read;
    try {
      read = await readPhoto(chosenFile);
    } catch {
      say('この写真は開けませんでした。別の写真か、JPEG・PNG の写真でためしてください。');
      return;
    }
    say('顔をさがしています…（はじめての時は、道具の受け取りに少し時間がかかります）', true);
    try {
      await loadDetector();
    } catch {
      say('顔を見つける道具を受け取れませんでした。電波のよい所で、もう一度写真をえらんでください。');
      return;
    }
    const found = await detectFaces(read.canvas);
    if (mine !== job) return;
    photo = read.canvas;
    covers = found.map((face) => ({ id: nextId++, face, size: 1, on: true, manual: false }));
    shrunk = read.shrunk;
    showStage(photo.width, photo.height);
  } catch (e) {
    console.error(e);
    say('うまくいきませんでした。ページを開き直して、もう一度ためしてください。');
  } finally {
    file.disabled = false;
  }
}

file.addEventListener('change', () => {
  const f = file.files?.[0];
  // 同じ写真を もう一度えらべるように、空にもどす
  file.value = '';
  if (f) void open(f);
});

add.addEventListener('click', () => {
  setOriginal(false);
  chosen = null;
  setAdding(!adding);
  drawMarks();
  draw();
  if (adding) {
    say(`${video ? '画面' : '写真'}の中の、かくしたい所をタップしてください。`);
    stage.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } else saySummary();
});

marks.addEventListener('click', (e) => {
  if (!adding) return;
  const area = view.getBoundingClientRect();
  const size = firstSize(covers, view.width, view.height);
  const blank: Face = { x: 0, y: 0, w: size, h: size, score: 1 };
  const cx = ((e.clientX - area.left) / area.width) * view.width;
  const cy = ((e.clientY - area.top) / area.height) * view.height;
  const face = moveTo(blank, cx, cy, view.width, view.height);
  chosen = {
    id: nextId++,
    face,
    size: 1,
    on: true,
    manual: true,
    ...(video ? { move: { keys: [{ t: time, face }], from: video.start, to: video.end } } : {}),
  };
  remember();
  covers.push(chosen);
  setAdding(false);
  refresh();
});

function scaleChosen(times: number) {
  if (!chosen) return;
  if (!chosen.manual) {
    remember();
    chosen.size = keep(chosen.size * times, MIN_SIZE, MAX_SIZE);
    refresh();
    return;
  }
  const face = placeOf(chosen, time);
  if (!face) return;
  remember();
  putAt(chosen, time, resize(face, times, view.width, view.height));
  refresh();
}
$('from-here').addEventListener('click', () => {
  if (!chosen?.move) return;
  remember();
  chosen.move.from = time;
  if (chosen.move.to < time) chosen.move.to = video!.end;
  refresh();
});
$('to-here').addEventListener('click', () => {
  if (!chosen?.move) return;
  remember();
  chosen.move.to = time;
  if (chosen.move.from > time) chosen.move.from = video!.start;
  refresh();
});
$('smaller').addEventListener('click', () => scaleChosen(1 / 1.2));
$('bigger').addEventListener('click', () => scaleChosen(1.2));
$('remove').addEventListener('click', () => {
  remember();
  covers = covers.filter((c) => c !== chosen);
  chosen = null;
  refresh();
});
$('done').addEventListener('click', () => {
  chosen = null;
  drawMarks();
});

for (const [i, emoji] of EMOJIS.entries()) {
  const label = document.createElement('label');
  const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'emoji', value: emoji, checked: i === 0 });
  const span = document.createElement('span');
  span.textContent = emoji;
  label.append(input, span);
  $('emojis').append(label);
}

function showStyle() {
  const style = picked('style');
  $('powers').hidden = style !== 'mosaic' && style !== 'soft';
  $('emojis').hidden = style !== 'emoji';
  $('own').hidden = style !== 'image';
}
for (const r of document.querySelectorAll('#tools input[type=radio]')) {
  r.addEventListener('change', () => {
    showStyle();
    dropMovie();
    draw();
  });
}
// 前にえらんだものを ブラウザが覚えていることがあるので、画面を合わせておく
showStyle();

ownFile.addEventListener('change', async () => {
  const f = ownFile.files?.[0];
  ownFile.value = '';
  if (!f) return;
  try {
    const { canvas } = await readPhoto(f, { max: 1_000_000, clear: true });
    const stamp = trim(canvas);
    if (!stamp) throw new Error('empty');
    ownStamp = stamp;
    $('own-text').textContent = '別の画像にかえる';
    dropMovie();
    draw();
    saySummary();
  } catch {
    say('この画像は、スタンプに使えませんでした。別の画像でためしてください。');
  }
});

compare.addEventListener('click', () => {
  setAdding(false);
  setOriginal(!showOriginal);
  drawMarks();
  draw();
});

async function saveFile(out: File, what: string) {
  if (isApple(navigator.userAgent, navigator.maxTouchPoints) && navigator.canShare?.({ files: [out] })) {
    try {
      await navigator.share({ files: [out] });
      say(`出てきた画面で「${what === '動画' ? 'ビデオ' : '画像'}を保存」をえらんだら、「写真」アプリに入っています。`);
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return say('保存をやめました。もう一度ためせます。');
      // 共有が使えないときは、下のダウンロードにする
    }
  }
  const url = URL.createObjectURL(out);
  const a = document.createElement('a');
  a.href = url;
  a.download = out.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  say(`保存を始めました。「ダウンロード」の中を見てください。もとの${what}はそのままです。`);
}

save.addEventListener('click', () => {
  if (video) void makeMovie();
  else if (ready) void saveFile(new File([ready], saveName(new Date()), { type: 'image/jpeg' }), '写真');
});
$('save-video').addEventListener('click', () => {
  if (movie) void saveFile(new File([movie.blob], saveName(new Date(), 'mp4'), { type: 'video/mp4' }), '動画');
});

const inApp = inAppBrowser(navigator.userAgent);
if (inApp) {
  $('inapp').hidden = false;
  $('inapp-text').textContent =
    inApp === 'line'
      ? 'LINE の中の画面では、保存できないことがあります。下のボタンから開き直してください。'
      : 'この画面では、保存できないことがあります。メニューから Safari か Chrome で開き直してください。';
  if (inApp === 'line') {
    const link = $<HTMLAnchorElement>('inapp-open');
    link.href = `${location.origin}${location.pathname}?openExternalBrowser=1`;
    link.hidden = false;
  }
}

// 写真をえらんでいる間に、道具を受け取っておく(失敗しても、写真をえらんだ時に もう一度ためす)
loadDetector().catch(() => {});

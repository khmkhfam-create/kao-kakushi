import './styles.css';
import { firstSize, moveTo, resize, summary, type Cover } from './covers';
import { detectFaces, loadDetector } from './detector';
import { inAppBrowser, isApple } from './device';
import { coverArea, mosaicFace } from './mosaic';
import { readPhoto, saveName, toJpeg } from './photo';
import { emojiStamp, stampBox, trim } from './stamp';
import type { Face } from './yunet';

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
/** いま 動かしたり 大きさを変えたりしている、自分で足した所 */
let chosen: Cover | null = null;
let adding = false;
let shrunk = false;
let showOriginal = false;
let ownStamp: HTMLCanvasElement | null = null;
let ready: Blob | null = null;
/** 写真をえらび直したり かくし方を変えたとき、古い仕事の結果を使わないための番号 */
let job = 0;
let timer = 0;

function say(text: string, busy = false) {
  $('status').textContent = text;
  $('status').classList.toggle('busy', busy);
}
const saySummary = () => say(summary(covers) + (shrunk ? '（写真がとても大きいので、少し小さくしています）' : ''));

const picked = (name: string) => document.querySelector<HTMLInputElement>(`input[name=${name}]:checked`)!.value;

function currentStamp(): HTMLCanvasElement | null {
  if (picked('style') === 'emoji') return emojiStamp(picked('emoji'));
  if (picked('style') === 'image') return ownStamp;
  return null;
}

/** 顔のまわりだけを取り出して モザイクにする(写真ぜんぶを あつかうより ずっと軽い) */
function mosaicOn(ctx: CanvasRenderingContext2D, face: Face, blocks: number) {
  const { cx, cy, rx, ry } = coverArea(face);
  const edge = Math.max(face.w, face.h) / blocks + 8;
  const x = Math.max(0, Math.floor(cx - rx - edge));
  const y = Math.max(0, Math.floor(cy - ry - edge));
  const w = Math.min(view.width, Math.ceil(cx + rx + edge)) - x;
  const h = Math.min(view.height, Math.ceil(cy + ry + edge)) - y;
  if (w <= 0 || h <= 0) return;
  const part = ctx.getImageData(x, y, w, h);
  mosaicFace(part, { ...face, x: face.x - x, y: face.y - y }, blocks);
  ctx.putImageData(part, x, y);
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
  if (showOriginal) return;
  const on = covers.filter((c) => c.on).sort((a, b) => b.face.w * b.face.h - a.face.w * a.face.h);
  const stamp = currentStamp();
  // スタンプの すきまから顔が見えないように、下にも 必ず モザイクをかける
  for (const c of on) mosaicOn(ctx, c.face, stamp ? 5 : Number(picked('power')));
  if (stamp) {
    ctx.imageSmoothingQuality = 'high';
    for (const c of on) {
      const b = stampBox(c.face, stamp.width, stamp.height);
      ctx.drawImage(stamp, b.x, b.y, b.w, b.h);
    }
  }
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
  const order = [...covers].sort((a, b) => b.face.w - a.face.w);
  marks.replaceChildren(
    ...order.map((c, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.id = String(c.id);
      b.setAttribute('aria-pressed', String(c.on));
      b.setAttribute('aria-label', c.manual ? `自分で足した所 ${i + 1}` : `顔 ${i + 1}：${c.on ? 'かくす' : 'かくさない'}`);
      b.classList.toggle('chosen', c === chosen);
      place(b, c.face);
      b.addEventListener('click', () => tap(c));
      if (c === chosen) makeDraggable(b, c);
      return b;
    }),
  );
  $('editor').hidden = !chosen || showOriginal;
}

function refresh() {
  drawMarks();
  draw();
  saySummary();
}

function tap(c: Cover) {
  if (c.manual) {
    if (chosen === c) return;
    chosen = c;
    drawMarks();
    return;
  }
  chosen = null;
  c.on = !c.on;
  refresh();
}

function makeDraggable(el: HTMLElement, c: Cover) {
  el.addEventListener('pointerdown', (down) => {
    if (!down.isPrimary) return;
    el.setPointerCapture(down.pointerId);
    const scale = view.width / view.clientWidth;
    const start = c.face;
    const move = (e: PointerEvent) => {
      const cx = start.x + start.w / 2 + (e.clientX - down.clientX) * scale;
      const cy = start.y + start.h / 2 + (e.clientY - down.clientY) * scale;
      c.face = moveTo(start, cx, cy, view.width, view.height);
      place(el, c.face);
    };
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      if (c.face !== start) draw();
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
  compare.textContent = on ? 'かくした写真にもどす' : 'もとの写真を見る';
  compare.setAttribute('aria-pressed', String(on));
}

async function open(chosenFile: File) {
  const mine = ++job;
  clearTimeout(timer);
  photo = null;
  ready = null;
  chosen = null;
  setOriginal(false);
  setAdding(false);
  $('tools').hidden = true;
  $('editor').hidden = true;
  stage.hidden = true;
  file.disabled = true;
  try {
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
    covers = found.map((face) => ({ id: nextId++, face, on: true, manual: false }));
    shrunk = read.shrunk;
    view.width = photo.width;
    view.height = photo.height;
    $('frame').style.setProperty('--ratio', String(photo.width / photo.height));
    stage.hidden = false;
    $('tools').hidden = false;
    $('pick-text').textContent = '別の写真をえらぶ';
    refresh();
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
    say('写真の中の、かくしたい所をタップしてください。');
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
  chosen = { id: nextId++, face: moveTo(blank, cx, cy, view.width, view.height), on: true, manual: true };
  covers.push(chosen);
  setAdding(false);
  refresh();
});

function scaleChosen(times: number) {
  if (!chosen) return;
  chosen.face = resize(chosen.face, times, view.width, view.height);
  drawMarks();
  draw();
}
$('smaller').addEventListener('click', () => scaleChosen(1 / 1.2));
$('bigger').addEventListener('click', () => scaleChosen(1.2));
$('remove').addEventListener('click', () => {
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
  $('powers').hidden = style !== 'mosaic';
  $('emojis').hidden = style !== 'emoji';
  $('own').hidden = style !== 'image';
}
for (const r of document.querySelectorAll('#tools input[type=radio]')) {
  r.addEventListener('change', () => {
    showStyle();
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
    draw();
    saySummary();
  } catch {
    say('この画像は、スタンプに使えませんでした。別の画像でためしてください。');
  }
});

compare.addEventListener('click', () => {
  setAdding(false);
  setOriginal(!showOriginal);
  refresh();
});

save.addEventListener('click', async () => {
  if (!ready) return;
  const out = new File([ready], saveName(new Date()), { type: 'image/jpeg' });
  if (isApple(navigator.userAgent, navigator.maxTouchPoints) && navigator.canShare?.({ files: [out] })) {
    try {
      await navigator.share({ files: [out] });
      say('出てきた画面で「画像を保存」をえらんだら、「写真」アプリに入っています。');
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
  say('保存を始めました。「ダウンロード」の中を見てください。もとの写真はそのままです。');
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

import './styles.css';
import { detectFaces, loadDetector } from './detector';
import { inAppBrowser, isApple } from './device';
import { mosaicFace } from './mosaic';
import { readPhoto, saveName, toJpeg } from './photo';
import type { Face } from './yunet';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const view = $<HTMLCanvasElement>('view');
const file = $<HTMLInputElement>('file');
const save = $<HTMLButtonElement>('save');
const compare = $<HTMLButtonElement>('compare');

let photo: HTMLCanvasElement | null = null;
let faces: Face[] = [];
let shrunk = false;
let showOriginal = false;
let ready: Blob | null = null;
/** 写真をえらび直したり 強さを変えたとき、古い仕事の結果を使わないための番号 */
let job = 0;

function say(text: string, busy = false) {
  $('status').textContent = text;
  $('status').classList.toggle('busy', busy);
}

const blocks = () => Number(document.querySelector<HTMLInputElement>('input[name=power]:checked')!.value);

/** 画面の絵を かき直す。保存するのは 必ず モザイクをかけた絵のほう */
async function draw() {
  if (!photo) return;
  const mine = ++job;
  ready = null;
  save.disabled = true;
  view.width = photo.width;
  view.height = photo.height;
  const ctx = view.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(photo, 0, 0);
  if (showOriginal) return;
  const img = ctx.getImageData(0, 0, view.width, view.height);
  // 大きい顔から順にかける(重なった小さい顔も ちゃんと かくれる)
  for (const f of [...faces].sort((a, b) => b.w * b.h - a.w * a.h)) mosaicFace(img, f, blocks());
  ctx.putImageData(img, 0, 0);
  if (!faces.length) return;
  // iPhone は ボタンを押した直後にしか 共有の画面を出せないので、先に作っておく
  const blob = await toJpeg(view);
  if (mine !== job) return;
  ready = blob;
  save.disabled = false;
}

async function open(picked: File) {
  const mine = ++job;
  photo = null;
  ready = null;
  showOriginal = false;
  compare.textContent = 'もとの写真を見る';
  compare.setAttribute('aria-pressed', 'false');
  $('tools').hidden = true;
  $('stage').hidden = true;
  file.disabled = true;
  try {
    say('写真を読みこんでいます…', true);
    let read;
    try {
      read = await readPhoto(picked);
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
    faces = found;
    shrunk = read.shrunk;
    await draw();
    $('stage').hidden = false;
    $('tools').hidden = false;
    save.hidden = !faces.length;
    $('pick-text').textContent = '別の写真をえらぶ';
    say(
      (faces.length
        ? `${faces.length}か所にモザイクをかけました。`
        : '顔が見つかりませんでした。かくれている顔はありません。') +
        (shrunk ? '（写真がとても大きいので、少し小さくしています）' : ''),
    );
  } catch (e) {
    console.error(e);
    say('うまくいきませんでした。ページを開き直して、もう一度ためしてください。');
  } finally {
    file.disabled = false;
  }
}

file.addEventListener('change', () => {
  const picked = file.files?.[0];
  // 同じ写真を もう一度えらべるように、空にもどす
  file.value = '';
  if (picked) void open(picked);
});

for (const r of document.querySelectorAll('input[name=power]')) r.addEventListener('change', () => void draw());

compare.addEventListener('click', () => {
  showOriginal = !showOriginal;
  compare.textContent = showOriginal ? 'モザイクの写真にもどす' : 'もとの写真を見る';
  compare.setAttribute('aria-pressed', String(showOriginal));
  void draw();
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

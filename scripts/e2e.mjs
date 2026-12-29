// できあがったアプリ(dist)を 本物のブラウザで動かして確かめる。写真は test-photos から読む(公開しない)
import { createServer } from 'node:http';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium, webkit, devices } from 'playwright-core';

const MIME = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', wasm: 'application/wasm', txt: 'text/plain' };
// GitHub Pages と同じように、サイトの中の 1つのフォルダに置く
const server = createServer((req, res) => {
  const path = req.url.split('?')[0].replace('/app/', '') || 'index.html';
  try {
    const body = readFileSync(`dist/${path}`);
    res.writeHead(200, { 'Content-Type': MIME[path.split('.').pop()] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(4180);
const URL_ = 'http://localhost:4180/app/';

// 撮った場所(GPS)と 向き(90度回転)の情報が入った写真を作る
function withExif(jpeg) {
  const t = Buffer.alloc(8 + 2 + 24 + 4 + 2 + 12 + 4);
  t.write('MM\0*', 0, 'latin1'); t.writeUInt32BE(8, 4); t.writeUInt16BE(2, 8);
  t.writeUInt16BE(0x0112, 10); t.writeUInt16BE(3, 12); t.writeUInt32BE(1, 14); t.writeUInt16BE(6, 18);
  t.writeUInt16BE(0x8825, 22); t.writeUInt16BE(4, 24); t.writeUInt32BE(1, 26); t.writeUInt32BE(38, 30);
  t.writeUInt16BE(1, 38); t.writeUInt16BE(1, 40); t.writeUInt16BE(2, 42); t.writeUInt32BE(2, 44); t.write('N\0', 48, 'latin1');
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]); head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]);
}

mkdirSync('screenshots', { recursive: true });
let bad = 0;
const check = (ok, text) => { console.log(`  ${ok ? 'OK' : 'NG'} ${text}`); if (!ok) bad++; };
const names = readdirSync('test-photos').filter((f) => /\.(jpe?g|png)$/i.test(f));

for (const [label, launch, device] of [
  ['android', () => chromium.launch({ channel: process.env.CHANNEL ?? 'chrome' }), 'Pixel 7'],
  ['iphone', () => webkit.launch(), 'iPhone 15'],
]) {
  const browser = await launch();
  const context = await browser.newContext({ ...devices[device], acceptDownloads: true });
  const page = await context.newPage();
  const requests = [];
  page.on('request', (r) => requests.push([r.method(), r.url(), r.postData()]));
  page.on('console', (m) => m.type() === 'error' && console.log('  [console]', m.text()));
  page.on('pageerror', (e) => check(false, `エラー ${e.message}`));
  console.log(`== ${label} ${browser.version()}`);
  await page.goto(URL_);
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: `screenshots/${label}-0-start.png`, fullPage: true });
  const run = async (file) => {
    const t = Date.now();
    await page.setInputFiles('#file', file);
    await page.waitForFunction(() => /か所を|見つかりません|開けません|受け取れません|うまくいきません/.test(document.getElementById('status').textContent), null, { timeout: 60000 });
    const text = await page.textContent('#status');
    console.log(`  ${file.name ?? file}: ${text} ${Date.now() - t}ms`);
    return text;
  };
  const download = async (to) => {
    const [d] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
    await d.saveAs(to);
    return [d.suggestedFilename(), readFileSync(to)];
  };
  for (const n of names) {
    await run(`test-photos/${n}`);
    await page.screenshot({ path: `screenshots/${label}-${n}.png`, fullPage: true });
    if (await page.locator('#marks button').count()) {
      await page.waitForSelector('#save:not([disabled])');
      const [name, b] = await download(`screenshots/out-${label}-${n}`);
      check(/^kao-kakushi-.*\.jpg$/.test(name) && b[0] === 0xff, `保存 ${name} ${Math.round(b.length / 1024)}KB`);
    }
  }
  // 場所の情報が 消えるか、向きが合うか
  const exif = withExif(readFileSync(`test-photos/${names[0]}`));
  check(exif.includes('Exif'), 'テスト用の写真には 場所の情報が入っている');
  await run({ name: 'gps.jpg', mimeType: 'image/jpeg', buffer: exif });
  check(await page.evaluate(() => { const c = document.getElementById('view'); return c.height > c.width; }), '横の写真が、向きの情報どおり たてになる');
  if (await page.locator('#marks button').count()) {
    await page.waitForSelector('#save:not([disabled])');
    const [, b] = await download('screenshots/out-gps.jpg');
    check(!b.includes('Exif'), '保存した写真に 場所の情報がない');
  }
  await page.click('#compare');
  check(await page.isDisabled('#save'), 'もとの写真を見ている間は 保存できない');
  await page.click('#compare');
  await run({ name: 'broken.heic', mimeType: 'image/heic', buffer: Buffer.from('not a photo') });
  // 段階2：切り替え・手動・スタンプ
  // 写真の中の 小さな範囲が、もとの写真と どれくらいちがうか(0 なら 同じ)
  const color = (fx, fy) => page.evaluate(([fx, fy]) => { const c = document.getElementById('view'); const d = c.getContext('2d').getImageData(c.width * fx - 12, c.height * fy - 12, 24, 24).data; return [...d]; }, [fx, fy]);
  const diff = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
  const status = () => page.textContent('#status');
  await run('test-photos/flight1.jpg');
  const count = await page.locator('#marks button').count();
  const mark = page.locator('#marks button').last();
  const at = await mark.evaluate((b) => [parseFloat(b.style.left) / 100, parseFloat(b.style.top) / 100]);
  const id = await mark.getAttribute('data-id');
  const hiddenPx = await color(...at);
  await page.click('#compare'); const originalPx = await color(...at); await page.click('#compare');
  check(diff(hiddenPx, originalPx) > 3, 'はじめは かくれている');
  await mark.tap();
  check(diff(await color(...at), hiddenPx) === 0 && (await page.isVisible('#toggle')) && !(await page.isVisible('#remove')), 'わくをタップすると ボタンが出る(まだ かくれている)');
  await page.click('#toggle');
  check(diff(await color(...at), originalPx) === 0, '「出す」で 顔が出る：' + (await status()));
  await page.screenshot({ path: `screenshots/${label}-2-off.png`, fullPage: true });
  await page.click('#undo');
  check(diff(await color(...at), hiddenPx) === 0, '「もどす」で また かくれる');
  await page.click('#redo');
  check(diff(await color(...at), originalPx) === 0, '「やり直す」で また出る');
  await page.click('#toggle');
  check(diff(await color(...at), hiddenPx) === 0, '「かくす」で かくれる');
  const sizeOf = async () => (await page.locator(`#marks button[data-id="${id}"]`).boundingBox()).width;
  const w0 = await sizeOf();
  await page.click('#bigger'); await page.click('#bigger');
  const w1 = await sizeOf();
  check(Math.abs(w1 / w0 - 1.44) < 0.03, '自動の所を 大きくできる');
  await page.screenshot({ path: `screenshots/${label}-3-auto.png`, fullPage: true });
  await page.click('#undo'); await page.click('#undo');
  check(Math.abs((await sizeOf()) - w0) < 0.5, '大きさも もどせる');
  await page.click('#smaller'); await page.click('#smaller');
  check((await page.isDisabled('#smaller')) && Math.abs((await sizeOf()) / w0 - 0.7) < 0.03, '小さくできるのは 限度まで');
  await page.click('#undo'); await page.click('#undo');
  await page.click('#done');
  await page.click('#add');
  const area = await page.locator('#view').boundingBox();
  const spot = [0.5, 0.88];
  const plain = await color(...spot);
  await page.touchscreen.tap(area.x + area.width * spot[0], area.y + area.height * spot[1]);
  check((await page.locator('#marks button').count()) === count + 1, '自分で足せる：' + (await status()));
  check(diff(await color(...spot), plain) > 0, '足した所が かくれる');
  await page.click('#bigger'); await page.click('#bigger');
  const box = await page.locator('#marks .chosen').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2 - 10, { steps: 5 }); await page.mouse.up();
  const moved = await page.locator('#marks .chosen').boundingBox();
  check(Math.abs(moved.x - box.x + 60) < 3, '動かせる');
  await page.screenshot({ path: `screenshots/${label}-2-add.png`, fullPage: true });
  await page.click('#remove');
  check((await page.locator('#marks button').count()) === count, '足した所を 消せる');
  await page.click('#undo');
  check((await page.locator('#marks button').count()) === count + 1, '消したのを もどせる');
  await page.click('#undo');
  await page.locator('#marks button').first().waitFor();
  await page.click('#redo'); await page.click('#redo'); await page.click('#undo');
  if (await page.isVisible('#editor')) await page.click('#done');
  await page.check('input[value=soft]');
  await page.waitForSelector('#save:not([disabled])');
  check(await page.isVisible('#powers'), 'ふんわりでも 強さを選べる');
  check(diff(await color(...at), originalPx) > 3, 'ふんわりで かくれる');
  await page.screenshot({ path: `screenshots/${label}-2-soft.png`, fullPage: true });
  await download(`screenshots/out-${label}-soft.jpg`);
  await page.check('input[value=emoji]');
  await page.waitForSelector('#save:not([disabled])');
  await page.screenshot({ path: `screenshots/${label}-2-emoji.png`, fullPage: true });
  await download(`screenshots/out-${label}-emoji.jpg`);
  check(diff(await color(...at), hiddenPx) > 3, '絵文字に変わる');
  await page.check('input[value=image]');
  await page.setInputFiles('#own-file', { name: 'ring.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><circle cx="150" cy="150" r="110" fill="none" stroke="#e33" stroke-width="40"/></svg>') });
  await page.waitForFunction(() => document.getElementById('own-text').textContent.includes('別の'));
  await page.waitForSelector('#save:not([disabled])');
  check(diff(await color(...at), originalPx) > 3, '穴のあいた画像でも、下はモザイクになっている');
  await download(`screenshots/out-${label}-own.jpg`);
  await page.check('input[value=mosaic]');
  await page.locator('#marks button').last().tap();
  if (await page.isVisible('#editor')) { await page.click('#done'); }
  for (const b of await page.locator('#marks button[aria-pressed=true]').evaluateAll((l) => l.map((x) => x.dataset.id))) {
    await page.locator(`#marks button[data-id="${b}"]`).evaluate((x) => x.click());
    if (await page.isVisible('#remove')) await page.click('#remove');
    else await page.click('#toggle');
  }
  await page.waitForTimeout(600);
  check(await page.isDisabled('#save'), '1つもかくさないと 保存できない：' + (await status()));
  // 通信のたしかめ
  const outside = requests.filter(([, u]) => !u.startsWith(URL_) && !u.startsWith('blob:'));
  check(outside.length === 0, `よそのサイトへの通信 ${outside.length}件(全部で${requests.length}件) ${outside.map((r) => r[1])}`);
  check(requests.every(([m, , d]) => m === 'GET' && !d), '送ったデータ なし');
  const blocked = await page.evaluate(() => fetch('https://example.com/', { mode: 'no-cors' }).then(() => false, () => true));
  check(blocked, 'わざと よそのサイトに通信すると 止められる');
  await browser.close();
}
server.close();
console.log(bad ? `NG ${bad}件` : 'ぜんぶ OK');
process.exit(bad ? 1 : 0);

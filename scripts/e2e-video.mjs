// 動画のたしかめ。test-videos の動画を 本物のブラウザで加工する(動画は公開しない)
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium, webkit, devices } from 'playwright-core';

const MIME = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', wasm: 'application/wasm', txt: 'text/plain' };
const server = createServer((req, res) => {
  const path = req.url.split('?')[0].replace('/app/', '') || 'index.html';
  try {
    const body = readFileSync(`dist/${path}`);
    res.writeHead(200, { 'Content-Type': MIME[path.split('.').pop()] ?? 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
}).listen(4181);
const URL_ = 'http://localhost:4181/app/';
mkdirSync('screenshots', { recursive: true });
let bad = 0;
const check = (ok, text) => { console.log(`  ${ok ? 'OK' : 'NG'} ${text}`); if (!ok) bad++; };
const probe = (f) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f]));
const soundOf = (f) => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:a:0', '-c', 'copy', '-f', 'md5', '-'], { encoding: 'utf8' }).trim();
const done = () => !document.getElementById('status').classList.contains('busy');

const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'chrome' });
const page = await (await browser.newContext({ ...devices['Pixel 7'], acceptDownloads: true })).newPage();
const requests = [];
page.on('request', (r) => requests.push([r.method(), r.url()]));
page.on('console', (m) => m.type() === 'error' && console.log('  [console]', m.text()));
page.on('pageerror', (e) => check(false, `エラー ${e.message}`));
await page.goto(URL_);
const load = async (f) => {
  const t = Date.now();
  await page.setInputFiles('#file', f);
  await page.waitForTimeout(150);
  await page.waitForFunction(done, null, { timeout: 240000 });
  console.log(`== ${f}\n  ${await page.textContent('#status')} 顔さがし ${((Date.now() - t) / 1000).toFixed(1)}秒`);
};
// 場面が移り終わるのを待つ
const settle = () => page.waitForFunction(() => document.getElementById('stage').getAttribute('aria-busy') !== 'true');
const make = async (to) => {
  const t = Date.now();
  await page.click('#save');
  await page.waitForTimeout(150);
  await page.waitForFunction(done, null, { timeout: 240000 });
  console.log(`  ${await page.textContent('#status')} 動画作り ${((Date.now() - t) / 1000).toFixed(1)}秒`);
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('#save-video')]);
  await d.saveAs(to);
  return d.suggestedFilename();
};
for (const n of process.env.QUICK ? [] : ['teacher.mp4', 'walk.mp4', 'phone.mov', 'hevc.mov', 'noaudio.mp4']) {
  await load(`test-videos/${n}`);
  if (!(await page.isVisible('#save'))) { check(false, '読めなかった'); continue; }
  await page.screenshot({ path: `screenshots/video-${n}.png`, fullPage: true });
  const to = `screenshots/out-${n}.mp4`;
  const name = await make(to);
  const a = probe(`test-videos/${n}`), b = probe(to);
  const va = a.streams.find((s) => s.codec_type === 'video'), vb = b.streams.find((s) => s.codec_type === 'video');
  check(/^kao-kakushi-.*\.mp4$/.test(name), name);
  check(Math.abs(a.format.duration - b.format.duration) < 0.15, `長さ ${(+a.format.duration).toFixed(2)} → ${(+b.format.duration).toFixed(2)}秒`);
  check(vb.codec_name === 'h264' && !vb.side_data_list?.some((s) => s.rotation), `絵 ${vb.width}×${vb.height} ${vb.avg_frame_rate} ${(b.format.size / 1e6).toFixed(1)}MB（もと ${va.width}×${va.height} ${(a.format.size / 1e6).toFixed(1)}MB）`);
  if (a.streams.some((s) => s.codec_type === 'audio')) check(soundOf(`test-videos/${n}`) === soundOf(to), '音は もとと まったく同じ');
  else check(!b.streams.some((s) => s.codec_type === 'audio'), '音のない動画は 音のないまま');
  const raw = readFileSync(to);
  check(!raw.includes('+35.68') && !/location|gps/i.test(JSON.stringify([b.format.tags, b.streams.map((s) => s.tags)])), '場所の情報なし');
}
// 画面の動き
await load('test-videos/teacher.mp4');
const people = page.locator('#people-list button');
const total = await people.count();
await people.first().tap();
await page.waitForTimeout(500);
check((await people.first().getAttribute('aria-pressed')) === 'false', `小さな絵をタップで 出す：${await page.textContent('#status')}`);
await page.screenshot({ path: 'screenshots/video-off.png', fullPage: true });
await page.locator('#time').fill('10');
await page.waitForFunction(() => document.getElementById('time-text').textContent.startsWith('10.0'));
await page.click('#add');
const area = await page.locator('#view').boundingBox();
await page.touchscreen.tap(area.x + area.width * 0.1, area.y + area.height * 0.85);
await page.click('#from-here');
await page.locator('#time').fill('14');
await page.waitForFunction(() => document.getElementById('time-text').textContent.startsWith('14.0'));
const box = await page.locator('#marks .chosen').boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
await page.mouse.move(box.x + box.width / 2 + 200, box.y + box.height / 2, { steps: 5 }); await page.mouse.up();
await page.click('#to-here');
await page.screenshot({ path: 'screenshots/video-add.png', fullPage: true });
await page.locator('#time').fill('12');
await page.waitForFunction(() => document.getElementById('time-text').textContent.startsWith('12.0'));
const mid = await page.locator('#marks .chosen').boundingBox();
check(Math.abs(mid.x - box.x - 100) < 6, `足した所が 動きについてくる：${await page.textContent('#editor-text')}`);
await page.locator('#time').fill('15');
await page.waitForFunction(() => document.getElementById('time-text').textContent.startsWith('15.0'));
check((await page.locator('#marks .chosen').count()) === 0, '決めた時刻のあとは かくさない');
check((await people.count()) === total, '見つけた顔の一覧は そのまま');
await page.click('#undo');
await page.waitForFunction(() => document.getElementById('time-text').textContent.startsWith('14.0'));
check((await page.locator('#marks .chosen').count()) === 1 && (await page.textContent('#editor-text')).startsWith('10.0〜20.0'), `もどすと その場面に移る：${await page.textContent('#editor-text')}`);
await page.click('#redo');
check((await page.textContent('#editor-text')).startsWith('10.0〜14.0'), 'やり直せる');
for (let i = 0; i < 5; i++) await page.click('#undo');
await page.waitForFunction(() => document.getElementById('undo').disabled);
await settle();
check((await people.first().getAttribute('aria-pressed')) === 'true', `ぜんぶ もどせる：${await page.textContent('#status')}`);
await people.first().tap();
await page.waitForTimeout(500);
await settle();
const faceTime = await page.textContent('#time-text');
check((await people.first().getAttribute('aria-pressed')) === 'false' && (await page.isDisabled('#redo')), 'もどしたあとも 小さな絵で 切り替えられる');
await page.locator('#time').fill('12');
await settle();
await page.click('#undo');
await settle();
check((await page.textContent('#time-text')) === faceTime, '小さな絵の切り替えを もどすと、その顔の場面に移る');
await page.locator('#marks button').last().tap();
const w0 = (await page.locator('#marks .chosen').boundingBox()).width;
await page.click('#bigger'); await page.click('#bigger');
const w1 = (await page.locator('#marks .chosen').boundingBox()).width;
console.log('  わくの幅', w0, '→', w1);
check(Math.abs(w1 / w0 - 1.44) < 0.03, `自動の所を 大きくできる：${await page.textContent('#editor-text')}`);
await page.screenshot({ path: 'screenshots/video-size.png', fullPage: true });
await page.check('input[value=emoji]');
await make('screenshots/out-edit.mp4');
await page.screenshot({ path: 'screenshots/video-result.png', fullPage: true });
await page.check('input[value=mosaic]');
check(!(await page.isVisible('#result')), '直すと 古い動画は 片づく');
await page.click('#save'); await page.waitForTimeout(600); await page.click('#cancel');
await page.waitForFunction(done);
check((await page.textContent('#status')).includes('やめました'), `やめる：${await page.textContent('#status')}`);
check(await page.isEnabled('#save'), 'やめたあと もう一度作れる');
await load('test-videos/long.mp4');
check((await page.textContent('#status')).includes('30秒まで'), '長い動画は ことわる');
await load('test-photos/flight1.jpg');
check((await page.textContent('#save')).includes('写真') && !(await page.isVisible('#timeline')), '動画のあとに 写真も使える');
const outside = requests.filter(([m, u]) => m !== 'GET' || !(u.startsWith(URL_) || u.startsWith('blob:')));
check(!outside.length, `よそのサイトへの通信 ${outside.length}件`);
await browser.close();

const w = await webkit.launch();
const p = await (await w.newContext(devices['iPhone 15'])).newPage();
await p.goto(URL_);
await p.setInputFiles('#file', 'test-videos/noaudio.mp4');
await p.waitForTimeout(1500);
console.log('== 動画の機能がないブラウザ');
check((await p.textContent('#status')).includes('写真なら使えます'), await p.textContent('#status'));
await w.close();
server.close();
console.log(bad ? `NG ${bad}件` : 'ぜんぶ OK');
process.exit(bad ? 1 : 0);

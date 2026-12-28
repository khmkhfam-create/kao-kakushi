// 速く動く顔で「よけいなモザイク」と「顔が出たコマ」を数える。正しい場所は 動画を作った式から計算する
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
const server = await createServer({ server: { port: 4190 }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'chrome' });
const page = await (await browser.newContext({ bypassCSP: true })).newPage();
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.route('**/tv/*', (r) => r.fulfill({ body: readFileSync('test-videos/' + r.request().url().split('/').pop()) }));
await page.goto('http://localhost:4190/');
for (const name of process.argv.slice(2)) {
  const out = await page.evaluate(async (name) => {
    const V = await import('/src/video.ts'); const T = await import('/src/tracks.ts'); const D = await import('/src/detector.ts'); const M = await import('/src/mosaic.ts');
    const v = await V.openVideo(new File([await (await fetch('/tv/' + name)).blob()], name, { type: 'video/mp4' }));
    const t0 = performance.now();
    const found = await V.findFaces(v, () => {}, new AbortController().signal);
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    const tracks = found.map((f) => (Array.isArray(f) ? { keys: f, from: f[0].t - T.HOLD, to: f.at(-1).t + T.HOLD } : f));
    const res = { name, 顔の数: tracks.length, 秒: secs, 動き: tracks.map((k) => `${k.from.toFixed(2)}〜${k.to.toFixed(2)}(${k.keys.length})`).join(' ') };
    if (name !== 'fast.mp4') return res;
    const img = new Image(); img.src = URL.createObjectURL(await (await fetch('/tv/patch.png')).blob()); await img.decode();
    const c = document.createElement('canvas'); c.width = 700; c.height = 520; c.getContext('2d').drawImage(img, 0, 0);
    const real = await D.detectFaces(c);
    let ghost = 0, leak = 0, leakFrames = 0, seen = 0; const leaks = [];
    for (let i = 0; i < 210; i++) {
      const t = i / 30 + 0.001, d = t - 1.5, s = 0.45 + 0.12 * d * d;
      const truth = d < 0 ? [] : real.map((f) => ({ cx: 60 + 150 * d * d + (f.x + f.w / 2) * s, cy: 500 + 130 * d * d + (f.y + f.h / 2) * s, w: f.w * s, h: f.h * s })).filter((f) => f.cx > 0 && f.cx < 1080 && f.cy < 1920);
      const cov = tracks.map((k) => T.faceAt(k.keys, t, k.from, k.to)).filter(Boolean).map((f) => M.coverArea(f));
      ghost += cov.filter((a) => a.cx > 0 && a.cx < 1080 && a.cy < 1920 && !truth.some((f) => Math.hypot(a.cx - f.cx, a.cy - f.cy) < f.w)).length;
      // 目と口のあたり(顔のまん中の6割)が ぜんぶ だ円に入っているか
      const open = truth.filter((f) => !cov.some((a) => [[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]].every(([x, y]) => ((f.cx + x * f.w - a.cx) / a.rx) ** 2 + ((f.cy + y * f.h - a.cy) / a.ry) ** 2 <= 1)));
      seen += truth.length; leak += open.length; if (open.length) { leakFrames++; leaks.push(t.toFixed(2)); }
    }
    return { ...res, 本物の顔: real.length, 写った数: seen, よけい: ghost, 出た: leak, 出た時刻: leaks.join(' ') };
  }, name);
  console.log(out);
}
await browser.close(); await server.close();

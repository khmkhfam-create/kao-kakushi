/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

const ORT = 'node_modules/onnxruntime-web';
const FILES: Record<string, string> = {
  'ort.wasm.min.mjs': `${ORT}/dist/ort.wasm.min.mjs`,
  'ort-wasm-simd-threaded.mjs': `${ORT}/dist/ort-wasm-simd-threaded.mjs`,
  'ort-wasm-simd-threaded.wasm': `${ORT}/dist/ort-wasm-simd-threaded.wasm`,
  'yunet.onnx': 'models/yunet/yunet.onnx',
};
const ortVersion = (JSON.parse(readFileSync(`${ORT}/package.json`, 'utf8')) as { version: string }).version;
const hash = createHash('sha256');
for (const from of Object.values(FILES)) hash.update(readFileSync(from));
// 中身が変わると 置き場所の名前も変わるので、スマホに古い道具が残らない
const AI_DIR = `ai/${hash.digest('hex').slice(0, 10)}`;

/** よそのサイトと通信できなくする「鍵」。ブラウザが守ってくれる */
const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "connect-src 'self'",
  "img-src 'self' blob:",
  "media-src blob:",
  "style-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const yunetLicense = readFileSync('models/yunet/LICENSE', 'utf8').trim();
const BUNNY = 'node_modules/mediabunny';
const bunnyVersion = (JSON.parse(readFileSync(`${BUNNY}/package.json`, 'utf8')) as { version: string }).version;
const mitTerms = yunetLicense.slice(yunetLicense.indexOf('Permission is hereby'));
const LICENSES = `このアプリで使っている部品とライセンス

■ ONNX Runtime Web ${ortVersion}
https://github.com/microsoft/onnxruntime

MIT License

Copyright (c) Microsoft Corporation

${mitTerms}

■ YuNet(顔を見つけるAI)
https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet

${yunetLicense}

■ Mediabunny ${bunnyVersion}(動画の読み書き)
もとのプログラム(改造していません): https://github.com/Vanilagy/mediabunny
https://registry.npmjs.org/mediabunny/-/mediabunny-${bunnyVersion}.tgz

${readFileSync(`${BUNNY}/LICENSE`, 'utf8').trim()}
`;

const MIME: Record<string, string> = { mjs: 'text/javascript', wasm: 'application/wasm' };

function aiFiles(): Plugin {
  return {
    name: 'ai-files',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = (req.url ?? '').split('?')[0].split(`/${AI_DIR}/`)[1];
        if (!name || !FILES[name]) return next();
        res.setHeader('Content-Type', MIME[name.split('.').pop()!] ?? 'application/octet-stream');
        createReadStream(FILES[name]).pipe(res);
      });
    },
    generateBundle() {
      for (const [name, from] of Object.entries(FILES)) {
        this.emitFile({ type: 'asset', fileName: `${AI_DIR}/${name}`, source: readFileSync(from) });
      }
      // 先頭の印(BOM)は、日本語が 文字化けしないように つける
      this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: `\uFEFF${LICENSES}` });
    },
  };
}

function csp(): Plugin {
  return {
    name: 'csp',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
    ],
  };
}

export default defineConfig({
  base: './',
  plugins: [aiFiles(), csp()],
  define: { __AI_DIR__: JSON.stringify(AI_DIR) },
  build: { modulePreload: { polyfill: false }, assetsInlineLimit: 0 },
  test: { include: ['tests/**/*.test.ts'] },
});

# 顔かくし

写真や短い動画の顔を自動で見つけて、モザイクやスタンプでかくすWebアプリです。スマホのブラウザで使えます。

- 写真も動画も、スマホの中だけで加工します。外には送りません。
- もとのファイルは変えずに、別のファイルとして保存します。撮った場所などの情報は入りません。
- 顔の見つけもれや、見まちがいがあります。保存する前に、必ず目で確かめてください。

## 動画の制限

- 30秒まで。大きい動画は、長い辺を1920画素まで小さくします。1秒のコマ数が多い動画は、30コマにします。
- 作っているあいだは、画面を開いたままにしてください。
- iPhone は iOS 16.4 以上の Safari、Android は新しい Chrome が必要です。動画の種類や機種によっては、使えないことがあります。

## 動かし方（作る人むけ）

```
npm ci --ignore-scripts
npm test
npm run build
npm run preview
```

## 使っている部品

- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime)（MIT）
- [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet)（MIT）：`models/yunet/`
- [Mediabunny](https://github.com/Vanilagy/mediabunny)（MPL-2.0、改造していません）

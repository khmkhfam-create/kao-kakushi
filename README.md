# 顔かくし

写真の顔を自動で見つけて、モザイクやスタンプでかくすWebアプリです。スマホのブラウザで使えます。

- 写真は、スマホの中だけで加工します。外には送りません。
- もとの写真は変えずに、別の写真として保存します。撮った場所などの情報は入りません。
- 顔の見つけもれや、見まちがいがあります。保存する前に、必ず目で確かめてください。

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

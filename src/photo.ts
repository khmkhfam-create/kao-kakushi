/** iPhone の Safari が 1枚の絵として あつかえる広さの上限(約1677万画素) */
export const MAX_PIXELS = 16_777_216;

export function limitSize(width: number, height: number, max = MAX_PIXELS) {
  const scale = Math.min(1, Math.sqrt(max / (width * height)));
  return { width: Math.floor(width * scale), height: Math.floor(height * scale), shrunk: scale < 1 };
}

/** 写真を読みこんで キャンバス(絵をかく紙)に写す。もとのファイルには さわらない */
export async function readPhoto(file: File, { max = MAX_PIXELS, clear = false } = {}): Promise<{ canvas: HTMLCanvasElement; shrunk: boolean }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const size = limitSize(img.naturalWidth, img.naturalHeight, max);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('no canvas');
    // すきとおった部分は 白にする(JPEG は すきとおりを 持てないため)
    // スタンプの絵(clear)は すきとおったまま使う
    if (!clear) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, size.width, size.height);
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, size.width, size.height);
    return { canvas, shrunk: size.shrunk };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 保存用の JPEG にする。かき直すので、撮った場所や日時などの情報は 入らない */
export function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((ok, ng) =>
    canvas.toBlob((b) => (b ? ok(b) : ng(new Error('toBlob failed'))), 'image/jpeg', 0.92),
  );
}

export function saveName(now: Date, ext = 'jpg'): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `kao-kakushi-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.${ext}`;
}

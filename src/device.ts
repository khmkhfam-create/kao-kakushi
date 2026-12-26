/** iPhone / iPad か(iPad は パソコンのふりをするので、指でさわれるかも見る) */
export function isApple(ua: string, touchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
}

/** LINE などの アプリの中の画面か。ここでは 保存がうまくいかないことがある */
export function inAppBrowser(ua: string): 'line' | 'other' | null {
  if (/\bLine\//i.test(ua)) return 'line';
  if (/FBAN|FBAV|Instagram|; wv\)/.test(ua)) return 'other';
  return null;
}

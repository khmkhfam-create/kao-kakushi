/** 0.1秒ずつ動かすときの、次の時刻。start から数えて 0.1秒の目もりに そろえる */
export function nextTime(now: number, dir: 1 | -1, start: number, end: number): number {
  const n = (now - start) * 10;
  // 7.03秒から進むと 7.1秒、もどると 7.0秒。計算の小さなずれ(0.02目もり)は 同じ時刻とみなす
  const to = dir > 0 ? Math.floor(n + 0.02) + 1 : Math.ceil(n - 0.02) - 1;
  return Math.min(end, Math.max(start, start + to / 10));
}

/** 1回押すと 1つ、押しっぱなしで 続けて動くボタン。step は、もう動けないとき false を返す */
export function holdButton(button: HTMLButtonElement, step: () => boolean) {
  let wait = 0;
  let repeat = 0;
  let held = false;
  const stop = () => {
    clearTimeout(wait);
    clearInterval(repeat);
  };
  button.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button) return;
    stop();
    held = false;
    wait = window.setTimeout(() => {
      held = true;
      if (!step()) return;
      repeat = window.setInterval(() => !step() && stop(), 130);
    }, 400);
  });
  for (const name of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(name, stop);
  window.addEventListener('blur', stop);
  // 1回だけの分は 指を離したときに動かす(スクロールで ふれただけなら 動かない)
  button.addEventListener('click', () => {
    if (!held) step();
    held = false;
  });
  // 長押しで スマホのメニューが出ないようにする
  button.addEventListener('contextmenu', (e) => e.preventDefault());
}

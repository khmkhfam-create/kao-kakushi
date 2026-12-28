/** ある作業の前(または後)の ようす。t は その作業をした動画の時刻 */
export interface Step<T> {
  state: T;
  t: number;
}

/** 「もどす」「やり直す」の記録 */
export class History<T> {
  private past: Step<T>[] = [];
  private future: Step<T>[] = [];

  constructor(private readonly max = 100) {}

  /** 作業をする直前に、いまのようすを覚える。新しい作業をしたら「やり直す」は できなくなる */
  remember(state: T, t: number) {
    this.past.push({ state, t });
    if (this.past.length > this.max) this.past.shift();
    this.future = [];
  }

  undo(now: T): Step<T> | null {
    return this.step(this.past, this.future, now);
  }

  redo(now: T): Step<T> | null {
    return this.step(this.future, this.past, now);
  }

  private step(from: Step<T>[], to: Step<T>[], now: T): Step<T> | null {
    const s = from.pop();
    if (!s) return null;
    to.push({ state: now, t: s.t });
    return s;
  }

  clear() {
    this.past = [];
    this.future = [];
  }

  get canUndo() {
    return this.past.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }
}

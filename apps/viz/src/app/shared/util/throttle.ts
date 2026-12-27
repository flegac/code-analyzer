/**
 * Calls `run` with the latest value at most once every `every` ms: at once for the first, then the last one given
 * during each pause, so that the last value is never lost. `flush` gives the one waiting at once; `cancel` drops it.
 */
export class Throttle<T> {
  private last = -Infinity;
  private waiting: { value: T } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly run: (value: T) => void,
    private readonly every: number,
    private readonly now: () => number = () => performance.now(),
  ) {}

  push(value: T): void {
    const elapsed = this.now() - this.last;
    if (elapsed >= this.every && this.timer === undefined) return this.fire(value);
    this.waiting = { value };
    this.timer ??= setTimeout(() => this.flush(), Math.max(0, this.every - elapsed));
  }

  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const waiting = this.waiting;
    this.waiting = null;
    if (waiting) this.fire(waiting.value);
  }

  cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.waiting = null;
  }

  private fire(value: T): void {
    this.last = this.now();
    this.run(value);
  }
}

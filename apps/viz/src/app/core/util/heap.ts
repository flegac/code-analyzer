/** A binary heap: `pop` gives the item that sorts first under `before`. */
export class Heap<T> {
  private readonly items: T[] = [];

  constructor(private readonly before: (a: T, b: T) => boolean) {}

  get size(): number {
    return this.items.length;
  }

  push(item: T): void {
    this.items.push(item);
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!this.before(this.items[index], this.items[parent])) break;
      [this.items[index], this.items[parent]] = [this.items[parent], this.items[index]];
      index = parent;
    }
  }

  pop(): T | undefined {
    const top = this.items[0];
    const last = this.items.pop();
    if (last === undefined || this.items.length === 0) return last === undefined ? undefined : top;
    this.items[0] = last;
    let index = 0;
    for (;;) {
      const left = 2 * index + 1;
      const right = left + 1;
      let first = index;
      if (left < this.items.length && this.before(this.items[left], this.items[first])) first = left;
      if (right < this.items.length && this.before(this.items[right], this.items[first])) first = right;
      if (first === index) break;
      [this.items[index], this.items[first]] = [this.items[first], this.items[index]];
      index = first;
    }
    return top;
  }
}

import { helper, Config as Cfg } from './util';
import Default, * as ns from "../lib/ns";
import def2, { type T1, x as y } from 'pkg';
import * as fs from 'node:fs';
import './side-effect';
export { a1, b1 as c1 } from './re';
export * from './all';
export * as star from './star';
export { local1, local2 as l2 };

const LIMIT: number = 10;
let counter = 0;
var legacy: Map<string, Foo.Bar> = new Map();
const compute = (x: number, { a, b: [c, d] }: Opts, ...rest: number[]) => x + a + c + d + LIMIT;
const { p1, p2: [q1] } = source;
export const handler = async function named(req: Req = defaults) { return await req.body; };

export function standalone<T extends Base>(a: T, b?: string, [m, n] = pair): Result<T> {
  const local = a.value + helper(b);
  let { u, v } = local;
  counter++;
  ++counter;
  counter += 2;
  this.dyn = 1;
  list[idx].count -= 1;
  list[idx++] = 2;
  obj?.method?.(arg)!.deep.call(x as Foo);
  for (const item of items) { use(item); }
  for (const [k, w] of entries) { use(k, w); }
  try { risky(); } catch (err) { log(err); }
  const inner = function (z) { return z + counter; };
  items.forEach((it) => it.go(local));
  return { shorthand, spread: { ...others }, computed: cache[key] };
}

function* gen() { yield counter; }

type Alias<T> = Foo<T> | Bar;
enum Mode { A = 1, B = LIMIT, C }
declare module 'x' { export function d(): void; }

interface Shape extends Base, Other<Thing> {
  readonly id: number;
  name?: string;
  area(scale: number): number;
  nested: Array<Item>;
}

abstract class Animal<T> extends Base<T> implements Walker, Runner<number> {
  static count: number = 0;
  #secret = 1;
  private readonly tag: string;
  public items: Item[] = [];
  handler = (e: Event) => this.#secret + e.x;
  plain = compute(1);

  constructor(private http: Http, public readonly name: string, protected over: Foo, plainParam: number) {
    super();
    this.tag = name;
    this.#secret += plainParam;
    this.items.push(new Item(this.tag));
  }

  static {
    Animal.count = LIMIT;
  }

  get size(): number { return this.items.length + this.#secret; }
  abstract speak(): void;
  async run(times = 1): Promise<void> {
    await this.http.get(`/x/${times}`).then(r => r.json());
    helper(this.name)(times);
    new ns.Thing(1).go();
    this.#private();
    delete this.items[0];
  }
  #private() { return Animal.count; }
}

const Expr = class Named extends Base { m() { return 1; } };
const Anon = class { n() { return LIMIT; } };
export default class extends Animal<string> { speak() { super.speak(); } }

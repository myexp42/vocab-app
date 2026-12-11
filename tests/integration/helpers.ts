import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { VocabDb } from '../../src/db/schema';
import { fixedClock, type Clock } from '../../src/lib/clock';

let n = 0;
export function freshDb(): VocabDb {
  return new VocabDb(`test-${Date.now()}-${n++}`);
}

/** 可前進的假時鐘 */
export function stepClock(iso = '2026-12-09T02:00:00Z'): Clock & { advance(ms: number): void } {
  let t = fixedClock(iso).now();
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

export async function fixtureFile(name: string) {
  const buf = await readFile(new URL(`../fixtures/${name}`, import.meta.url));
  return {
    name,
    size: buf.byteLength,
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  };
}

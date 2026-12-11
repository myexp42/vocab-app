import { describe, expect, it } from 'vitest';
import { createRng, randInt, shuffled } from '../../src/lib/random';

describe('random（NFR-007、13.3 固定 seed 可重現）', () => {
  it('同一 seed 產生相同序列', () => {
    const a = createRng(42),
      b = createRng(42);
    const sa = Array.from({ length: 20 }, () => a());
    const sb = Array.from({ length: 20 }, () => b());
    expect(sa).toEqual(sb);
  });

  it('不同 seed 產生不同序列', () => {
    expect(createRng(1)()).not.toBe(createRng(2)());
  });

  it('值域在 [0,1)', () => {
    const r = createRng(7);
    for (let i = 0; i < 10000; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('shuffled 可重現、不改原陣列、元素不變', () => {
    const src = [1, 2, 3, 4, 5, 6, 7, 8];
    const x = shuffled(src, createRng(99));
    const y = shuffled(src, createRng(99));
    expect(x).toEqual(y);
    expect(src).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect([...x].sort((m, n) => m - n)).toEqual(src);
  });

  it('randInt 在閉區間內（供 7.8 錯題重現間隔 3–7）', () => {
    const r = createRng(5);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) seen.add(randInt(r, 3, 7));
    expect([...seen].sort()).toEqual([3, 4, 5, 6, 7]);
  });
});

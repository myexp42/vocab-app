import { describe, expect, it } from 'vitest';
import {
  arrange,
  dayDiff,
  nextSchedule,
  requeueGap,
  requeuePosition,
  reviewPriority,
  sortReviews,
} from '../../src/algorithms/schedule';
import { createRng } from '../../src/lib/random';

const T = Date.parse('2026-12-01T00:00:00Z');
const DAY = 86_400_000;

describe('7.6 間隔排程', () => {
  it('新詞種子間隔：5/4 → 1 天、3 → 4 小時、0–2 → 10 分鐘', () => {
    const fresh = { interval_days: null, ease: 2.5 };
    expect(nextSchedule(fresh, 5, T).due_at_ms - T).toBe(DAY);
    expect(nextSchedule(fresh, 4, T).due_at_ms - T).toBe(DAY);
    expect(nextSchedule(fresh, 3, T).due_at_ms - T).toBe(4 * 3_600_000);
    expect(nextSchedule(fresh, 2, T).due_at_ms - T).toBe(10 * 60_000);
    expect(nextSchedule(fresh, 0, T).due_at_ms - T).toBe(10 * 60_000);
  });
  it('既有排程依表格計算', () => {
    const p = { interval_days: 10, ease: 2.0 };
    expect(nextSchedule(p, 1, T).interval_days).toBeCloseTo(10 / 1440, 4);
    expect(nextSchedule(p, 2, T).interval_days).toBe(1);
    expect(nextSchedule(p, 3, T).interval_days).toBe(12);
    expect(nextSchedule(p, 4, T).interval_days).toBe(20);
    expect(nextSchedule(p, 5, T).interval_days).toBe(26);
    expect(nextSchedule({ interval_days: 0.5, ease: 2 }, 5, T).interval_days).toBe(4);
    expect(nextSchedule({ interval_days: 0.5, ease: 2 }, 4, T).interval_days).toBe(3);
  });
  it('ease 調整並限制在 1.30–2.80', () => {
    expect(nextSchedule({ interval_days: 3, ease: 2.5 }, 2, T).ease).toBe(2.35);
    expect(nextSchedule({ interval_days: 3, ease: 1.35 }, 0, T).ease).toBe(1.3);
    expect(nextSchedule({ interval_days: 3, ease: 2.78 }, 5, T).ease).toBe(2.8);
  });
  it('間隔不超過 180 天', () => {
    expect(nextSchedule({ interval_days: 150, ease: 2.8 }, 5, T).interval_days).toBe(180);
  });
});

describe('7.7 今日佇列', () => {
  it('優先分數依公式', () => {
    expect(
      reviewPriority({
        overdue_days: 14,
        overall: 0,
        recent_errors_30d: 5,
        weakest_score: 0,
        favorite: true,
      }),
    ).toBe(100);
    expect(
      reviewPriority({
        overdue_days: 0,
        overall: 100,
        recent_errors_30d: 0,
        weakest_score: 100,
        favorite: false,
      }),
    ).toBe(0);
    expect(
      reviewPriority({
        overdue_days: 7,
        overall: 50,
        recent_errors_30d: 1,
        weakest_score: 50,
        favorite: false,
      }),
    ).toBe(20 + 12.5 + 4 + 5);
  });
  it('同分以 due_at、last_seen_at、lexeme_id 排序', () => {
    const list = sortReviews([
      { lexeme_id: 'b', priority: 10, due_at: '2026-01-02', last_seen_at: null },
      { lexeme_id: 'a', priority: 10, due_at: '2026-01-02', last_seen_at: null },
      { lexeme_id: 'c', priority: 10, due_at: '2026-01-01', last_seen_at: null },
      { lexeme_id: 'd', priority: 20, due_at: '2026-01-05', last_seen_at: null },
    ]);
    expect(list.map((x) => x.lexeme_id)).toEqual(['d', 'c', 'a', 'b']);
  });
  it('安排順序：先複習、先新字、交錯', () => {
    const r = ['r1', 'r2', 'r3', 'r4', 'r5'];
    const n = ['n1', 'n2'];
    expect(arrange(r, n, 'review_first')).toEqual([...r, ...n]);
    expect(arrange(r, n, 'new_first')).toEqual([...n, ...r]);
    expect(arrange(r, n, 'mixed', 2, 1)).toEqual(['r1', 'r2', 'n1', 'r3', 'r4', 'n2', 'r5']);
  });
  it('dayDiff', () => {
    expect(dayDiff('2026-12-01', '2026-12-09')).toBe(8);
    expect(dayDiff('2026-12-09', '2026-12-01')).toBe(-8);
  });
});

describe('7.8 錯題重現', () => {
  it('答錯隔 3–7 題、重試後答對隔 5–9 題（固定 seed 可重現）', () => {
    const rng = createRng(1);
    for (let i = 0; i < 200; i++) {
      const g = requeueGap('wrong', rng);
      expect(g).toBeGreaterThanOrEqual(3);
      expect(g).toBeLessThanOrEqual(7);
      const h = requeueGap('retry', rng);
      expect(h).toBeGreaterThanOrEqual(5);
      expect(h).toBeLessThanOrEqual(9);
    }
    expect(requeueGap('wrong', createRng(42))).toBe(requeueGap('wrong', createRng(42)));
  });
  it('插在 cursor + 1 + gap；超過結尾放最後', () => {
    const order = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
    expect(requeuePosition(order, 0, 3, 'a')).toBe(4);
    expect(requeuePosition(order, 5, 7, 'f')).toBe(10);
  });
  it('前後不能是同一個詞條', () => {
    const order = ['a', 'b', 'c', 'd', 'a', 'e', 'f'];
    // 預定位置 4：前面 d、後面 a（同一詞條）→ 往後挪到 5
    expect(requeuePosition(order, 0, 3, 'a')).toBe(6);
  });
  it('後面不足 3 題 → 交給輪末錯題', () => {
    expect(requeuePosition(['a', 'b', 'c'], 0, 5, 'a')).toBeNull();
    expect(requeuePosition(['a', 'b', 'c', 'd'], 3, 3, 'd')).toBeNull();
    expect(requeuePosition(['a', 'b', 'c', 'd'], 0, 5, 'a')).toBe(4);
  });
});

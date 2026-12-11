import { describe, expect, it } from 'vitest';
import { activeMs, bucketKey, bucketKeys, buildTrend, weekStart } from '../../src/services/analytics';
import type { Attempt } from '../../src/domain/learning';

const a = (day: string, lexeme: string, ms = 1000, quality: number | null = 5) =>
  ({ local_day: day, lexeme_id: lexeme, latency_ms: ms, quality }) as Attempt;

describe('12 統計口徑', () => {
  it('週以週一開始；月為 YYYY-MM', () => {
    expect(weekStart('2026-12-09')).toBe('2026-12-07'); // 週三 → 週一
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
    expect(weekStart('2026-12-13')).toBe('2026-12-07'); // 週日
    expect(bucketKey('2026-12-09', 'month')).toBe('2026-12');
  });
  it('區間：由舊到新，跨年月份正確', () => {
    expect(bucketKeys('2026-12-09', 'day', 3)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09']);
    expect(bucketKeys('2026-12-09', 'week', 2)).toEqual(['2026-11-30', '2026-12-07']);
    expect(bucketKeys('2026-02-15', 'month', 3)).toEqual(['2025-12', '2026-01', '2026-02']);
  });
  it('學習時間每題最多 5 分鐘', () => {
    expect(activeMs(a('2026-12-09', 'x', 10 * 60_000))).toBe(5 * 60_000);
    expect(activeMs(a('2026-12-09', 'x', -5))).toBe(0);
  });
  it('趨勢：題數、不同單字、分鐘；技術跳過不算；區間外不算', () => {
    const t = buildTrend(
      [
        a('2026-12-09', 'x', 60_000),
        a('2026-12-09', 'x', 60_000),
        a('2026-12-09', 'y', 60_000),
        a('2026-12-09', 'z', 60_000, null),
        a('2026-12-08', 'x', 30_000),
        a('2025-01-01', 'x'),
      ],
      '2026-12-09',
      'day',
    );
    expect(t).toHaveLength(14);
    expect(t.at(-1)).toMatchObject({ key: '2026-12-09', label: '12/9', attempts: 3, words: 2, minutes: 3 });
    expect(t.at(-2)).toMatchObject({ attempts: 1, words: 1, minutes: 1 });
    expect(t.slice(0, -2).every((b) => b.attempts === 0)).toBe(true);
  });
});

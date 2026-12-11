import { describe, expect, it } from 'vitest';
import { fixedClock, localDay, toUtcIso } from '../../src/lib/clock';

describe('clock（NFR-006、AC-015 時區日界線）', () => {
  it('同一 UTC 時刻在不同時區可能是不同自然日', () => {
    const t = Date.parse('2026-12-09T17:30:00Z'); // 台北已是 12/10 01:30
    expect(localDay(t, 'Asia/Taipei')).toBe('2026-12-10');
    expect(localDay(t, 'UTC')).toBe('2026-12-09');
    expect(localDay(t, 'America/Los_Angeles')).toBe('2026-12-09');
  });

  it('儲存值為 UTC ISO', () => {
    expect(toUtcIso(fixedClock('2026-12-09T10:00:00+08:00').now())).toBe('2026-12-09T02:00:00.000Z');
  });

  it('無效時間拋錯', () => {
    expect(() => fixedClock('not-a-date')).toThrow();
  });
});

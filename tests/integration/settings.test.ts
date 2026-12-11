import { describe, expect, it } from 'vitest';
import { freshDb } from './helpers';
import { getSettings, updateSettings } from '../../src/services/settings';

describe('設定儲存', () => {
  it('同時改兩個設定，兩個都會留下（不會互相覆蓋）', async () => {
    const db = freshDb();
    await Promise.all([
      updateSettings(db, { stats_granularity: 'week' }),
      updateSettings(db, { stats_metric: 'words' }),
    ]);
    const s = await getSettings(db);
    expect(s.stats_granularity).toBe('week');
    expect(s.stats_metric).toBe('words');
  });
});

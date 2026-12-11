import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { freshDb, stepClock } from './helpers';
import { applySeed, seedIntact, type SeedData } from '../../src/db/seed';
import { TEST_SEED } from '../../src/db/seed-data/test';
import type { VocabDb } from '../../src/db/schema';
import { SessionService } from '../../src/services/session';
import { FavoriteService } from '../../src/services/favorites';
import { getSettings, updateSettings } from '../../src/services/settings';

let db: VocabDb;
let clock: ReturnType<typeof stepClock>;
beforeEach(async () => {
  db = freshDb();
  clock = stepClock('2026-12-10T02:00:00Z');
  await applySeed(db, clock, TEST_SEED);
});

/** 模擬正式字庫升級：新字庫、移除舊測試字庫 */
const NEXT: SeedData = {
  version: 2,
  label: 'next',
  source: 'test',
  retired_book_ids: ['builtin-elementary', 'builtin-junior', 'builtin-senior'],
  books: [
    {
      id: 'builtin-moe-1',
      level: 'elementary',
      name: '第一級',
      rows: [
        ['apple', 'noun', '蘋果'],
        ['zoo', 'noun', '動物園'],
        ['apple', 'noun', '蘋果'],
      ],
    },
    { id: 'builtin-moe-2', level: 'junior_high', name: '第二級', rows: [['bank', 'noun', '銀行']] },
  ],
};

describe('內建字庫升級（DATA-04）', () => {
  it('換成新版：舊測試字庫移除；同一個字共用詞條，學習紀錄保留；孤兒單字清掉', async () => {
    const svc = new SessionService(db, clock, 'Asia/Taipei');
    const s = await svc.createSession(
      {
        wordbook_ids: ['builtin-elementary'],
        modes: ['mcq'],
        mcq_directions: ['en_zh'],
        plan: 'single',
        count: 2,
        order: 'original',
      },
      1,
    );
    const items = await svc.items(s.id);
    for (const it of items) {
      await svc.submitAttempt(s.id, it.id, { idempotency_key: it.id, answer: it.lexeme_id, latency_ms: 1 });
      await svc.advance(s.id);
    }
    const appleId = (await db.lexemes.where('normalized_key').equals('apple').first())!.id;
    const catId = (await db.lexemes.where('normalized_key').equals('cat').first())!.id; // 第二題，有作答
    const dogId = (await db.lexemes.where('normalized_key').equals('dog').first())!.id; // 沒作答
    await new FavoriteService(db, clock).setFavorite(
      (await db.lexemes.where('normalized_key').equals('book').first())!.id,
      true,
    );
    await updateSettings(db, {
      active_wordbook_ids: ['builtin-elementary', 'builtin-junior'],
      onboarded: true,
    });

    expect(await applySeed(db, clock, NEXT)).toBe(true);
    expect((await db.wordbooks.toArray()).map((b) => b.id).sort()).toEqual([
      'builtin-moe-1',
      'builtin-moe-2',
    ]);
    expect((await db.lexemes.where('normalized_key').equals('apple').first())!.id).toBe(appleId);
    expect(await db.entries.where('wordbook_id').equals('builtin-moe-1').count()).toBe(2);
    expect(await db.mode_progress.where('lexeme_id').equals(appleId).count()).toBe(1);
    expect(await db.lexemes.get(catId)).toBeTruthy(); // 有學習紀錄 → 保留
    expect(await db.lexemes.get(dogId)).toBeUndefined(); // 孤兒 → 清掉
    expect(await db.lexemes.where('normalized_key').equals('book').count()).toBe(1); // 收藏 → 保留
    expect((await getSettings(db)).active_wordbook_ids).toEqual(['builtin-moe-1']);
    expect(await seedIntact(db, NEXT)).toBe(true);
    expect(await applySeed(db, clock, NEXT)).toBe(false); // 同版本不重寫
    // 同一詞性＋中文的字義不重複
    expect(
      (await db.senses.where('lexeme_id').equals(appleId).toArray()).filter((x) => x.meaning_zh === '蘋果'),
    ).toHaveLength(1);
  });

  it('大量資料批次寫入：5,000 字在合理時間內完成', async () => {
    const rows = Array.from(
      { length: 5000 },
      (_, i) => [`word${i}`, 'noun', `字${i}`] as [string, 'noun', string],
    );
    const big: SeedData = {
      version: 3,
      label: 'big',
      source: 't',
      books: [{ id: 'big', level: 'custom', name: 'big', rows }],
    };
    const t0 = performance.now();
    await applySeed(db, clock, big);
    const ms = performance.now() - t0;
    expect(await db.entries.where('wordbook_id').equals('big').count()).toBe(5000);
    expect(ms).toBeLessThan(15000);
  }, 30000);
});

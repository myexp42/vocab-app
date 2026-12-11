import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { freshDb, stepClock } from './helpers';
import { applySeed } from '../../src/db/seed';
import { OFFICIAL_SEED } from '../../src/db/seed-data/official';
import { TEST_SEED } from '../../src/db/seed-data/test';
import { POS } from '../../src/domain/catalog';
import { normalizeKey } from '../../src/algorithms/normalize';

// 正式內建字庫的資料檢查（E2E 用測試種子，正式資料在這裡驗證）
describe('正式內建字庫（教育部 2,000 字＋大考中心高中參考詞彙）', () => {
  it('8 本字庫、字數與來源相符；每個字都有詞性與中文', () => {
    const b = OFFICIAL_SEED.books;
    expect(b.map((x) => x.id)).toEqual([
      'builtin-moe-basic',
      'builtin-moe-advanced',
      'builtin-ceec-1',
      'builtin-ceec-2',
      'builtin-ceec-3',
      'builtin-ceec-4',
      'builtin-ceec-5',
      'builtin-ceec-6',
    ]);
    expect(b[0]!.rows.length).toBeGreaterThanOrEqual(1200);
    expect(b[1]!.rows.length).toBeGreaterThanOrEqual(780);
    for (const x of b.slice(2)) expect(x.rows.length).toBeGreaterThanOrEqual(1000);
    for (const x of b)
      for (const [w, pos, zh] of x.rows) {
        expect(w.trim()).toBe(w);
        expect(w.length).toBeGreaterThan(0);
        expect(POS).toContain(pos);
        expect(zh.trim().length).toBeGreaterThan(0);
        expect(zh).not.toMatch(/[|\n]/);
      }
    const all = new Set(b.flatMap((x) => x.rows.map((r) => normalizeKey(r[0]))));
    expect(all.size).toBeGreaterThan(6000);
    // 抽查：常見字與大考中心寫法展開
    const find = (w: string) => b.flatMap((x) => x.rows).find((r) => r[0] === w);
    expect(find('apple')?.[2]).toContain('蘋果');
    expect(find('achievement')?.[1]).toBe('noun');
    expect(find('bike')).toBeTruthy();
    expect(find('argueargument')).toBeUndefined();
    expect(OFFICIAL_SEED.source).toContain('大學入學考試中心');
  });

  it('首次寫入：詞條共用（AC-001）、取代測試種子', async () => {
    const db = freshDb();
    const clock = stepClock('2026-12-10T02:00:00Z');
    await applySeed(db, clock, TEST_SEED);
    const t0 = performance.now();
    await applySeed(db, clock, OFFICIAL_SEED);
    const ms = performance.now() - t0;
    expect(await db.wordbooks.count()).toBe(8);
    expect(await db.lexemes.where('normalized_key').equals('apple').count()).toBe(1);
    const apple = (await db.lexemes.where('normalized_key').equals('apple').first())!;
    const books = (await db.entries.where('lexeme_id').equals(apple.id).toArray()).map((e) => e.wordbook_id);
    expect(books).toContain('builtin-moe-basic');
    expect(books).toContain('builtin-ceec-1');
    expect(ms).toBeLessThan(60_000);
  }, 120_000);
});

import { beforeEach, describe, expect, it } from 'vitest';
import { freshDb, stepClock } from './helpers';
import { applySeed } from '../../src/db/seed';
import { TEST_SEED } from '../../src/db/seed-data/test';
import { CatalogService } from '../../src/services/catalog';
import type { VocabDb } from '../../src/db/schema';
import { DomainError } from '../../src/domain/enums';

let db: VocabDb;
let clock: ReturnType<typeof stepClock>;
let cat: CatalogService;

beforeEach(async () => {
  db = freshDb();
  clock = stepClock();
  cat = new CatalogService(db, clock);
  await applySeed(db, clock);
});

describe('種子字庫（DATA-04）', () => {
  it('建立三個內建唯讀字庫', async () => {
    const books = await cat.listWordbooks();
    expect(books.map((b) => [b.level, b.readonly, b.type])).toEqual([
      ['elementary', true, 'builtin'],
      ['junior_high', true, 'builtin'],
      ['senior_high', true, 'builtin'],
    ]);
    expect(books.map((b) => b.entry_count)).toEqual([12, 10, 12]); // 國中 bank、light 各兩個字義，關聯只算一次
  });
  it('重複執行不重複寫入', async () => {
    const before = await db.senses.count();
    expect(await applySeed(db, clock)).toBe(false);
    expect(await db.senses.count()).toBe(before);
    expect((await db.meta.get('seed_version'))?.value).toBe(TEST_SEED.version);
  });
});

describe('AC-001（資料層）同一詞條跨字庫共用', () => {
  it('apple 同時在國小與國中，只有一個 lexeme，兩個字庫各有關聯', async () => {
    const apples = await db.lexemes.where('normalized_key').equals('apple').toArray();
    expect(apples).toHaveLength(1);
    const links = await db.entries.where('lexeme_id').equals(apples[0]!.id).toArray();
    expect(links.map((l) => l.wordbook_id).sort()).toEqual(['builtin-elementary', 'builtin-junior']);
  });
  it('自訂字庫加入 Apple → 命中同一詞條（不分大小寫）', async () => {
    const wb = await cat.createWordbook('我的單字');
    await expect(
      cat.addWord({ wordbook_id: wb.id, word: ' Apple ', meaning_zh: '蘋果', part_of_speech: 'noun' }),
    ).rejects.toMatchObject({
      code: 'DUPLICATE_LEXEME',
    });
    await cat.addWord(
      { wordbook_id: wb.id, word: 'Apple', meaning_zh: '蘋果公司', part_of_speech: 'noun' },
      'new_sense',
    );
    expect(await db.lexemes.where('normalized_key').equals('apple').count()).toBe(1);
    const senses = await cat.activeSenses((await cat.findByWord('apple'))!.id);
    expect(senses.map((s) => s.meaning_zh)).toContain('蘋果公司');
  });
  it('多義詞 bank 保留兩個字義', async () => {
    const bank = (await cat.findByWord('bank'))!;
    expect((await cat.activeSenses(bank.id)).map((s) => s.meaning_zh)).toEqual(['銀行', '河岸']);
  });
});

describe('CatalogService（FR-WORD-001／002／003／007）', () => {
  it('必填驗證', async () => {
    const wb = await cat.createWordbook('A');
    const bad = [
      { word: '', meaning_zh: 'x', part_of_speech: 'noun' as const },
      { word: '中文', meaning_zh: 'x', part_of_speech: 'noun' as const },
      { word: 'ok', meaning_zh: ' ', part_of_speech: 'noun' as const },
    ];
    for (const b of bad)
      await expect(cat.addWord({ wordbook_id: wb.id, ...b })).rejects.toBeInstanceOf(DomainError);
  });
  it('內建字庫不能新增、改名、刪除', async () => {
    await expect(
      cat.addWord({
        wordbook_id: 'builtin-elementary',
        word: 'zzz',
        meaning_zh: 'x',
        part_of_speech: 'noun',
      }),
    ).rejects.toThrow('內建');
    await expect(cat.renameWordbook('builtin-elementary', 'x')).rejects.toThrow();
    await expect(cat.deleteWordbook('builtin-elementary')).rejects.toThrow();
  });
  it('內建字義可覆寫，原資料不變，可還原', async () => {
    const cat2 = (await cat.findByWord('cat'))!;
    const [orig] = await cat.activeSenses(cat2.id);
    const ov = await cat.updateSense(orig!.id, { meaning_zh: '貓咪' });
    expect((await db.senses.get(orig!.id))!.meaning_zh).toBe('貓');
    expect((await cat.activeSenses(cat2.id)).map((s) => s.meaning_zh)).toEqual(['貓咪']);
    await cat.revertOverride(ov.id);
    expect((await cat.activeSenses(cat2.id)).map((s) => s.meaning_zh)).toEqual(['貓']);
  });
  it('刪除字庫只刪關聯，詞條與字義保留（FR-WORD-007）', async () => {
    const wb = await cat.createWordbook('B');
    const { lexeme } = await cat.addWord({
      wordbook_id: wb.id,
      word: 'zebra',
      meaning_zh: '斑馬',
      part_of_speech: 'noun',
    });
    await cat.deleteWordbook(wb.id);
    expect(await db.wordbooks.get(wb.id)).toBeUndefined();
    expect(await db.entries.where('wordbook_id').equals(wb.id).count()).toBe(0);
    expect(await db.lexemes.get(lexeme.id)).toBeDefined();
  });
  it('刪除自訂詞條：只有一個關聯時刪核心；有其他關聯時只移除關聯', async () => {
    const a = await cat.createWordbook('A');
    const b = await cat.createWordbook('B');
    await cat.addWord({ wordbook_id: a.id, word: 'kiwi', meaning_zh: '奇異果', part_of_speech: 'noun' });
    await cat.addWord(
      { wordbook_id: b.id, word: 'kiwi', meaning_zh: '奇異果', part_of_speech: 'noun' },
      'link_only',
    );
    const eA = (await cat.listEntries(a.id)).items[0]!.entry;
    expect(await cat.deleteWord(eA.id)).toBe('unlinked');
    const eB = (await cat.listEntries(b.id)).items[0]!.entry;
    expect(await cat.deleteWord(eB.id)).toBe('deleted');
    expect(await cat.findByWord('kiwi')).toBeUndefined();
  });
  it('搜尋英文或中文', async () => {
    expect((await cat.listEntries('builtin-junior', { q: 'BANK' })).total).toBe(1);
    expect((await cat.listEntries('builtin-junior', { q: '河岸' })).total).toBe(1);
  });
});

describe('內建字庫遺失時自動補回', () => {
  it('內建字庫或其單字被刪掉，下次啟動會重建（不重複）', async () => {
    const before = await db.senses.count();
    await db.wordbooks.delete('builtin-junior');
    await db.entries.where('wordbook_id').equals('builtin-senior').delete();
    expect(await applySeed(db, clock)).toBe(true);
    const books = await cat.listWordbooks();
    expect(books.map((b) => [b.id, b.entry_count])).toEqual([
      ['builtin-elementary', 12],
      ['builtin-junior', 10],
      ['builtin-senior', 12],
    ]);
    expect(await db.senses.count()).toBe(before);
  });
});

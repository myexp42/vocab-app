import { beforeEach, describe, expect, it } from 'vitest';
import { freshDb, stepClock } from './helpers';
import { applySeed } from '../../src/db/seed';
import { CatalogService } from '../../src/services/catalog';
import {
  buildBackup,
  clearAllData,
  latestSnapshot,
  markBackedUp,
  parseBackup,
  reminderState,
  restoreBackup,
  undoRestore,
  countAttemptForBackup,
} from '../../src/services/backup';
import { getSettings, updateSettings } from '../../src/services/settings';
import type { VocabDb } from '../../src/db/schema';

let db: VocabDb;
let clock: ReturnType<typeof stepClock>;
let cat: CatalogService;
const remind = { days: 7, attempts: 200 };

beforeEach(async () => {
  db = freshDb();
  clock = stepClock();
  cat = new CatalogService(db, clock);
  await applySeed(db, clock);
});

describe('UT-BAK-01 匯出／還原（SET-005、NFR-009）', () => {
  it('換手機：舊機匯出 → 新機還原後資料一致', async () => {
    const wb = await cat.createWordbook('我的');
    await cat.addWord({
      wordbook_id: wb.id,
      word: 'zebra',
      meaning_zh: '斑馬',
      part_of_speech: 'noun',
      example_en: 'A zebra runs.',
      example_zh: '斑馬在跑。',
    });
    await updateSettings(db, { daily_new: 7, onboarded: true });
    const text = JSON.stringify(await buildBackup(db, clock, 'test'));

    const phone2 = freshDb();
    await applySeed(phone2, clock);
    const { backup, summary } = await parseBackup(text);
    expect(summary.user_words).toBe(1);
    await restoreBackup(phone2, clock, backup, 'test');

    const cat2 = new CatalogService(phone2, clock);
    expect((await cat2.listWordbooks()).map((b) => b.name)).toContain('我的');
    const z = (await cat2.findByWord('zebra'))!;
    expect((await cat2.activeSenses(z.id))[0]!.examples[0]!.text_zh).toBe('斑馬在跑。');
    expect((await getSettings(phone2)).daily_new).toBe(7);
    expect(await phone2.lexemes.count()).toBe(await db.lexemes.count());
  });

  it('檢查碼不符 → 拒絕', async () => {
    const b = await buildBackup(db, clock, 'test');
    (b.tables.wordbooks[0] as { name: string }).name = '被改過';
    await expect(parseBackup(JSON.stringify(b))).rejects.toThrow('檢查碼');
  });

  it('非備份檔、較新版本 → 拒絕', async () => {
    await expect(parseBackup('hello')).rejects.toThrow('JSON');
    await expect(parseBackup('{"format":"x"}')).rejects.toThrow('不是本 App');
    const b = await buildBackup(db, clock, 'test');
    await expect(parseBackup(JSON.stringify({ ...b, schema_version: 999 }))).rejects.toThrow('較新版本');
  });

  it('還原前自動快照，可復原一次', async () => {
    const wb = await cat.createWordbook('原本的');
    const other = freshDb();
    await applySeed(other, clock);
    const { backup } = await parseBackup(JSON.stringify(await buildBackup(other, clock, 'test')));

    await restoreBackup(db, clock, backup, 'test');
    expect(await db.wordbooks.get(wb.id)).toBeUndefined();
    expect(await latestSnapshot(db)).not.toBeNull();

    await undoRestore(db, clock);
    expect((await db.wordbooks.get(wb.id))?.name).toBe('原本的');
    expect(await latestSnapshot(db)).toBeNull();
  });

  it('清除全部資料後重新建立內建字庫', async () => {
    await cat.createWordbook('X');
    await clearAllData(db, clock);
    const books = await cat.listWordbooks();
    expect(books.every((b) => b.type === 'builtin')).toBe(true);
    expect(books).toHaveLength(3);
  });
});

describe('UT-BAK-REMIND 備份提醒（整合）', () => {
  it('只有內建資料不提醒；有自訂資料但剛開始不提醒，滿天數才提醒；備份後清除；滿 200 題再提醒；滿 7 天再提醒', async () => {
    expect((await reminderState(db, clock, remind)).due).toBe(false);
    const wb = await cat.createWordbook('A');
    await cat.addWord({ wordbook_id: wb.id, word: 'owl', meaning_zh: '貓頭鷹', part_of_speech: 'noun' });
    expect((await reminderState(db, clock, remind)).due).toBe(false); // 第一次使用不跳提醒
    clock.advance(7 * 86_400_000);
    expect(await reminderState(db, clock, remind)).toMatchObject({ due: true, reason: 'never' });

    await markBackedUp(db, clock);
    expect((await reminderState(db, clock, remind)).due).toBe(false);

    await countAttemptForBackup(db, 200);
    expect(await reminderState(db, clock, remind)).toMatchObject({ due: true, reason: 'attempts' });

    await markBackedUp(db, clock);
    clock.advance(7 * 86_400_000);
    expect(await reminderState(db, clock, remind)).toMatchObject({
      due: true,
      reason: 'days',
      days_since: 7,
    });
  });

  it('還原後視為已在備份時間點備份', async () => {
    const b = await buildBackup(db, clock, 'test');
    clock.advance(86_400_000);
    await restoreBackup(db, clock, b, 'test');
    const st = await reminderState(db, clock, remind);
    expect(st.last_backup_at).toBe(b.created_at);
    expect(st.attempts_since).toBe(0);
  });
});

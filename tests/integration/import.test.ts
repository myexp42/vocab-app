import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureFile, freshDb, stepClock } from './helpers';
import { applySeed } from '../../src/db/seed';
import { CatalogService } from '../../src/services/catalog';
import {
  autoMap,
  commitImport,
  existingKeys,
  issuesCsv,
  readWorkbook,
  validateRows,
} from '../../src/services/import';
import type { VocabDb } from '../../src/db/schema';

let db: VocabDb;
let clock: ReturnType<typeof stepClock>;
let cat: CatalogService;

beforeEach(async () => {
  db = freshDb();
  clock = stepClock();
  cat = new CatalogService(db, clock);
  await applySeed(db, clock);
});

async function preview() {
  const sheets = await readWorkbook(await fixtureFile('sample.xlsx'));
  const s = sheets[0]!;
  return validateRows(s, autoMap(s.headers), await existingKeys(db), 'sample.xlsx');
}

describe('Excel 讀取與欄位對應（IMP-002／003）', () => {
  it('讀出兩張工作表與標題', async () => {
    const sheets = await readWorkbook(await fixtureFile('sample.xlsx'));
    expect(sheets.map((s) => s.name)).toEqual(['單字', 'Sheet2']);
    expect(autoMap(sheets[1]!.headers)).toMatchObject({
      word: 0,
      meaning_zh: 1,
      part_of_speech: 2,
      phonetic: -1,
    });
  });
  it('拒絕非 .xlsx 與過大的檔案', async () => {
    await expect(
      readWorkbook({ name: 'a.xls', size: 10, arrayBuffer: async () => new ArrayBuffer(0) }),
    ).rejects.toThrow('.xlsx');
    await expect(
      readWorkbook({ name: 'a.xlsx', size: 99e6, arrayBuffer: async () => new ArrayBuffer(0) }),
    ).rejects.toThrow('太大');
  });
});

describe('AC-007 驗證預覽', () => {
  it('逐列標示：有效、空 word、重複、詞性錯、程度錯；空白列忽略', async () => {
    const p = await preview();
    const by = (n: number) => p.rows.find((r) => r.row_no === n)!;
    expect(p.rows.map((r) => r.row_no)).not.toContain(10);
    expect(by(2).status).toBe('ok');
    expect(by(3)).toMatchObject({ status: 'error' });
    expect(by(3).issues[0]).toMatchObject({ field: 'word', code: 'VALIDATION_ERROR' });
    expect(by(4)).toMatchObject({ status: 'warning', duplicate: 'in_db' });
    expect(by(5).issues.map((i) => i.field)).toEqual(expect.arrayContaining(['example_zh', 'word']));
    expect(by(6).status).toBe('error');
    expect(by(7)).toMatchObject({ status: 'ok', duplicate: 'none' });
    expect(by(8)).toMatchObject({ duplicate: 'in_file' });
    expect(by(9)).toMatchObject({ status: 'ok', duplicate: 'none' });
    expect(by(11).issues[0]).toMatchObject({ field: 'level' });
    expect(p.counts).toMatchObject({ total: 9, error: 3 });
  });
  it('錯誤清單 CSV 含 BOM 與列號', async () => {
    const csv = issuesCsv(await preview());
    expect(csv.startsWith('﻿列號,欄位')).toBe(true);
    expect(csv).toContain('3,英文單字,錯誤,VALIDATION_ERROR');
  });
});

describe('AC-007 寫入', () => {
  it('有錯誤列且未選「只匯入有效列」→ 拒絕，完全不寫入', async () => {
    const wb = await cat.createWordbook('匯入');
    const before = await db.lexemes.count();
    await expect(
      commitImport(db, clock, await preview(), {
        wordbook_id: wb.id,
        duplicate_strategy: 'skip',
        only_valid: false,
      }),
    ).rejects.toMatchObject({ code: 'IMPORT_ROW_INVALID' });
    expect(await db.lexemes.count()).toBe(before);
    expect(await db.import_jobs.count()).toBe(0);
  });

  it('只匯入有效列＋略過重複：既有字不動', async () => {
    const wb = await cat.createWordbook('匯入');
    const { job } = await commitImport(db, clock, await preview(), {
      wordbook_id: wb.id,
      duplicate_strategy: 'skip',
      only_valid: true,
    });
    expect(job.totals).toMatchObject({ invalid: 3, inserted_lexemes: 2 }); // banana、tiger
    const bank = (await cat.findByWord('bank'))!;
    expect((await cat.activeSenses(bank.id)).map((s) => s.meaning_zh)).not.toContain('堤防');
    const tiger = (await cat.findByWord('tiger'))!;
    expect((await cat.activeSenses(tiger.id)).map((s) => s.meaning_zh)).toEqual(['老虎', '虎頭蜂(誤)']); // NFKC 把全形括號轉為半形
    expect(await db.import_rows.where('job_id').equals(job.id).count()).toBe(9);
  });

  it('建立新字義：bank 多一個字義；Apple 相同字義只加入字庫', async () => {
    const wb = await cat.createWordbook('匯入');
    await commitImport(db, clock, await preview(), {
      wordbook_id: wb.id,
      duplicate_strategy: 'new_sense',
      only_valid: true,
    });
    const bank = (await cat.findByWord('bank'))!;
    expect((await cat.activeSenses(bank.id)).map((s) => s.meaning_zh)).toEqual(['銀行', '河岸', '堤防']);
    const apple = (await cat.findByWord('apple'))!;
    expect((await cat.activeSenses(apple.id)).filter((s) => s.meaning_zh === '蘋果')).toHaveLength(1);
    const ids = (await cat.listEntries(wb.id)).items.map((v) => v.lexeme.normalized_key);
    expect(ids).toEqual(expect.arrayContaining(['banana', 'apple', 'bank', 'tiger']));
  });

  it('以非空欄位補齊：不覆蓋既有字義，只補空白', async () => {
    const wb = await cat.createWordbook('匯入');
    await commitImport(db, clock, await preview(), {
      wordbook_id: wb.id,
      duplicate_strategy: 'fill',
      only_valid: true,
    });
    const bank = (await cat.findByWord('bank'))!;
    expect((await cat.activeSenses(bank.id)).map((s) => s.meaning_zh)).toEqual(['銀行', '河岸']);
  });

  it('不能匯入到內建字庫', async () => {
    await expect(
      commitImport(db, clock, await preview(), {
        wordbook_id: 'builtin-elementary',
        duplicate_strategy: 'skip',
        only_valid: true,
      }),
    ).rejects.toThrow('內建');
  });
});

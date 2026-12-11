import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { freshDb, stepClock } from './helpers';
import { applySeed } from '../../src/db/seed';
import { CatalogService } from '../../src/services/catalog';
import { autoMap, commitImport, existingKeys, readWorkbook, validateRows } from '../../src/services/import';

// 給使用者的匯入範例檔必須能直接匯入、沒有錯誤
describe('docs/import-example.xlsx', () => {
  it('全部列都有效，可完整匯入', async () => {
    const buf = await readFile(new URL('../../docs/import-example.xlsx', import.meta.url));
    const sheets = await readWorkbook({
      name: 'import-example.xlsx',
      size: buf.byteLength,
      arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    });
    const db = freshDb();
    const clock = stepClock();
    await applySeed(db, clock);
    const s = sheets[0]!;
    const p = validateRows(s, autoMap(s.headers), await existingKeys(db), 'import-example.xlsx');
    expect(p.counts).toMatchObject({ total: 20, error: 0 });
    const wb = await new CatalogService(db, clock).createWordbook('範例');
    const { job } = await commitImport(db, clock, p, {
      wordbook_id: wb.id,
      duplicate_strategy: 'new_sense',
      only_valid: false,
    });
    expect(job.totals.invalid).toBe(0);
    const orange = await db.lexemes.where('normalized_key').equals('orange').first();
    expect(await db.senses.where('lexeme_id').equals(orange!.id).count()).toBe(2);
  });
});

import type { Level } from '../domain/enums';
import type { Lexeme, PartOfSpeech, Sense, Wordbook, WordbookEntry, Example } from '../domain/catalog';
import { normalizeKey, cleanDisplay } from '../algorithms/normalize';
import { newId } from '../lib/id';
import type { Clock } from '../lib/clock';
import { toUtcIso } from '../lib/clock';
import { getMeta, setMeta, type VocabDb } from './schema';

// DATA-04 / 規格 8.5：內建字庫。資料（seed-data/）與寫入邏輯分開：
// - 正式版：教育部國中小 2,000 字＋大考中心高中參考詞彙表（中文由 Claude 補寫，見 seed-data/official.ts）
// - 測試版：少量固定單字，給自動測試用（建置時 VITE_SEED=test）

/** [英文, 詞性, 中文, 例句英文?, 例句中文?] */
export type SeedRow = [word: string, pos: PartOfSpeech, zh: string, exEn?: string, exZh?: string];

export interface SeedBook {
  id: string;
  level: Level;
  name: string;
  rows: SeedRow[];
}

export interface SeedData {
  version: number;
  label: string;
  /** 字表出處（顯示在設定頁） */
  source: string;
  books: SeedBook[];
  /** 舊版內建字庫：升級時移除（單字的學習紀錄保留，因為進度跟著單字走） */
  retired_book_ids?: string[];
}

/** 測試種子：Vitest（mode test）、E2E 建置（vite build --mode e2e），或明確設定 VITE_SEED=test */
const IS_TEST =
  import.meta.env.MODE === 'test' || import.meta.env.MODE === 'e2e' || import.meta.env.VITE_SEED === 'test';

/** 建置時決定用哪一份內建字庫；正式資料較大，用動態載入（獨立檔案，離線快取） */
export async function loadSeedData(): Promise<SeedData> {
  if (IS_TEST) return (await import('./seed-data/test')).TEST_SEED;
  return (await import('./seed-data/official')).OFFICIAL_SEED;
}

/** 介面顯示用的字庫說明（同步取得，不需載入整份資料） */
export const SEED_LABEL = IS_TEST
  ? '測試種子 v1（非正式課綱字庫）'
  : '教育部國中小 2,000 字＋大考中心高中參考詞彙表';

/** 給使用者看的補充說明（首頁第一次設定、字庫頁） */
export const SEED_NOTE = IS_TEST
  ? '目前內建字庫只是測試用的少量單字。'
  : '中文意思由 Claude 補寫，未經人工校對；發現錯誤可以在「字庫」裡點單字修改。';

/** 出處（大考中心詞彙表的使用條件要求註明出處） */
export const SEED_SOURCE = IS_TEST
  ? '由 Claude 撰寫的測試資料'
  : '教育部《十二年國民基本教育課程綱要 英語文》附錄五 參考字彙表（2,000 字）；財團法人大學入學考試中心基金會《高中英文參考詞彙表》（111 學年度起適用），著作權屬大考中心，僅供非營利使用。中文意思與詞性由 Claude 補寫，未經人工校對。';

/**
 * 建立或升級內建字庫。版本相同且完整時不重複寫入；詞條以 normalized_key 共用（AC-001）。
 * 批次讀寫（數千字時首次啟動也要快）。
 */
export async function applySeed(db: VocabDb, clock: Clock, data?: SeedData): Promise<boolean> {
  const seed = data ?? (await loadSeedData());
  const current = await getMeta<number>(db, 'seed_version');
  if (current === seed.version && (await seedIntact(db, seed))) return false;
  const now = toUtcIso(clock.now());

  await db.transaction(
    'rw',
    [
      db.meta,
      db.wordbooks,
      db.lexemes,
      db.senses,
      db.examples,
      db.entries,
      db.settings,
      db.attempts,
      db.favorites,
    ],
    async () => {
      // 1. 移除舊版內建字庫（例如測試種子）；把設定裡選的字庫換成新版第一本
      const retired = (seed.retired_book_ids ?? []).filter((id) => !seed.books.some((b) => b.id === id));
      for (const id of retired) {
        await db.entries.where('wordbook_id').equals(id).delete();
        await db.wordbooks.delete(id);
      }
      if (retired.length) {
        const row = await db.settings.get('user');
        const v = (row?.value ?? {}) as {
          active_wordbook_ids?: string[];
          last_session?: { wordbook_ids: string[] } | null;
        };
        const swap = (ids: string[]) => {
          const kept = ids.filter((id) => !retired.includes(id));
          return kept.length || !ids.length ? kept : [seed.books[0]!.id];
        };
        if (row && (v.active_wordbook_ids?.some((id) => retired.includes(id)) || v.last_session)) {
          const next = { ...v };
          if (v.active_wordbook_ids) next.active_wordbook_ids = swap(v.active_wordbook_ids);
          if (v.last_session?.wordbook_ids.some((id) => retired.includes(id))) next.last_session = null;
          await db.settings.put({ key: 'user', value: next });
        }
      }

      // 2. 一次讀出既有資料
      const lexByKey = new Map<string, Lexeme>();
      await db.lexemes.each((l) => lexByKey.set(l.normalized_key, l));
      const sensesByLex = new Map<string, Sense[]>();
      await db.senses.each((s) => sensesByLex.set(s.lexeme_id, [...(sensesByLex.get(s.lexeme_id) ?? []), s]));
      const hasEntry = new Set<string>();
      for (const b of seed.books)
        await db.entries
          .where('wordbook_id')
          .equals(b.id)
          .each((e) => hasEntry.add(`${e.wordbook_id}|${e.lexeme_id}`));

      // 3. 算出要新增的資料
      const addLex: Lexeme[] = [];
      const addSense: Sense[] = [];
      const addEx: Example[] = [];
      const addEntry: WordbookEntry[] = [];
      for (const [bi, book] of seed.books.entries()) {
        const old = await db.wordbooks.get(book.id);
        const wb: Wordbook = {
          id: book.id,
          type: 'builtin',
          level: book.level,
          name: book.name,
          version: seed.version,
          readonly: true,
          sort_order: bi,
          created_at: old?.created_at ?? now,
          archived_at: old?.archived_at ?? null,
        };
        await db.wordbooks.put(wb);
        let order = (await db.entries.where('wordbook_id').equals(book.id).count()) || 0;
        for (const [word, pos, zh, exEn, exZh] of book.rows) {
          const key = normalizeKey(word);
          let lex = lexByKey.get(key);
          if (!lex) {
            lex = {
              id: newId(),
              display_word: cleanDisplay(word),
              normalized_key: key,
              language: 'en',
              phonetic: null,
              source_type: 'builtin',
              created_at: now,
            };
            lexByKey.set(key, lex);
            addLex.push(lex);
          }
          // 內建字義以「詞性＋中文」判斷是否已存在，避免升級時重複
          const senses = sensesByLex.get(lex.id) ?? [];
          let sense = senses.find(
            (s) => s.source_type === 'builtin' && s.part_of_speech === pos && s.meaning_zh === zh,
          );
          if (!sense) {
            sense = {
              id: newId(),
              lexeme_id: lex.id,
              meaning_zh: zh,
              part_of_speech: pos,
              source_type: 'builtin',
              source_id: book.id,
              is_primary: !senses.some((s) => s.is_primary),
              ord: senses.length,
              overrides_sense_id: null,
              archived_at: null,
              created_at: now,
            };
            senses.push(sense);
            sensesByLex.set(lex.id, senses);
            addSense.push(sense);
            if (exEn)
              addEx.push({
                id: newId(),
                sense_id: sense.id,
                text_en: exEn,
                text_zh: exZh ?? '',
                source_type: 'builtin',
              });
          }
          const k = `${book.id}|${lex.id}`;
          if (!hasEntry.has(k)) {
            hasEntry.add(k);
            addEntry.push({
              id: newId(),
              wordbook_id: book.id,
              lexeme_id: lex.id,
              sense_id: sense.id,
              order_index: order++,
              difficulty: null,
              tags: [],
            });
          }
        }
      }
      await db.lexemes.bulkAdd(addLex);
      await db.senses.bulkAdd(addSense);
      await db.examples.bulkAdd(addEx);
      await db.entries.bulkAdd(addEntry);

      // 4. 舊內建字庫留下的孤兒單字（不在任何字庫、沒作答、沒收藏）一併清掉
      if (retired.length) {
        const linked = new Set<string>();
        await db.entries.each((e) => linked.add(e.lexeme_id));
        const orphans = await db.lexemes
          .filter((l) => l.source_type === 'builtin' && !linked.has(l.id))
          .toArray();
        for (const l of orphans) {
          if ((await db.attempts.where('lexeme_id').equals(l.id).count()) > 0) continue;
          if (await db.favorites.get(l.id)) continue;
          const ids = (sensesByLex.get(l.id) ?? []).map((s) => s.id);
          await db.examples.where('sense_id').anyOf(ids).delete();
          await db.senses.where('lexeme_id').equals(l.id).delete();
          await db.lexemes.delete(l.id);
        }
      }
      await setMeta(db, 'seed_version', seed.version);
    },
  );
  return true;
}

/** 內建字庫與其單字清單是否完整存在 */
export async function seedIntact(db: VocabDb, data?: SeedData): Promise<boolean> {
  const seed = data ?? (await loadSeedData());
  for (const b of seed.books) {
    if (!(await db.wordbooks.get(b.id))) return false;
    if ((await db.entries.where('wordbook_id').equals(b.id).count()) === 0) return false;
  }
  return true;
}

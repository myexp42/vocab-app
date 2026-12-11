import { cleanDisplay, cleanText, normalizeKey, parseTags } from '../algorithms/normalize';
import {
  POS,
  type Example,
  type Lexeme,
  type PartOfSpeech,
  type Sense,
  type Wordbook,
  type WordbookEntry,
} from '../domain/catalog';
import { DomainError } from '../domain/enums';
import { toUtcIso, type Clock } from '../lib/clock';
import { newId } from '../lib/id';
import type { VocabDb } from '../db/schema';

// CatalogService（10.1）：字庫、詞條、字義、例句、標籤、去重。

export interface WordbookSummary extends Wordbook {
  entry_count: number;
}

export interface WordView {
  entry: WordbookEntry;
  lexeme: Lexeme;
  senses: (Sense & { examples: Example[] })[];
}

export interface NewWordInput {
  wordbook_id: string;
  word: string;
  meaning_zh: string;
  part_of_speech: PartOfSpeech;
  phonetic?: string | null;
  example_en?: string | null;
  example_zh?: string | null;
  tags?: string;
}

/** 同 key 已存在時，UI 讓使用者選：新增字義／只加入字庫／取消（8.4） */
export type DuplicateChoice = 'new_sense' | 'link_only';

export interface DuplicateInfo {
  lexeme: Lexeme;
  senses: Sense[];
  in_wordbook: boolean;
}

const hasLatin = (s: string) => /[A-Za-z]/.test(s);

export class CatalogService {
  constructor(
    private db: VocabDb,
    private clock: Clock,
  ) {}

  private now() {
    return toUtcIso(this.clock.now());
  }

  // ---------- 字庫 ----------

  async listWordbooks(includeArchived = false): Promise<WordbookSummary[]> {
    const books = await this.db.wordbooks.orderBy('sort_order').toArray();
    const out: WordbookSummary[] = [];
    for (const b of books) {
      if (!includeArchived && b.archived_at) continue;
      out.push({ ...b, entry_count: await this.db.entries.where('wordbook_id').equals(b.id).count() });
    }
    return out;
  }

  async createWordbook(name: string): Promise<Wordbook> {
    const n = cleanText(name);
    if (!n) throw new DomainError('VALIDATION_ERROR', '請輸入字庫名稱', 'name');
    const max = (await this.db.wordbooks.orderBy('sort_order').last())?.sort_order ?? 0;
    const wb: Wordbook = {
      id: newId(),
      type: 'custom',
      level: 'custom',
      name: n,
      version: 1,
      readonly: false,
      sort_order: max + 1,
      created_at: this.now(),
      archived_at: null,
    };
    await this.db.wordbooks.add(wb);
    return wb;
  }

  private async editableBook(id: string): Promise<Wordbook> {
    const wb = await this.db.wordbooks.get(id);
    if (!wb) throw new DomainError('VALIDATION_ERROR', '找不到這個字庫', 'wordbook_id');
    if (wb.readonly) throw new DomainError('VALIDATION_ERROR', '內建字庫不能修改', 'wordbook_id');
    return wb;
  }

  async renameWordbook(id: string, name: string): Promise<void> {
    await this.editableBook(id);
    const n = cleanText(name);
    if (!n) throw new DomainError('VALIDATION_ERROR', '請輸入字庫名稱', 'name');
    await this.db.wordbooks.update(id, { name: n });
  }

  async setWordbookArchived(id: string, archived: boolean): Promise<void> {
    await this.editableBook(id);
    await this.db.wordbooks.update(id, { archived_at: archived ? this.now() : null });
  }

  /** FR-WORD-007：刪字庫只刪字庫與關聯，詞條核心、字義與歷史一律保留 */
  async deleteWordbook(id: string): Promise<void> {
    await this.editableBook(id);
    await this.db.transaction('rw', this.db.wordbooks, this.db.entries, async () => {
      await this.db.entries.where('wordbook_id').equals(id).delete();
      await this.db.wordbooks.delete(id);
    });
  }

  // ---------- 詞條查詢 ----------

  /** 目前有效字義：排除封存；被使用者覆寫的內建字義改顯示覆寫版本 */
  async activeSenses(lexemeId: string): Promise<(Sense & { examples: Example[] })[]> {
    const all = await this.db.senses.where('lexeme_id').equals(lexemeId).toArray();
    const overridden = new Set(
      all.filter((s) => s.overrides_sense_id && !s.archived_at).map((s) => s.overrides_sense_id),
    );
    const active = all.filter((s) => !s.archived_at && !overridden.has(s.id));
    active.sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.ord - b.ord);
    const out = [];
    for (const s of active)
      out.push({ ...s, examples: await this.db.examples.where('sense_id').equals(s.id).toArray() });
    return out;
  }

  async listEntries(
    wordbookId: string,
    opts: { q?: string; offset?: number; limit?: number } = {},
  ): Promise<{ total: number; items: WordView[] }> {
    const entries = await this.db.entries.where('wordbook_id').equals(wordbookId).sortBy('order_index');
    const q = opts.q ? normalizeKey(opts.q) : '';
    const views: WordView[] = [];
    for (const entry of entries) {
      const lexeme = await this.db.lexemes.get(entry.lexeme_id);
      if (!lexeme) continue;
      const senses = await this.activeSenses(lexeme.id);
      if (
        q &&
        !lexeme.normalized_key.includes(q) &&
        !senses.some((s) => s.meaning_zh.includes(opts.q!.trim()))
      )
        continue;
      views.push({ entry, lexeme, senses });
    }
    const offset = opts.offset ?? 0;
    return { total: views.length, items: views.slice(offset, offset + (opts.limit ?? 50)) };
  }

  async findByWord(word: string): Promise<Lexeme | undefined> {
    return this.db.lexemes.where('normalized_key').equals(normalizeKey(word)).first();
  }

  async duplicateInfo(word: string, wordbookId: string): Promise<DuplicateInfo | null> {
    const lexeme = await this.findByWord(word);
    if (!lexeme) return null;
    const in_wordbook = !!(await this.db.entries
      .where('[wordbook_id+lexeme_id]')
      .equals([wordbookId, lexeme.id])
      .first());
    return { lexeme, senses: await this.activeSenses(lexeme.id), in_wordbook };
  }

  // ---------- 新增／編輯 ----------

  validateNewWord(input: NewWordInput): void {
    const word = cleanDisplay(input.word);
    if (!word) throw new DomainError('VALIDATION_ERROR', '請輸入英文單字', 'word');
    if (!hasLatin(word)) throw new DomainError('VALIDATION_ERROR', '英文欄位需包含英文字母', 'word');
    if (word.length > 100) throw new DomainError('VALIDATION_ERROR', '英文太長（最多 100 字）', 'word');
    if (!cleanText(input.meaning_zh))
      throw new DomainError('VALIDATION_ERROR', '請輸入中文解釋', 'meaning_zh');
    if (!POS.includes(input.part_of_speech))
      throw new DomainError('VALIDATION_ERROR', '請選擇詞性', 'part_of_speech');
  }

  /**
   * FR-WORD-002／005、8.4：新增詞條。英文已存在時若沒指定 choice，拋 DUPLICATE_LEXEME，
   * 由介面顯示既有字義讓使用者選「新增字義」「只加入字庫」或取消。
   */
  async addWord(
    input: NewWordInput,
    choice?: DuplicateChoice,
  ): Promise<{ lexeme: Lexeme; sense: Sense | null }> {
    this.validateNewWord(input);
    await this.editableBook(input.wordbook_id);
    const now = this.now();
    const key = normalizeKey(input.word);

    return this.db.transaction(
      'rw',
      [this.db.lexemes, this.db.senses, this.db.examples, this.db.entries],
      async () => {
        let lexeme = await this.db.lexemes.where('normalized_key').equals(key).first();
        let sense: Sense | null = null;

        if (lexeme && !choice) {
          throw new DomainError('DUPLICATE_LEXEME', `「${lexeme.display_word}」已經存在`, 'word');
        }
        if (!lexeme) {
          lexeme = {
            id: newId(),
            display_word: cleanDisplay(input.word),
            normalized_key: key,
            language: 'en',
            phonetic: input.phonetic ? cleanText(input.phonetic) || null : null,
            source_type: 'user',
            created_at: now,
          };
          await this.db.lexemes.add(lexeme);
        }
        if (choice !== 'link_only') {
          const existingSenses = await this.db.senses.where('lexeme_id').equals(lexeme.id).toArray();
          const hasPrimary = existingSenses.some((s) => s.is_primary && !s.archived_at);
          sense = {
            id: newId(),
            lexeme_id: lexeme.id,
            meaning_zh: cleanText(input.meaning_zh),
            part_of_speech: input.part_of_speech,
            source_type: 'user',
            source_id: input.wordbook_id,
            is_primary: !hasPrimary,
            ord: existingSenses.length,
            overrides_sense_id: null,
            archived_at: null,
            created_at: now,
          };
          await this.db.senses.add(sense);
          if (input.example_en && cleanText(input.example_en)) {
            await this.db.examples.add({
              id: newId(),
              sense_id: sense.id,
              text_en: cleanText(input.example_en),
              text_zh: input.example_zh ? cleanText(input.example_zh) || null : null,
              source_type: 'user',
            });
          }
        }
        await this.link(input.wordbook_id, lexeme.id, sense?.id ?? null, parseTags(input.tags));
        return { lexeme, sense };
      },
    );
  }

  private async link(
    wordbookId: string,
    lexemeId: string,
    senseId: string | null,
    tags: string[],
  ): Promise<boolean> {
    const existing = await this.db.entries
      .where('[wordbook_id+lexeme_id]')
      .equals([wordbookId, lexemeId])
      .first();
    if (existing) {
      if (tags.length)
        await this.db.entries.update(existing.id, { tags: [...new Set([...existing.tags, ...tags])] });
      return false;
    }
    const last = await this.db.entries.where('wordbook_id').equals(wordbookId).sortBy('order_index');
    await this.db.entries.add({
      id: newId(),
      wordbook_id: wordbookId,
      lexeme_id: lexemeId,
      sense_id: senseId,
      order_index: (last.at(-1)?.order_index ?? -1) + 1,
      difficulty: null,
      tags,
    });
    return true;
  }

  /**
   * 編輯字義。自訂字義直接修改；內建字義不改原資料，而是建立（或更新）一筆使用者覆寫（FR-WORD-002）。
   */
  async updateSense(
    senseId: string,
    patch: { meaning_zh?: string; part_of_speech?: PartOfSpeech },
  ): Promise<Sense> {
    const s = await this.db.senses.get(senseId);
    if (!s) throw new DomainError('VALIDATION_ERROR', '找不到這個字義', 'sense_id');
    const meaning = patch.meaning_zh !== undefined ? cleanText(patch.meaning_zh) : s.meaning_zh;
    const pos = patch.part_of_speech ?? s.part_of_speech;
    if (!meaning) throw new DomainError('VALIDATION_ERROR', '請輸入中文解釋', 'meaning_zh');
    if (!POS.includes(pos)) throw new DomainError('VALIDATION_ERROR', '請選擇詞性', 'part_of_speech');

    if (s.source_type !== 'builtin') {
      await this.db.senses.update(senseId, { meaning_zh: meaning, part_of_speech: pos });
      return { ...s, meaning_zh: meaning, part_of_speech: pos };
    }
    const existing = await this.db.senses.where('overrides_sense_id').equals(senseId).first();
    if (existing) {
      await this.db.senses.update(existing.id, {
        meaning_zh: meaning,
        part_of_speech: pos,
        archived_at: null,
      });
      return { ...existing, meaning_zh: meaning, part_of_speech: pos, archived_at: null };
    }
    const override: Sense = {
      ...s,
      id: newId(),
      meaning_zh: meaning,
      part_of_speech: pos,
      source_type: 'user',
      overrides_sense_id: senseId,
      created_at: this.now(),
    };
    await this.db.senses.add(override);
    return override;
  }

  /** 還原內建字義：封存使用者覆寫 */
  async revertOverride(overrideSenseId: string): Promise<void> {
    const s = await this.db.senses.get(overrideSenseId);
    if (!s?.overrides_sense_id) throw new DomainError('VALIDATION_ERROR', '這不是覆寫字義', 'sense_id');
    await this.db.senses.update(overrideSenseId, { archived_at: this.now() });
  }

  async setSenseArchived(senseId: string, archived: boolean): Promise<void> {
    const s = await this.db.senses.get(senseId);
    if (!s) throw new DomainError('VALIDATION_ERROR', '找不到這個字義', 'sense_id');
    if (s.source_type === 'builtin')
      throw new DomainError('VALIDATION_ERROR', '內建字義不能封存，可改用編輯覆寫', 'sense_id');
    await this.db.senses.update(senseId, { archived_at: archived ? this.now() : null });
  }

  async setPhonetic(lexemeId: string, phonetic: string): Promise<void> {
    const lx = await this.db.lexemes.get(lexemeId);
    if (!lx) throw new DomainError('VALIDATION_ERROR', '找不到這個詞條', 'lexeme_id');
    if (lx.source_type === 'builtin')
      throw new DomainError('VALIDATION_ERROR', '內建詞條的音標不能修改', 'phonetic');
    await this.db.lexemes.update(lexemeId, { phonetic: cleanText(phonetic) || null });
  }

  async setEntryTags(entryId: string, tags: string): Promise<void> {
    const e = await this.db.entries.get(entryId);
    if (!e) throw new DomainError('VALIDATION_ERROR', '找不到這個項目', 'entry_id');
    await this.editableBook(e.wordbook_id);
    await this.db.entries.update(entryId, { tags: parseTags(tags) });
  }

  /** 從自訂字庫移除（只刪關聯） */
  async removeEntry(entryId: string): Promise<void> {
    const e = await this.db.entries.get(entryId);
    if (!e) return;
    await this.editableBook(e.wordbook_id);
    await this.db.entries.delete(entryId);
  }

  /**
   * 刪除使用者自建詞條。只有在「不是內建、沒有其他字庫關聯」時才真的刪除核心；
   * 否則只從指定字庫移除（FR-WORD-007）。M2 起另需檢查作答歷史。
   */
  async deleteWord(entryId: string): Promise<'deleted' | 'unlinked'> {
    const e = await this.db.entries.get(entryId);
    if (!e) return 'unlinked';
    await this.editableBook(e.wordbook_id);
    const lx = await this.db.lexemes.get(e.lexeme_id);
    const others = (await this.db.entries.where('lexeme_id').equals(e.lexeme_id).count()) - 1;
    const hasHistory = await this.hasHistory(e.lexeme_id);
    return this.db.transaction(
      'rw',
      [
        this.db.entries,
        this.db.lexemes,
        this.db.senses,
        this.db.examples,
        this.db.favorites,
        this.db.favorite_memberships,
      ],
      async () => {
        await this.db.entries.delete(entryId);
        if (!lx || lx.source_type === 'builtin' || others > 0 || hasHistory) return 'unlinked';
        // 詞條本身刪掉時，收藏與分類關聯一起移除
        await this.db.favorites.delete(lx.id);
        await this.db.favorite_memberships.where('lexeme_id').equals(lx.id).delete();
        const senseIds = (await this.db.senses.where('lexeme_id').equals(lx.id).toArray()).map((s) => s.id);
        await this.db.examples.where('sense_id').anyOf(senseIds).delete();
        await this.db.senses.bulkDelete(senseIds);
        await this.db.lexemes.delete(lx.id);
        return 'deleted';
      },
    );
  }

  /** 有作答紀錄的詞條不能刪除核心（8.4：軟刪除不得破壞 Attempt 可稽核性） */
  protected async hasHistory(lexemeId: string): Promise<boolean> {
    return (await this.db.attempts.where('lexeme_id').equals(lexemeId).count()) > 0;
  }
}

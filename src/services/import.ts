import readXlsxFile from 'read-excel-file/universal-single-thread';
import { IMPORT_LIMITS } from '../config/app';
import { cleanDisplay, cleanText, normalizeKey, parseTags } from '../algorithms/normalize';
import type {
  ImportCommitOptions,
  ImportJob,
  ImportRowResult,
  Lexeme,
  PartOfSpeech,
  RowIssue,
  Sense,
} from '../domain/catalog';
import { DomainError, LEVELS, type Level } from '../domain/enums';
import { parsePos } from '../domain/pos';
import { toUtcIso, type Clock } from '../lib/clock';
import { newId } from '../lib/id';
import type { VocabDb } from '../db/schema';

// ImportService（5.3、IMP-001～006）：上傳 → 欄位對應 → 驗證預覽 → 使用者確認 → 寫入 → 結果報告。
// 原始檔只在記憶體中解析，不寫入儲存（11.1）。

export const IMPORT_FIELDS = [
  'word',
  'meaning_zh',
  'part_of_speech',
  'phonetic',
  'example_en',
  'example_zh',
  'level',
  'tags',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export const REQUIRED_FIELDS: ImportField[] = ['word', 'meaning_zh', 'part_of_speech'];

export const FIELD_LABEL: Record<ImportField, string> = {
  word: '英文單字',
  meaning_zh: '中文解釋',
  part_of_speech: '詞性',
  phonetic: '音標',
  example_en: '英文例句',
  example_zh: '例句翻譯',
  level: '程度',
  tags: '標籤',
};

/** 欄位 → 欄位索引（-1 = 不匯入） */
export type ColumnMapping = Record<ImportField, number>;

export interface SheetInfo {
  name: string;
  headers: string[];
  rows: unknown[][]; // 不含標題列
}

export interface RowData {
  word: string;
  key: string;
  meaning_zh: string;
  part_of_speech: PartOfSpeech | null;
  phonetic: string | null;
  example_en: string | null;
  example_zh: string | null;
  level: Level | null;
  tags: string[];
}

export interface PreviewRow {
  row_no: number; // Excel 列號（標題列為 1）
  data: RowData;
  issues: RowIssue[];
  status: 'ok' | 'warning' | 'error';
  duplicate: 'none' | 'in_db' | 'in_file';
}

export interface Preview {
  filename: string;
  sheet: string;
  rows: PreviewRow[];
  counts: { total: number; ok: number; warning: number; error: number; duplicates: number };
}

// ---------- 讀檔 ----------

export async function readWorkbook(file: {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}): Promise<SheetInfo[]> {
  if (!/\.xlsx$/i.test(file.name))
    throw new DomainError(
      'VALIDATION_ERROR',
      '只支援 .xlsx 檔（舊版 .xls 請先在 Excel 另存為 .xlsx）',
      'file',
    );
  if (file.size > IMPORT_LIMITS.max_file_bytes)
    throw new DomainError(
      'VALIDATION_ERROR',
      `檔案太大（上限 ${IMPORT_LIMITS.max_file_bytes / 1024 / 1024} MB）`,
      'file',
    );
  let sheets;
  try {
    sheets = await readXlsxFile(await file.arrayBuffer());
  } catch {
    throw new DomainError('VALIDATION_ERROR', '無法讀取這個 Excel 檔，檔案可能損壞或不是 .xlsx 格式', 'file');
  }
  return sheets.map((s) => {
    const [head = [], ...rows] = s.data;
    return { name: s.sheet, headers: head.map((h) => (h == null ? '' : String(h).trim())), rows };
  });
}

// ---------- 欄位對應 ----------

const ALIASES: Record<ImportField, string[]> = {
  word: ['word', 'english', 'vocabulary', '英文', '單字', '英文單字', '字彙'],
  meaning_zh: ['meaning_zh', 'meaning', 'chinese', '中文', '中文解釋', '解釋', '意思', '字義'],
  part_of_speech: ['part_of_speech', 'pos', 'part of speech', '詞性'],
  phonetic: ['phonetic', 'ipa', 'kk', '音標'],
  example_en: ['example_en', 'example', 'sentence', '例句', '英文例句'],
  example_zh: ['example_zh', 'example translation', '例句翻譯', '中文例句', '例句中文'],
  level: ['level', '程度', '等級'],
  tags: ['tags', 'tag', '標籤', '分類'],
};

export function autoMap(headers: string[]): ColumnMapping {
  const norm = headers.map((h) => h.normalize('NFKC').trim().toLowerCase());
  const used = new Set<number>();
  const m = {} as ColumnMapping;
  for (const f of IMPORT_FIELDS) {
    const idx = norm.findIndex((h, i) => !used.has(i) && ALIASES[f].includes(h));
    m[f] = idx;
    if (idx >= 0) used.add(idx);
  }
  return m;
}

export function mappingProblems(m: ColumnMapping): string[] {
  const out: string[] = [];
  for (const f of REQUIRED_FIELDS) if (m[f] < 0) out.push(`必填欄位「${FIELD_LABEL[f]}」還沒有對應`);
  const seen = new Map<number, ImportField>();
  for (const f of IMPORT_FIELDS) {
    const i = m[f];
    if (i < 0) continue;
    const prev = seen.get(i);
    if (prev) out.push(`「${FIELD_LABEL[prev]}」和「${FIELD_LABEL[f]}」對應到同一欄`);
    seen.set(i, f);
  }
  return out;
}

// ---------- 驗證預覽 ----------

const FORMULA_ERR = /^#(N\/A|VALUE!|REF!|DIV\/0!|NAME\?|NUM!|NULL!|SPILL!|CALC!)$/i;

const LEVEL_MAP: Record<string, Level> = {
  elementary: 'elementary',
  國小: 'elementary',
  junior_high: 'junior_high',
  國中: 'junior_high',
  senior_high: 'senior_high',
  高中: 'senior_high',
  custom: 'custom',
  自訂: 'custom',
};

function cellText(v: unknown): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

export function validateRows(
  sheet: SheetInfo,
  mapping: ColumnMapping,
  existingKeys: Set<string>,
  filename: string,
): Preview {
  const problems = mappingProblems(mapping);
  if (problems.length) throw new DomainError('VALIDATION_ERROR', problems.join('；'), 'mapping');
  const nonEmpty = sheet.rows
    .map((r, i) => ({ r, row_no: i + 2 }))
    .filter(({ r }) => r.some((c) => cellText(c).trim() !== '')); // 空白列忽略（附錄 B）
  if (nonEmpty.length > IMPORT_LIMITS.max_rows)
    throw new DomainError('VALIDATION_ERROR', `資料列太多（上限 ${IMPORT_LIMITS.max_rows} 列）`, 'file');

  const seenInFile = new Map<string, Set<string>>(); // key → 「詞性|中文」
  const rows: PreviewRow[] = [];

  for (const { r, row_no } of nonEmpty) {
    const issues: RowIssue[] = [];
    const get = (f: ImportField): string => {
      const i = mapping[f];
      if (i < 0) return '';
      const raw = cellText(r[i]);
      if (FORMULA_ERR.test(raw.trim())) {
        issues.push({
          field: f,
          code: 'IMPORT_ROW_INVALID',
          severity: 'error',
          message: `公式錯誤 ${raw.trim()}`,
          suggestion: '在 Excel 修正公式或改成純文字',
        });
        return '';
      }
      if (raw.length > IMPORT_LIMITS.max_cell_chars) {
        issues.push({
          field: f,
          code: 'VALIDATION_ERROR',
          severity: 'error',
          message: `內容太長（超過 ${IMPORT_LIMITS.max_cell_chars} 字）`,
          suggestion: '縮短內容',
        });
        return '';
      }
      return raw;
    };

    const wordRaw = get('word');
    const word = cleanDisplay(wordRaw);
    const meaning = cleanText(get('meaning_zh'));
    const posRaw = cleanText(get('part_of_speech'));
    const pos = parsePos(posRaw);
    const levelRaw = cleanText(get('level'));
    const level = levelRaw ? (LEVEL_MAP[levelRaw.toLowerCase()] ?? null) : null;
    const example_en = cleanText(get('example_en')) || null;
    const example_zh = cleanText(get('example_zh')) || null;

    if (!word)
      issues.push({
        field: 'word',
        code: 'VALIDATION_ERROR',
        severity: 'error',
        message: '英文單字是空的',
        suggestion: '填入英文單字，或刪除這一列',
      });
    else if (!/[A-Za-z]/.test(word))
      issues.push({
        field: 'word',
        code: 'VALIDATION_ERROR',
        severity: 'error',
        message: '英文單字需包含英文字母',
        suggestion: '確認這一欄是英文',
      });
    if (!meaning)
      issues.push({
        field: 'meaning_zh',
        code: 'VALIDATION_ERROR',
        severity: 'error',
        message: '中文解釋是空的',
        suggestion: '填入中文解釋',
      });
    if (!posRaw)
      issues.push({
        field: 'part_of_speech',
        code: 'VALIDATION_ERROR',
        severity: 'error',
        message: '詞性是空的',
        suggestion: 'noun / verb / adj / adv / prep / conj / pron / other',
      });
    else if (!pos)
      issues.push({
        field: 'part_of_speech',
        code: 'VALIDATION_ERROR',
        severity: 'error',
        message: `無法辨識詞性「${posRaw}」`,
        suggestion: 'noun / verb / adj / adv / prep / conj / pron / other（或 名詞、動詞…）',
      });
    if (levelRaw && !level)
      issues.push({
        field: 'level',
        code: 'VALIDATION_ERROR',
        severity: 'error',
        message: `無法辨識程度「${levelRaw}」`,
        suggestion: `${LEVELS.join(' / ')} 或 國小／國中／高中／自訂`,
      });
    if (example_en && !example_zh)
      issues.push({
        field: 'example_zh',
        code: 'VALIDATION_ERROR',
        severity: 'warning',
        message: '有英文例句但沒有例句翻譯',
        suggestion: '建議補上翻譯（仍可匯入）',
      });

    const key = word ? normalizeKey(word) : '';
    let duplicate: PreviewRow['duplicate'] = 'none';
    if (key) {
      const sig = `${pos}|${meaning}`;
      const inFile = seenInFile.get(key);
      if (inFile?.has(sig)) {
        duplicate = 'in_file';
        issues.push({
          field: 'word',
          code: 'DUPLICATE_LEXEME',
          severity: 'warning',
          message: '檔案內有完全相同的一列，這列會略過',
        });
      } else if (existingKeys.has(key)) {
        duplicate = 'in_db';
        issues.push({
          field: 'word',
          code: 'DUPLICATE_LEXEME',
          severity: 'warning',
          message: '這個英文已經在系統中，會依「重複處理方式」處理',
        });
      }
      seenInFile.set(key, (inFile ?? new Set()).add(sig));
    }

    const status = issues.some((i) => i.severity === 'error') ? 'error' : issues.length ? 'warning' : 'ok';
    rows.push({
      row_no,
      data: {
        word,
        key,
        meaning_zh: meaning,
        part_of_speech: pos,
        phonetic: cleanText(get('phonetic')) || null,
        example_en,
        example_zh,
        level,
        tags: parseTags(get('tags')),
      },
      issues,
      status,
      duplicate,
    });
  }

  return {
    filename,
    sheet: sheet.name,
    rows,
    counts: {
      total: rows.length,
      ok: rows.filter((r) => r.status === 'ok').length,
      warning: rows.filter((r) => r.status === 'warning').length,
      error: rows.filter((r) => r.status === 'error').length,
      duplicates: rows.filter((r) => r.duplicate !== 'none').length,
    },
  };
}

// ---------- 錯誤報告 ----------

const csvCell = (s: string | number) => {
  const t = String(s);
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

/** 逐列錯誤清單 CSV（含 BOM，Excel 開啟中文不亂碼） */
export function issuesCsv(p: Preview): string {
  const lines = [['列號', '欄位', '嚴重度', '錯誤代碼', '說明', '建議修正'].join(',')];
  for (const r of p.rows)
    for (const i of r.issues)
      lines.push(
        [
          r.row_no,
          FIELD_LABEL[i.field as ImportField] ?? i.field,
          i.severity === 'error' ? '錯誤' : '警告',
          i.code,
          i.message,
          i.suggestion ?? '',
        ]
          .map(csvCell)
          .join(','),
      );
  return '﻿' + lines.join('\r\n');
}

// ---------- 寫入 ----------

export interface CommitResult {
  job: ImportJob;
  rows: ImportRowResult[];
}

/** 整批交易寫入（IMP-006）：任何例外都會全部回滾。 */
export async function commitImport(
  db: VocabDb,
  clock: Clock,
  preview: Preview,
  options: ImportCommitOptions,
): Promise<CommitResult> {
  const wb = await db.wordbooks.get(options.wordbook_id);
  if (!wb) throw new DomainError('VALIDATION_ERROR', '找不到要匯入的字庫', 'wordbook_id');
  if (wb.readonly) throw new DomainError('VALIDATION_ERROR', '不能匯入到內建字庫', 'wordbook_id');
  const errorRows = preview.rows.filter((r) => r.status === 'error');
  if (errorRows.length && !options.only_valid)
    throw new DomainError(
      'IMPORT_ROW_INVALID',
      `有 ${errorRows.length} 列錯誤；請修正，或選擇「只匯入有效列」`,
      'rows',
    );
  const valid = preview.rows.filter((r) => r.status !== 'error');
  if (!valid.length) throw new DomainError('VALIDATION_ERROR', '沒有可以匯入的有效資料列', 'rows');

  const now = toUtcIso(clock.now());
  const jobId = newId();
  const results: ImportRowResult[] = errorRows.map((r) => ({
    id: newId(),
    job_id: jobId,
    row_no: r.row_no,
    status: 'invalid',
    errors: r.issues,
  }));
  const totals = {
    rows: preview.rows.length,
    inserted_lexemes: 0,
    inserted_senses: 0,
    linked: 0,
    skipped: 0,
    invalid: errorRows.length,
  };

  await db.transaction(
    'rw',
    [db.lexemes, db.senses, db.examples, db.entries, db.import_jobs, db.import_rows],
    async () => {
      let order =
        ((await db.entries.where('wordbook_id').equals(wb.id).sortBy('order_index')).at(-1)?.order_index ??
          -1) + 1;

      const linkEntry = async (lexemeId: string, senseId: string | null, tags: string[]) => {
        const ex = await db.entries.where('[wordbook_id+lexeme_id]').equals([wb.id, lexemeId]).first();
        if (ex) {
          if (tags.length) await db.entries.update(ex.id, { tags: [...new Set([...ex.tags, ...tags])] });
          return false;
        }
        await db.entries.add({
          id: newId(),
          wordbook_id: wb.id,
          lexeme_id: lexemeId,
          sense_id: senseId,
          order_index: order++,
          difficulty: null,
          tags,
        });
        totals.linked++;
        return true;
      };
      const addSense = async (lx: Lexeme, d: RowData, primary: boolean): Promise<Sense> => {
        const ord = await db.senses.where('lexeme_id').equals(lx.id).count();
        const s: Sense = {
          id: newId(),
          lexeme_id: lx.id,
          meaning_zh: d.meaning_zh,
          part_of_speech: d.part_of_speech as PartOfSpeech,
          source_type: 'import',
          source_id: jobId,
          is_primary: primary,
          ord,
          overrides_sense_id: null,
          archived_at: null,
          created_at: now,
        };
        await db.senses.add(s);
        totals.inserted_senses++;
        if (d.example_en)
          await db.examples.add({
            id: newId(),
            sense_id: s.id,
            text_en: d.example_en,
            text_zh: d.example_zh,
            source_type: 'import',
          });
        return s;
      };

      for (const r of valid) {
        const d = r.data;
        const push = (status: ImportRowResult['status']) =>
          results.push({ id: newId(), job_id: jobId, row_no: r.row_no, status, errors: r.issues });
        if (r.duplicate === 'in_file') {
          totals.skipped++;
          push('skipped');
          continue;
        }
        let lx = await db.lexemes.where('normalized_key').equals(d.key).first();
        if (!lx) {
          lx = {
            id: newId(),
            display_word: d.word,
            normalized_key: d.key,
            language: 'en',
            phonetic: d.phonetic,
            source_type: 'import',
            created_at: now,
          };
          await db.lexemes.add(lx);
          totals.inserted_lexemes++;
          const s = await addSense(lx, d, true);
          await linkEntry(lx.id, s.id, d.tags);
          push('inserted');
          continue;
        }
        // 已存在（資料庫中，或本批稍早新增）
        const senses = await db.senses.where('lexeme_id').equals(lx.id).toArray();
        const same = senses.find(
          (s) => !s.archived_at && s.part_of_speech === d.part_of_speech && s.meaning_zh === d.meaning_zh,
        );
        if (options.duplicate_strategy === 'skip' && r.duplicate === 'in_db') {
          totals.skipped++;
          push('skipped');
          continue;
        }
        if (options.duplicate_strategy === 'fill' && r.duplicate === 'in_db') {
          // 只補空白欄位，絕不覆蓋既有內容（5.3）
          if (!lx.phonetic && d.phonetic) await db.lexemes.update(lx.id, { phonetic: d.phonetic });
          const target = same ?? senses.find((s) => !s.archived_at && s.part_of_speech === d.part_of_speech);
          if (target && d.example_en && (await db.examples.where('sense_id').equals(target.id).count()) === 0)
            await db.examples.add({
              id: newId(),
              sense_id: target.id,
              text_en: d.example_en,
              text_zh: d.example_zh,
              source_type: 'import',
            });
          await linkEntry(lx.id, target?.id ?? null, d.tags);
          push('filled');
          continue;
        }
        // new_sense（或本批內同字不同義）：相同字義只加入字庫，不同字義新增
        if (same) {
          await linkEntry(lx.id, same.id, d.tags);
          push('linked');
        } else {
          const s = await addSense(lx, d, !senses.some((x) => x.is_primary && !x.archived_at));
          await linkEntry(lx.id, s.id, d.tags);
          push('inserted');
        }
      }

      const job: ImportJob = {
        id: jobId,
        filename: preview.filename,
        status: 'committed',
        options,
        totals,
        created_at: now,
      };
      await db.import_jobs.add(job);
      await db.import_rows.bulkAdd(results);
    },
  );

  return { job: (await db.import_jobs.get(jobId))!, rows: results.sort((a, b) => a.row_no - b.row_no) };
}

export async function existingKeys(db: VocabDb): Promise<Set<string>> {
  return new Set((await db.lexemes.toArray()).map((l) => l.normalized_key));
}

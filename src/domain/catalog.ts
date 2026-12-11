import type { Level, SourceType, WordbookType } from './enums';

// 8.2 核心實體（M1 範圍）。時間一律 UTC ISO 字串。

export const POS = ['noun', 'verb', 'adj', 'adv', 'prep', 'conj', 'pron', 'other'] as const;
export type PartOfSpeech = (typeof POS)[number];

export const POS_LABEL: Record<PartOfSpeech, string> = {
  noun: '名詞',
  verb: '動詞',
  adj: '形容詞',
  adv: '副詞',
  prep: '介系詞',
  conj: '連接詞',
  pron: '代名詞',
  other: '其他',
};

export const LEVEL_LABEL: Record<Level, string> = {
  elementary: '國小',
  junior_high: '國中',
  senior_high: '高中',
  custom: '自訂',
};

export interface Wordbook {
  id: string;
  type: WordbookType;
  level: Level;
  name: string;
  version: number;
  readonly: boolean;
  sort_order: number;
  created_at: string;
  archived_at: string | null;
}

export interface Lexeme {
  id: string;
  display_word: string;
  normalized_key: string;
  language: 'en';
  phonetic: string | null; // 只放來源提供的音標，不猜測（5.5）
  source_type: SourceType;
  created_at: string;
}

export interface Sense {
  id: string;
  lexeme_id: string;
  meaning_zh: string;
  part_of_speech: PartOfSpeech;
  source_type: SourceType;
  source_id: string | null; // 來源字庫或匯入工作 id
  is_primary: boolean;
  ord: number; // 同一詞條內的顯示順序（新增時依序遞增）
  overrides_sense_id: string | null; // 使用者覆寫內建字義（FR-WORD-002）
  archived_at: string | null;
  created_at: string;
}

export interface Example {
  id: string;
  sense_id: string;
  text_en: string;
  text_zh: string | null;
  source_type: SourceType;
}

export interface WordbookEntry {
  id: string;
  wordbook_id: string;
  lexeme_id: string;
  sense_id: string | null;
  order_index: number;
  difficulty: number | null; // 1–5；無資料為 null
  tags: string[];
}

export interface ImportJob {
  id: string;
  filename: string;
  status: 'committed' | 'failed';
  options: ImportCommitOptions;
  totals: {
    rows: number;
    inserted_lexemes: number;
    inserted_senses: number;
    linked: number;
    skipped: number;
    invalid: number;
  };
  created_at: string;
}

export interface ImportRowResult {
  id: string;
  job_id: string;
  row_no: number;
  status: 'inserted' | 'linked' | 'skipped' | 'invalid' | 'filled';
  errors: RowIssue[];
}

export interface RowIssue {
  field: string;
  code: 'VALIDATION_ERROR' | 'IMPORT_ROW_INVALID' | 'DUPLICATE_LEXEME';
  severity: 'error' | 'warning';
  message: string;
  suggestion?: string;
}

export type DuplicateStrategy = 'skip' | 'new_sense' | 'fill';

export interface ImportCommitOptions {
  wordbook_id: string;
  duplicate_strategy: DuplicateStrategy;
  only_valid: boolean;
}

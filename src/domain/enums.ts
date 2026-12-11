// 規格書 V2.0 附錄 A.1 列舉值。所有程式一律引用這裡，不在各處寫字串常數。

// tiles：字母排列（M6 後新增，見 ADR-009）
export const MODES = ['en_to_zh', 'zh_to_en', 'mcq', 'spelling', 'listening', 'flashcard', 'tiles'] as const;
export type Mode = (typeof MODES)[number];

/** 主觀自評模式（6.3 / 6.4 / 6.8）；其餘為客觀判題模式 */
export const SUBJECTIVE_MODES: readonly Mode[] = ['en_to_zh', 'zh_to_en', 'flashcard'];
export const isSubjective = (m: Mode): boolean => SUBJECTIVE_MODES.includes(m);

export const STAGES = ['NEW', 'PRACTICING', 'REVIEWING', 'MASTERED'] as const;
export type Stage = (typeof STAGES)[number];

export const SESSION_STATUSES = ['SETUP', 'ACTIVE', 'FEEDBACK', 'PAUSED', 'COMPLETED', 'ABANDONED'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const SELF_RATINGS = ['remembered', 'fuzzy', 'unknown'] as const;
export type SelfRating = (typeof SELF_RATINGS)[number];

export const ERROR_TYPES = [
  'wrong_choice',
  'spelling',
  'unknown',
  'skipped',
  'technical_skip',
  'timeout',
] as const;
export type ErrorType = (typeof ERROR_TYPES)[number];

// audio：拼字題主動按「聽發音」（題目開頭的自動播放不算）
export const HINT_TYPES = [
  'length',
  'first_letter',
  'partial_reveal',
  'replay',
  'slow_audio',
  'audio',
] as const;
export type HintType = (typeof HINT_TYPES)[number];

export const WORDBOOK_TYPES = ['builtin', 'custom', 'imported'] as const;
export type WordbookType = (typeof WORDBOOK_TYPES)[number];

export const SOURCE_TYPES = ['builtin', 'user', 'import', 'ai'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export const LEVELS = ['elementary', 'junior_high', 'senior_high', 'custom'] as const;
export type Level = (typeof LEVELS)[number];

/** 附錄 A.2 錯誤代碼 */
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'DUPLICATE_LEXEME',
  'INSUFFICIENT_ITEMS',
  'SESSION_STATE_CONFLICT',
  'DUPLICATE_ATTEMPT',
  'AUDIO_UNAVAILABLE',
  'AI_UNAVAILABLE',
  'IMPORT_ROW_INVALID',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** 10.4：可機讀錯誤（code + field + message） */
export class DomainError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

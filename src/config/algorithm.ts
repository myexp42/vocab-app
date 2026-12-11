import type { HintType, Mode, Stage } from '../domain/enums';

// 第 7 章演算法參數（NFR-007：集中、可測試、有版本號）。調參必須升級 ALGORITHM_VERSION。
export const ALGORITHM_VERSION = 'v2.0-m3';

/**
 * 目前開放選用的模式（需求方決定拿掉英翻中、中翻英、單字卡，見 ADR-004）。
 * 其他模式的程式與資料保留：舊的未完成練習仍可繼續、歷史紀錄不受影響。
 */
export const ENABLED_MODES: readonly Mode[] = ['mcq', 'spelling', 'listening'];

/**
 * 學習頁可選的模式：開放模式＋字母排列（ADR-009）。
 * 字母排列有自己的熟悉度，但不計入整體掌握度與階段判定、不自動排入今日任務，
 * 所以掌握度、今日任務、智慧混合仍只看 ENABLED_MODES。
 */
export const PRACTICE_MODES: readonly Mode[] = [...ENABLED_MODES, 'tiles'];

/** 7.1 六維權重 */
export const MODE_WEIGHTS: Record<Mode, number> = {
  en_to_zh: 0.15,
  zh_to_en: 0.2,
  mcq: 0.1,
  spelling: 0.25,
  listening: 0.2,
  flashcard: 0.1,
  tiles: 0, // 字母排列不計入整體掌握度（ADR-009）；規格六維權重合計仍為 1
};

/** 7.2 evidence_factor */
export const EVIDENCE = {
  none: 1.0,
  hint: {
    first_letter: 0.75,
    length: 0.85,
    partial_reveal: 0.6,
    replay: 1.0,
    slow_audio: 0.85,
    audio: 0.85, // 拼字題聽發音：比照慢速音訊
  } satisfies Record<HintType, number>,
  retry: 0.7,
  slow_audio: 0.85,
  replay_over_2: 0.85,
  floor: 0.4,
};

/** 7.3 quality → 目標分數 */
export const QUALITY_TARGET: Record<number, number> = { 0: 0, 1: 15, 2: 30, 3: 55, 4: 75, 5: 100 };
export const ALPHA_BASE = 0.18;
export const ALPHA_EVIDENCE = 0.12;
export const FIRST_TRY_WRONG_PENALTY = 8;

/** 拼字「嚴重錯誤」：與正解的相似度低於此值時 quality = 1（其餘答錯為 2） */
export const SPELLING_SEVERE_SIMILARITY = 0.5;

/** 6.2 / D-12：可再答一次的模式（四選一、聽力答錯直接看答案） */
export const RETRY_MODES: readonly Mode[] = ['spelling', 'tiles'];
export const MAX_ATTEMPTS_PER_ITEM = 2;

// ---------------- M3（第 7.4–7.8 章，依 ADR-004／ADR-005 調整） ----------------

/** 7.4 整體掌握度：權重只在開放的模式間正規化（四選一 0.18、拼字 0.45、聽力 0.36） */
export function masteryWeight(mode: Mode): number {
  if (!ENABLED_MODES.includes(mode)) return 0;
  const sum = ENABLED_MODES.reduce((t, m) => t + MODE_WEIGHTS[m], 0);
  return MODE_WEIGHTS[mode] / sum;
}

export const MASTERY = {
  /** coverage 分母 = 開放的模式數（規格原為 4） */
  coverage_modes: ENABLED_MODES.length,
  weak_floor: 60,
  weak_factor: 0.2,
  /** 精熟的核心模式（規格原為拼字、中翻英、聽力） */
  core_modes: ['spelling', 'listening'] as readonly Mode[],
  /** 主動產出模式（進入複習階段需最近 30 天有紀錄） */
  production_modes: ['spelling', 'zh_to_en'] as readonly Mode[],
  new_min_attempts: 3,
  new_min_modes: 2,
  review_min_overall: 60,
  review_recent_days: 30,
  review_core_floor: 45, // 複習 → 練習
  mastered_min_overall: 85,
  mastered_core_enter: 75,
  mastered_core_keep: 65, // 精熟 → 複習
  mastered_due_reviews: 3,
  mastered_span_days: 14,
  demote_due_errors: 2,
};

/** 7.6 間隔重複 */
export const SCHEDULE = {
  ease_default: 2.5,
  ease_min: 1.3,
  ease_max: 2.8,
  max_interval_days: 180,
  relearn_days: 10 / 1440, // 10 分鐘
  ease_delta: { 0: -0.2, 1: -0.2, 2: -0.15, 3: -0.05, 4: 0, 5: 0.05 } as Record<number, number>,
  /** 新詞種子間隔（天） */
  seed_days: { 0: 10 / 1440, 1: 10 / 1440, 2: 10 / 1440, 3: 4 / 24, 4: 1, 5: 1 } as Record<number, number>,
};

/** 7.7 今日佇列優先分數 */
export const PRIORITY = {
  overdue: 40,
  overdue_full_days: 14,
  mastery: 25,
  errors: 20,
  errors_full: 5,
  errors_window_days: 30,
  weakest: 10,
  favorite: 5,
};

/** 7.8 本輪錯題強化 */
export const REQUEUE = {
  wrong_gap: [3, 7] as const, // 首次答錯／跳過
  retry_gap: [5, 9] as const, // 重試後答對（自評模糊同）
  min_gap: 3, // 後面不足 3 題時不在輪中重現，改由輪末錯題處理
  /** 同一詞條本輪「重現」上限：輪中重現 1 次 + 輪末錯題 1 次 = 2 次 */
  max_in_round: 1,
};

/** 6.9 智慧混合：各階段可出的題型（依需求方確認的對照；精熟另加最弱題型） */
export type SmartKind = { mode: Mode; dir: 'en_zh' | 'zh_en' | null };
export const SMART_MIX: Record<Stage, SmartKind[]> = {
  NEW: [{ mode: 'mcq', dir: 'en_zh' }],
  PRACTICING: [
    { mode: 'mcq', dir: 'zh_en' },
    { mode: 'listening', dir: null },
  ],
  REVIEWING: [
    { mode: 'spelling', dir: null },
    { mode: 'listening', dir: null },
  ],
  MASTERED: [
    { mode: 'spelling', dir: null },
    { mode: 'listening', dir: null },
  ],
};

/** 5.4 錯題本「已改善」（FR-ERR-002） */
export const ERROR_BOOK = {
  improved_clean_streak: 3,
  improved_quiet_days: 14,
};

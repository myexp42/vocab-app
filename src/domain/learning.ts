import type { HintEvent } from '../algorithms/scoring';
import type { DiffOp } from '../algorithms/spelling';
import type { PartOfSpeech } from './catalog';
import type { ErrorType, Mode, SelfRating, SessionStatus, Stage } from './enums';

// 8.2 / 8.3：Session、題目快照、作答紀錄、模式進度（M2）。

/** smart = 今日任務的智慧混合（M3）：每個字依學習階段挑題型 */
export type ModePlan = 'single' | 'mixed' | 'all_modes' | 'smart';
export type SessionOrder = 'original' | 'random' | 'easy_first';

export type McqDirection = 'en_zh' | 'zh_en';

export interface SessionConfig {
  wordbook_ids: string[];
  modes: Mode[];
  /** 四選一要出哪些方向（英選中、中選英）；缺省時兩個方向都出 */
  mcq_directions?: McqDirection[];
  plan: ModePlan;
  count: number; // 單字數（all_modes 時題數 = 單字數 × 模式數）
  order: SessionOrder;
  /** 智慧混合的來源：今日任務、錯題本、收藏（M4）；缺省 = 學習頁自選或舊資料 */
  source?: SessionSource;
}

export type SessionSource = 'today' | 'errors' | 'favorites';

export interface Session {
  id: string;
  status: SessionStatus;
  config: SessionConfig; // 不可變設定快照
  seed: number;
  cursor: number; // 目前題目位置
  total: number;
  local_day: string; // 建立時的使用者當地日期（FLOW-004）
  started_at: string;
  updated_at: string;
  ended_at: string | null;
  /** M3：主佇列結束後是否已建立輪末錯題（缺省 = 尚未建立） */
  review_built?: boolean;
}

/** main = 主佇列；requeue = 輪中錯題重現；review = 輪末錯題 */
export type ItemPhase = 'main' | 'requeue' | 'review';

export interface Choice {
  id: string; // lexeme_id
  text: string;
}

/** 題目不可變快照：題幹、選項、正解都在建立時固定，恢復後完全相同 */
export interface SessionItem {
  id: string;
  session_id: string;
  position: number;
  lexeme_id: string;
  sense_id: string;
  mode: Mode;
  direction: McqDirection | null; // 四選一的方向
  word: string;
  meaning_zh: string;
  part_of_speech: PartOfSpeech;
  phonetic: string | null;
  example_en: string | null;
  example_zh: string | null;
  choices: Choice[] | null; // 四選一、聽力
  requeue_of: string | null; // M3 錯題重現：原本那一題（主佇列）的 id
  phase?: ItemPhase; // 缺省 = main
}

export interface Attempt {
  id: string;
  idempotency_key: string;
  session_id: string;
  session_item_id: string;
  lexeme_id: string;
  mode: Mode;
  attempt_no: number;
  answer_raw: string; // 輸入文字、選項 id 或自評值；技術跳過為空字串
  answer_normalized: string | null;
  is_correct: boolean | null; // 主觀題為 null
  self_rating: SelfRating | null;
  quality: number | null; // technical_skip 為 null
  evidence_factor: number;
  hint_events: HintEvent[];
  audio_play_count: number;
  slow_audio: boolean;
  latency_ms: number; // 不含回饋閱讀時間
  reveal_ms: number | null; // 主觀題：顯示答案／翻面後到自評的時間（6.8）
  error_type: ErrorType | null;
  score_before: number | null;
  score_after: number | null;
  algorithm_version: string;
  answered_at: string;
  local_day: string;
  /** M3：這是「到期複習」的首次作答（主佇列、作答前該模式已到期）；缺省視為 false */
  due_review?: boolean;
}

export interface ModeProgress {
  id: string; // `${lexeme_id}|${mode}`
  lexeme_id: string;
  mode: Mode;
  score: number; // 0–100
  attempts: number; // 有效作答次數
  correct_streak: number; // 連續無提示正確（FR-ERR-002 用）
  last_attempt_at: string | null;
  // M3 間隔排程
  due_at: string | null;
  interval_days: number | null;
  ease: number;
}

export interface SubmitInput {
  idempotency_key: string;
  answer?: string; // 客觀題：輸入或選項 id
  self_rating?: SelfRating; // 主觀題
  skipped?: boolean;
  technical_skip?: boolean;
  hint_events?: HintEvent[];
  audio_play_count?: number;
  slow_audio?: boolean;
  latency_ms: number;
  reveal_ms?: number;
}

export interface SubmitResult {
  attempt: Attempt;
  correct: boolean | null;
  diff: DiffOp[] | null;
  can_retry: boolean;
  progress: { mode: Mode; before: number; after: number } | null;
  duplicate: boolean; // 重複送出時回傳原結果
}

/** 8.2 overall_progress：每個詞條的整體掌握度與階段（衍生快取，可由 mode_progress＋attempts 重算） */
export interface OverallProgress {
  id: string; // = lexeme_id
  lexeme_id: string;
  overall: number;
  auto_stage: Stage;
  manual_stage: Stage | null;
  manual_reason: string | null;
  manual_changed_at: string | null;
  due_at: string | null; // 開放模式中最早的到期時間
  updated_at: string;
  algorithm_version: string;
}

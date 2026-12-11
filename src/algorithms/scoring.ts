import {
  ALPHA_BASE,
  ALPHA_EVIDENCE,
  EVIDENCE,
  FIRST_TRY_WRONG_PENALTY,
  QUALITY_TARGET,
} from '../config/algorithm';
import type { HintType, SelfRating } from '../domain/enums';

// 7.2 / 7.3：作答 → quality、evidence_factor → 模式熟悉度。全部是純函式。

export interface HintEvent {
  type: HintType;
  at_ms: number;
}

export interface EvidenceInput {
  hints: HintEvent[];
  attempt_no: number; // 2 以上 = 重試
  slow_audio?: boolean;
  audio_play_count?: number;
}

/** 多項折減相乘，最低 0.40 */
export function evidenceFactor(i: EvidenceInput): number {
  let f = EVIDENCE.none;
  const seen = new Set<HintType>();
  for (const h of i.hints) {
    if (seen.has(h.type)) continue; // 同一種提示只折減一次
    seen.add(h.type);
    f *= EVIDENCE.hint[h.type];
  }
  if (i.attempt_no >= 2) f *= EVIDENCE.retry;
  if (i.slow_audio && !seen.has('slow_audio')) f *= EVIDENCE.slow_audio;
  if ((i.audio_play_count ?? 0) > 2) f *= EVIDENCE.replay_over_2;
  return Math.max(EVIDENCE.floor, Math.round(f * 10000) / 10000);
}

export type Outcome =
  | { kind: 'objective'; correct: boolean; severe?: boolean }
  | { kind: 'subjective'; rating: SelfRating }
  | { kind: 'skipped' }
  | { kind: 'technical_skip' };

/**
 * 7.2 表格：
 * 5 首次無提示正確／自評記得；4 首次正確但用了低強度提示或慢速／多次播放；
 * 3 重試後正確／自評模糊（顯示部分答案後答對也算 3）；2 答錯；1 自評不會／嚴重錯誤；0 跳過；
 * technical_skip 回傳 null（不更新熟悉度）。
 */
export function qualityOf(o: Outcome, e: EvidenceInput): number | null {
  if (o.kind === 'technical_skip') return null;
  if (o.kind === 'skipped') return 0;
  const assisted = e.hints.length > 0 || !!e.slow_audio || (e.audio_play_count ?? 0) > 2;
  if (o.kind === 'subjective') {
    if (o.rating === 'unknown') return 1;
    if (o.rating === 'fuzzy') return 3;
    return assisted ? 4 : 5;
  }
  if (!o.correct) return o.severe ? 1 : 2;
  if (e.attempt_no >= 2) return 3;
  if (e.hints.some((h) => h.type === 'partial_reveal')) return 3;
  return assisted ? 4 : 5;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** 7.3：平滑更新，首次無提示答錯額外扣分 */
export function updateModeScore(
  old: number,
  quality: number,
  ef: number,
  firstTryIncorrect: boolean,
): number {
  const target = QUALITY_TARGET[quality] ?? 0;
  const alpha = ALPHA_BASE + ALPHA_EVIDENCE * ef;
  let s = clamp(old + alpha * (target - old), 0, 100);
  if (firstTryIncorrect) s = Math.max(0, s - FIRST_TRY_WRONG_PENALTY);
  return Math.round(s * 100) / 100;
}

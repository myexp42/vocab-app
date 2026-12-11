import {
  ENABLED_MODES,
  MASTERY,
  MODE_WEIGHTS,
  SMART_MIX,
  masteryWeight,
  type SmartKind,
} from '../config/algorithm';
import type { Mode, Stage } from '../domain/enums';
import { clamp } from './scoring';

// 7.4 整體掌握度、7.5 學習階段、6.9 智慧混合選題型。全部是純函式。

export interface ModeStat {
  mode: Mode;
  score: number;
  attempts: number; // 有效作答次數（0 = 沒有紀錄）
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * 7.4（ADR-005 調整）：只計開放的模式。
 * weighted = 有紀錄模式的加權平均；coverage = 有紀錄模式數 ÷ 開放模式數；弱項懲罰同規格。
 */
export function overallMastery(stats: ModeStat[]): number {
  const active = stats.filter((s) => ENABLED_MODES.includes(s.mode) && s.attempts > 0);
  if (!active.length) return 0;
  const wSum = active.reduce((t, s) => t + masteryWeight(s.mode), 0);
  const weighted = active.reduce((t, s) => t + s.score * masteryWeight(s.mode), 0) / wSum;
  const coverage = Math.min(1, active.length / MASTERY.coverage_modes);
  const weakest = Math.min(...active.map((s) => s.score));
  const penalty = Math.max(0, MASTERY.weak_floor - weakest) * MASTERY.weak_factor;
  return round2(clamp(weighted * coverage - penalty, 0, 100));
}

export interface StageInput {
  stats: ModeStat[];
  overall: number;
  /** 開放模式的有效作答總數 */
  total_attempts: number;
  /** 最近 30 天有主動產出模式（拼字）的有效作答 */
  recent_production: boolean;
  /** 到期複習的首次作答結果，最新在前：true = 首次無提示答對 */
  due_reviews: boolean[];
  /** 第一次有效作答到最近一次的天數 */
  span_days: number;
  /** 上一次算出的自動階段（降級規則需要） */
  prev: Stage | null;
}

const scoreOf = (stats: ModeStat[], m: Mode) => stats.find((s) => s.mode === m && s.attempts > 0)?.score ?? 0;

/** 7.5（ADR-005 調整）：核心模式 = 拼字、聽力；覆蓋需三種開放模式都有紀錄 */
export function autoStage(i: StageInput): Stage {
  const active = i.stats.filter((s) => ENABLED_MODES.includes(s.mode) && s.attempts > 0);
  if (i.total_attempts < MASTERY.new_min_attempts || active.length < MASTERY.new_min_modes) return 'NEW';

  const cores = MASTERY.core_modes.map((m) => scoreOf(i.stats, m));
  const dueErrors = i.due_reviews.slice(0, MASTERY.demote_due_errors);
  const twoDueErrors = dueErrors.length === MASTERY.demote_due_errors && dueErrors.every((ok) => !ok);

  // 精熟：維持門檻較低（≥65），進入門檻較高（≥75）
  if (i.prev === 'MASTERED' && !twoDueErrors && cores.every((c) => c >= MASTERY.mastered_core_keep))
    return 'MASTERED';
  const lastDue = i.due_reviews.slice(0, MASTERY.mastered_due_reviews);
  if (
    i.overall >= MASTERY.mastered_min_overall &&
    cores.every((c) => c >= MASTERY.mastered_core_enter) &&
    lastDue.length === MASTERY.mastered_due_reviews &&
    lastDue.every(Boolean) &&
    i.span_days >= MASTERY.mastered_span_days
  )
    return 'MASTERED';

  // 複習：已在複習（或剛從精熟降級）時，任一核心模式 <45 才降回練習
  const coreFloorOk = cores.every((c) => c >= MASTERY.review_core_floor);
  if ((i.prev === 'REVIEWING' || i.prev === 'MASTERED') && coreFloorOk) return 'REVIEWING';
  if (
    i.overall >= MASTERY.review_min_overall &&
    active.length >= MASTERY.coverage_modes &&
    i.recent_production &&
    coreFloorOk
  )
    return 'REVIEWING';
  return 'PRACTICING';
}

export interface SmartModeState {
  mode: Mode;
  score: number;
  attempts: number;
  due: boolean; // 已到期
  practiced_today: boolean;
}

/**
 * 6.9 智慧混合：依階段的候選題型，挑「今天還沒練過 → 已到期 → 分數最低 → 證據性高」的那一種。
 * 精熟階段另把「所有開放模式中最弱的那一種」加入候選（四選一出中選英）。
 */
export function pickSmartKind(stage: Stage, states: SmartModeState[]): SmartKind {
  const st = (m: Mode): SmartModeState =>
    states.find((s) => s.mode === m) ?? {
      mode: m,
      score: 0,
      attempts: 0,
      due: false,
      practiced_today: false,
    };
  const cands: SmartKind[] = [...SMART_MIX[stage]];
  if (stage === 'MASTERED') {
    const weakest = [...ENABLED_MODES].sort(
      (a, b) => st(a).score - st(b).score || MODE_WEIGHTS[b] - MODE_WEIGHTS[a],
    )[0];
    if (weakest && !cands.some((c) => c.mode === weakest))
      cands.push({ mode: weakest, dir: weakest === 'mcq' ? 'zh_en' : null });
  }
  if (cands.length === 1) return cands[0]!;
  const ranked = cands
    .map((c, i) => ({ c, i, s: st(c.mode) }))
    .sort(
      (a, b) =>
        Number(a.s.practiced_today) - Number(b.s.practiced_today) ||
        Number(b.s.due) - Number(a.s.due) ||
        a.s.score - b.s.score ||
        MODE_WEIGHTS[b.c.mode] - MODE_WEIGHTS[a.c.mode] ||
        a.i - b.i,
    );
  return ranked[0]!.c;
}

import { PRIORITY, REQUEUE, SCHEDULE } from '../config/algorithm';
import { randInt, type Rng } from '../lib/random';
import { clamp } from './scoring';

// 7.6 間隔排程、7.7 今日佇列、7.8 錯題重現。全部是純函式。

const DAY_MS = 86_400_000;
const round4 = (n: number) => Math.round(n * 10000) / 10000;

export interface ScheduleState {
  interval_days: number | null; // null = 這個模式還沒排程過（新詞）
  ease: number;
}

export interface ScheduleResult {
  interval_days: number;
  ease: number;
  due_at_ms: number;
}

/** 7.6：quality → 下一次間隔與 ease；新詞用種子間隔 */
export function nextSchedule(prev: ScheduleState, quality: number, answeredAtMs: number): ScheduleResult {
  const q = clamp(Math.round(quality), 0, 5);
  const oldEase = Number.isFinite(prev.ease) ? prev.ease : SCHEDULE.ease_default;
  const ease = round4(clamp(oldEase + (SCHEDULE.ease_delta[q] ?? 0), SCHEDULE.ease_min, SCHEDULE.ease_max));
  let days: number;
  if (prev.interval_days === null) days = SCHEDULE.seed_days[q] ?? SCHEDULE.relearn_days;
  else {
    const old = prev.interval_days;
    if (q <= 1) days = SCHEDULE.relearn_days;
    else if (q === 2) days = 1;
    else if (q === 3) days = Math.max(1, old * 1.2);
    else if (q === 4) days = Math.max(3, old * oldEase);
    else days = Math.max(4, old * oldEase * 1.3);
  }
  const capped = Math.min(days, SCHEDULE.max_interval_days);
  return { interval_days: round4(capped), ease, due_at_ms: answeredAtMs + Math.round(capped * DAY_MS) };
}

/** 兩個 YYYY-MM-DD 相差幾天（b − a） */
export function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

export interface PriorityInput {
  overdue_days: number;
  overall: number;
  recent_errors_30d: number;
  weakest_score: number;
  favorite: boolean;
}

/** 7.7 優先分數 */
export function reviewPriority(i: PriorityInput): number {
  const p =
    PRIORITY.overdue * Math.min(Math.max(0, i.overdue_days) / PRIORITY.overdue_full_days, 1) +
    PRIORITY.mastery * (1 - clamp(i.overall, 0, 100) / 100) +
    PRIORITY.errors * Math.min(i.recent_errors_30d / PRIORITY.errors_full, 1) +
    PRIORITY.weakest * (1 - clamp(i.weakest_score, 0, 100) / 100) +
    PRIORITY.favorite * (i.favorite ? 1 : 0);
  return round4(p);
}

export interface ReviewCandidate {
  lexeme_id: string;
  priority: number;
  due_at: string;
  last_seen_at: string | null;
}

/** 7.7：priority 降冪；同分以 due_at、last_seen_at、lexeme_id 排序 */
export function sortReviews<T extends ReviewCandidate>(list: T[]): T[] {
  return [...list].sort(
    (a, b) =>
      b.priority - a.priority ||
      a.due_at.localeCompare(b.due_at) ||
      (a.last_seen_at ?? '').localeCompare(b.last_seen_at ?? '') ||
      a.lexeme_id.localeCompare(b.lexeme_id),
  );
}

export type Arrangement = 'review_first' | 'new_first' | 'mixed';

/** 今日任務的題序：先複習、先新字，或依比例交錯（例如 2 複習 : 1 新字） */
export function arrange<T>(reviews: T[], news: T[], how: Arrangement, mixReview = 2, mixNew = 1): T[] {
  if (how === 'review_first') return [...reviews, ...news];
  if (how === 'new_first') return [...news, ...reviews];
  const r = Math.max(1, Math.floor(mixReview));
  const n = Math.max(1, Math.floor(mixNew));
  const out: T[] = [];
  let i = 0;
  let j = 0;
  while (i < reviews.length || j < news.length) {
    for (let k = 0; k < r && i < reviews.length; k++) out.push(reviews[i++]!);
    for (let k = 0; k < n && j < news.length; k++) out.push(news[j++]!);
  }
  return out;
}

export type RequeueKind = 'wrong' | 'retry';

/** 7.8：重現間隔（中間隔幾題） */
export function requeueGap(kind: RequeueKind, rng: Rng): number {
  const [lo, hi] = kind === 'wrong' ? REQUEUE.wrong_gap : REQUEUE.retry_gap;
  return randInt(rng, lo, hi);
}

/**
 * 7.8：決定重現題插入的位置。
 * order = 本輪目前所有題目的詞條（依位置），cursor = 剛答完那題的位置。
 * 預定位置 = cursor + 1 + gap；超過結尾就放到最後；前後不能是同一個詞條。
 * 規格要求至少隔 3 題：後面剩不到 3 題時回傳 null，交給輪末錯題處理。
 */
export function requeuePosition(
  order: string[],
  cursor: number,
  gap: number,
  lexemeId: string,
): number | null {
  const end = order.length; // 插在 end = 放到最後
  let p = Math.min(cursor + 1 + gap, end);
  for (; p <= end; p++) {
    if (p - 1 - cursor < REQUEUE.min_gap) continue;
    const before = order[p - 1];
    const after = order[p];
    if (before !== lexemeId && after !== lexemeId) return p;
  }
  return null;
}

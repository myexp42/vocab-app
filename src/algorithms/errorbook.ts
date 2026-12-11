import { ENABLED_MODES, ERROR_BOOK } from '../config/algorithm';
import type { Mode } from '../domain/enums';
import type { Attempt } from '../domain/learning';

// 5.4 錯題本（FR-ERR-001／002）：由作答紀錄推導，不另存一份狀態，歷史永遠保留在 attempts。

const DAY_MS = 86_400_000;

/** FR-ERR-001：任一題目的首次作答答錯（客觀題）或自評「不會」（主觀題）；技術跳過不算 */
export function isErrorAttempt(a: Attempt): boolean {
  if (a.attempt_no !== 1 || a.error_type === 'technical_skip') return false;
  return a.is_correct === false || a.self_rating === 'unknown';
}

/** 無提示正確：首次作答答對（或自評記得）且沒有用提示 */
function isCleanCorrect(a: Attempt): boolean {
  return (
    a.attempt_no === 1 &&
    a.hint_events.length === 0 &&
    (a.is_correct === true || a.self_rating === 'remembered')
  );
}

export interface ErrorSummary {
  lexeme_id: string;
  error_count: number;
  first_error_at: string;
  last_error_at: string;
  /** 答錯過的題型 */
  modes: Mode[];
  /** 每種題型答錯次數 */
  by_mode: Partial<Record<Mode, number>>;
  improved: boolean;
}

/**
 * 一個詞條的錯題摘要；沒有錯誤時回傳 null。
 * FR-ERR-002「已改善」：答錯過的每一種（目前開放的）題型，最近 3 次首次作答都無提示答對，
 * 而且最近 14 天沒有答錯。答錯的題型都已不開放時，改看所有題型最近 3 次。
 * 只看每一輪主佇列的題目：同一輪內的錯題重現、輪末複習是短期記憶，不計入。
 */
export function errorSummary(
  lexemeId: string,
  attempts: Attempt[],
  nowMs: number,
  /** 同一輪的錯題重現／輪末複習題（不重複計錯，也不算「之後答對」） */
  repeatItemIds: Set<string> = new Set(),
): ErrorSummary | null {
  const valid = attempts
    .filter(
      (a) =>
        a.attempt_no === 1 &&
        a.error_type !== 'technical_skip' &&
        a.quality !== null &&
        !repeatItemIds.has(a.session_item_id),
    )
    .sort((a, b) => a.answered_at.localeCompare(b.answered_at));
  const errors = valid.filter(isErrorAttempt);
  if (!errors.length) return null;
  const by_mode: Partial<Record<Mode, number>> = {};
  for (const e of errors) by_mode[e.mode] = (by_mode[e.mode] ?? 0) + 1;
  const modes = Object.keys(by_mode) as Mode[];
  const last = errors.at(-1)!.answered_at;

  const recentOk = Date.parse(last) < nowMs - ERROR_BOOK.improved_quiet_days * DAY_MS;
  const n = ERROR_BOOK.improved_clean_streak;
  const lastN = (list: Attempt[]) => list.slice(-n);
  const enoughClean = (list: Attempt[]) => list.length >= n && lastN(list).every(isCleanCorrect);
  const related = modes.filter((m) => ENABLED_MODES.includes(m));
  const cleanOk = related.length
    ? related.every((m) => enoughClean(valid.filter((a) => a.mode === m)))
    : enoughClean(valid);

  return {
    lexeme_id: lexemeId,
    error_count: errors.length,
    first_error_at: errors[0]!.answered_at,
    last_error_at: last,
    modes,
    by_mode,
    improved: recentOk && cleanOk,
  };
}

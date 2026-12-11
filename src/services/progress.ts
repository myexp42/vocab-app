import { autoStage, overallMastery, type ModeStat } from '../algorithms/mastery';
import { dayDiff, reviewPriority, sortReviews } from '../algorithms/schedule';
import { ALGORITHM_VERSION, ENABLED_MODES, MASTERY, PRACTICE_MODES, PRIORITY } from '../config/algorithm';
import type { Settings } from '../config/app';
import { getMeta, setMeta, type VocabDb } from '../db/schema';
import { DomainError, STAGES, type Mode, type Stage } from '../domain/enums';
import type { Attempt, ModeProgress, OverallProgress } from '../domain/learning';
import { localDay, toUtcIso, type Clock } from '../lib/clock';
import { createRng, shuffled } from '../lib/random';

// M3：整體掌握度／階段（7.4、7.5）、今日任務（7.7、FR-HOME-001～005）。

const DAY_MS = 86_400_000;
const PROGRESS_VERSION_KEY = 'progress_algorithm_version';

export const STAGE_LABEL: Record<Stage, string> = {
  NEW: '初學',
  PRACTICING: '練習',
  REVIEWING: '複習',
  MASTERED: '精熟',
};

export interface WordProgress {
  overall: OverallProgress | null;
  modes: ModeProgress[]; // 開放的模式（沒有紀錄的不列）
  effective_stage: Stage;
}

export interface TodayPlan {
  book_ids: string[];
  /** 今天要複習的詞條（已依優先分數排序、已套每日上限） */
  reviews: string[];
  /** 已到期的詞條總數 */
  due_total: number;
  /** 今天要學的新字 */
  news: string[];
  /** 字庫裡還沒學過的字 */
  new_available: number;
  done_today: number;
  introduced_today: number;
  reviewed_today: number;
  planned: number;
  /** 今日完成率（0–1）；分母為 0 時為 null（顯示「尚未設定」） */
  completion: number | null;
  streak: number;
  studied_today: boolean;
  /** 任務不足或被限制的原因（顯示給使用者） */
  notes: string[];
}

const enabled = (m: Mode) => ENABLED_MODES.includes(m);
const valid = (a: Attempt) => a.quality !== null && enabled(a.mode);
/** 有練習就算（含字母排列）：今日已學、連續天數、常錯排序用（ADR-009） */
const practiced = (a: Attempt) => a.quality !== null && PRACTICE_MODES.includes(a.mode);

export class ProgressService {
  constructor(
    private db: VocabDb,
    private clock: Clock,
    private timeZone: string,
  ) {}

  private today() {
    return localDay(this.clock.now(), this.timeZone);
  }

  // ---------- 整體掌握度與階段 ----------

  /**
   * 依 mode_progress 與作答紀錄重算一個詞條（必須在含 mode_progress、attempts、overall_progress 的交易內或交易外呼叫）。
   * 沒有任何開放模式的紀錄時刪除快取並回傳 null。
   */
  async recomputeLexeme(lexemeId: string): Promise<OverallProgress | null> {
    const mps = (await this.db.mode_progress.where('lexeme_id').equals(lexemeId).toArray()).filter(
      (m) => enabled(m.mode) && m.attempts > 0,
    );
    const prev = await this.db.overall_progress.get(lexemeId);
    if (!mps.length) {
      // 手動階段仍保留
      if (prev && !prev.manual_stage) await this.db.overall_progress.delete(lexemeId);
      return prev?.manual_stage ? prev : null;
    }
    const attempts = (await this.db.attempts.where('lexeme_id').equals(lexemeId).toArray()).filter(valid);
    const stats: ModeStat[] = mps.map((m) => ({ mode: m.mode, score: m.score, attempts: m.attempts }));
    const overall = overallMastery(stats);
    const now = this.clock.now();
    const times = attempts.map((a) => Date.parse(a.answered_at)).sort((a, b) => a - b);
    const recentFrom = now - MASTERY.review_recent_days * DAY_MS;
    const stage = autoStage({
      stats,
      overall,
      total_attempts: mps.reduce((t, m) => t + m.attempts, 0),
      recent_production: attempts.some(
        (a) => MASTERY.production_modes.includes(a.mode) && Date.parse(a.answered_at) >= recentFrom,
      ),
      due_reviews: attempts
        .filter((a) => a.due_review)
        .sort((a, b) => b.answered_at.localeCompare(a.answered_at))
        .map((a) => a.is_correct === true && a.quality === 5),
      span_days: times.length ? (times.at(-1)! - times[0]!) / DAY_MS : 0,
      prev: prev?.auto_stage ?? null,
    });
    const dues = mps
      .map((m) => m.due_at)
      .filter((d): d is string => !!d)
      .sort();
    const op: OverallProgress = {
      id: lexemeId,
      lexeme_id: lexemeId,
      overall,
      auto_stage: stage,
      manual_stage: prev?.manual_stage ?? null,
      manual_reason: prev?.manual_reason ?? null,
      manual_changed_at: prev?.manual_changed_at ?? null,
      due_at: dues[0] ?? null,
      updated_at: toUtcIso(now),
      algorithm_version: ALGORITHM_VERSION,
    };
    await this.db.overall_progress.put(op);
    return op;
  }

  /**
   * 演算法版本變更、舊版資料（M2 沒有排程）或還原舊備份後：補排程並全部重算（7.3「提供重算」）。
   * 已是最新版本時只讀一次 meta。
   */
  async ensureFresh(): Promise<boolean> {
    if ((await getMeta<string>(this.db, PROGRESS_VERSION_KEY)) === ALGORITHM_VERSION) return false;
    await this.db.transaction(
      'rw',
      [this.db.mode_progress, this.db.attempts, this.db.overall_progress, this.db.meta],
      async () => {
        // M2 的熟悉度沒有排程：以最後作答時間 + 1 天當作到期日
        await this.db.mode_progress
          .filter((m) => m.due_at === null && m.attempts > 0 && !!m.last_attempt_at)
          .modify((m) => {
            m.due_at = toUtcIso(Date.parse(m.last_attempt_at!) + DAY_MS);
            m.interval_days = 1;
            m.ease = m.ease || 2.5;
          });
        const ids = new Set<string>();
        await this.db.mode_progress.each((m) => ids.add(m.lexeme_id));
        await this.db.overall_progress.each((o) => ids.add(o.lexeme_id));
        for (const id of ids) await this.recomputeLexeme(id);
        await setMeta(this.db, PROGRESS_VERSION_KEY, ALGORITHM_VERSION);
      },
    );
    return true;
  }

  async wordProgress(lexemeId: string): Promise<WordProgress> {
    await this.ensureFresh();
    const overall = (await this.db.overall_progress.get(lexemeId)) ?? null;
    const modes = (await this.db.mode_progress.where('lexeme_id').equals(lexemeId).toArray())
      .filter((m) => PRACTICE_MODES.includes(m.mode) && m.attempts > 0)
      .sort((a, b) => PRACTICE_MODES.indexOf(a.mode) - PRACTICE_MODES.indexOf(b.mode));
    return { overall, modes, effective_stage: overall?.manual_stage ?? overall?.auto_stage ?? 'NEW' };
  }

  /** AC-009：手動切換階段（必填原因）；stage = null 表示取消手動、回到自動 */
  async setManualStage(lexemeId: string, stage: Stage | null, reason: string): Promise<OverallProgress> {
    if (stage !== null && !STAGES.includes(stage))
      throw new DomainError('VALIDATION_ERROR', '階段不正確', 'manual_stage');
    const why = reason.trim();
    if (stage !== null && !why) throw new DomainError('VALIDATION_ERROR', '請寫下切換的原因', 'reason');
    if (why.length > 200) throw new DomainError('VALIDATION_ERROR', '原因請在 200 字以內', 'reason');
    if (!(await this.db.lexemes.get(lexemeId)))
      throw new DomainError('VALIDATION_ERROR', '找不到這個單字', 'lexeme_id');
    await this.ensureFresh();
    return this.db.transaction(
      'rw',
      [this.db.mode_progress, this.db.attempts, this.db.overall_progress],
      async () => {
        const now = toUtcIso(this.clock.now());
        const prev = await this.db.overall_progress.get(lexemeId);
        const base: OverallProgress = prev ?? {
          id: lexemeId,
          lexeme_id: lexemeId,
          overall: 0,
          auto_stage: 'NEW',
          manual_stage: null,
          manual_reason: null,
          manual_changed_at: null,
          due_at: null,
          updated_at: now,
          algorithm_version: ALGORITHM_VERSION,
        };
        const op: OverallProgress = {
          ...base,
          manual_stage: stage,
          manual_reason: stage ? why : null,
          manual_changed_at: now,
          updated_at: now,
        };
        await this.db.overall_progress.put(op);
        if (stage === null) return (await this.recomputeLexeme(lexemeId)) ?? op;
        return op;
      },
    );
  }

  // ---------- 今日任務 ----------

  /** 字庫中的詞條（依字庫順序，不重複）與字庫難度 */
  private async bookLexemes(bookIds: string[]): Promise<{ id: string; difficulty: number | null }[]> {
    const out: { id: string; difficulty: number | null }[] = [];
    const seen = new Set<string>();
    for (const wb of bookIds) {
      const entries = await this.db.entries.where('wordbook_id').equals(wb).sortBy('order_index');
      for (const e of entries) {
        if (seen.has(e.lexeme_id)) continue;
        seen.add(e.lexeme_id);
        out.push({ id: e.lexeme_id, difficulty: e.difficulty });
      }
    }
    return out;
  }

  /** FR-HOME-005：以使用者時區的自然日計算連續學習天數（今天還沒學時，算到昨天為止） */
  async streak(): Promise<{ days: number; studied_today: boolean }> {
    const today = this.today();
    const hasValid = async (day: string) =>
      (await this.db.attempts
        .where('local_day')
        .equals(day)
        .filter((a) => a.quality !== null)
        .count()) > 0;
    const studied_today = await hasValid(today);
    let days = 0;
    let t = Date.parse(`${today}T12:00:00Z`) - (studied_today ? 0 : DAY_MS);
    for (;;) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (!(await hasValid(d))) break;
      days++;
      t -= DAY_MS;
    }
    return { days, studied_today };
  }

  async todayPlan(settings: Settings): Promise<TodayPlan> {
    await this.ensureFresh();
    const today = this.today();
    const now = this.clock.now();
    const books = (await Promise.all(settings.active_wordbook_ids.map((id) => this.db.wordbooks.get(id))))
      .filter((b) => b && !b.archived_at)
      .map((b) => b!.id);
    const lexemes = await this.bookLexemes(books);
    const inBooks = new Set(lexemes.map((l) => l.id));

    // 各詞條的開放模式進度
    const progress = new Map<string, ModeProgress[]>();
    await this.db.mode_progress.each((m) => {
      if (!enabled(m.mode) || m.attempts <= 0 || !inBooks.has(m.lexeme_id)) return;
      progress.set(m.lexeme_id, [...(progress.get(m.lexeme_id) ?? []), m]);
    });

    // 今天的作答
    const todays = (await this.db.attempts.where('local_day').equals(today).toArray()).filter(practiced);
    const doneToday = new Set(todays.map((a) => a.lexeme_id));
    const introduced = new Set<string>();
    for (const id of doneToday) {
      const earlier = await this.db.attempts
        .where('lexeme_id')
        .equals(id)
        .filter((a) => practiced(a) && a.local_day < today)
        .count();
      if (!earlier) introduced.add(id);
    }
    const reviewedToday = doneToday.size - introduced.size;

    // 到期複習（7.7）
    const since = toUtcIso(now - PRIORITY.errors_window_days * DAY_MS);
    const errors = new Map<string, number>();
    for (const a of await this.db.attempts.where('answered_at').aboveOrEqual(since).toArray())
      if (practiced(a) && (a.quality ?? 5) <= 2) errors.set(a.lexeme_id, (errors.get(a.lexeme_id) ?? 0) + 1);
    const favs = new Set((await this.db.favorites.toArray()).map((f) => f.lexeme_id));
    const due: { lexeme_id: string; priority: number; due_at: string; last_seen_at: string | null }[] = [];
    for (const [id, mps] of progress) {
      const dues = mps
        .map((m) => m.due_at)
        .filter((d): d is string => !!d)
        .sort();
      const first = dues[0];
      if (!first || Date.parse(first) > now) continue; // 已到期才算（答錯 10 分鐘後才會再出現）
      const op = await this.db.overall_progress.get(id);
      const scores = mps.map((m) => m.score);
      due.push({
        lexeme_id: id,
        due_at: first,
        last_seen_at:
          mps
            .map((m) => m.last_attempt_at ?? '')
            .sort()
            .at(-1) || null,
        priority: reviewPriority({
          overdue_days: dayDiff(localDay(Date.parse(first), this.timeZone), today),
          overall: op?.overall ?? 0,
          recent_errors_30d: errors.get(id) ?? 0,
          weakest_score: Math.min(...scores),
          favorite: favs.has(id),
        }),
      });
    }
    const capLeft = Math.max(0, settings.daily_review_cap - reviewedToday);
    const reviews = sortReviews(due)
      .slice(0, capLeft)
      .map((d) => d.lexeme_id);

    // 新字
    let fresh = lexemes.filter((l) => !progress.has(l.id));
    if (settings.order === 'random') fresh = shuffled(fresh, createRng(hashDay(today)));
    else if (settings.order === 'easy_first')
      fresh = fresh
        .map((l, i) => ({ l, i }))
        .sort((a, b) => (a.l.difficulty ?? 3) - (b.l.difficulty ?? 3) || a.i - b.i)
        .map((x) => x.l);
    const newLeft = Math.max(0, settings.daily_new - introduced.size);
    const news = fresh.slice(0, newLeft).map((l) => l.id);

    const doneInBooks = [...doneToday].filter((id) => inBooks.has(id)).length;
    const { days, studied_today } = await this.streak();

    const notes: string[] = [];
    if (!books.length) notes.push('還沒選要學的字庫：到「設定」勾選字庫。');
    else {
      if (due.length > reviews.length && capLeft < due.length)
        notes.push(
          `還有 ${due.length - reviews.length} 個到期的字超過每天最多複習的數量，會留到之後再複習（到期日不變）。`,
        );
      if (settings.daily_new === 0) notes.push('每天新單字設為 0，今天不安排新字。');
      else if (newLeft === 0) notes.push(`今天的 ${settings.daily_new} 個新字已經學過了。`);
      else if (fresh.length === 0)
        notes.push('選擇的字庫裡已經沒有沒學過的字，可以到「設定」多選字庫或匯入新字。');
      if (!due.length && progress.size > 0) notes.push('目前沒有到期要複習的字。');
    }

    return {
      book_ids: books,
      reviews,
      due_total: due.length,
      news,
      new_available: fresh.length,
      done_today: doneInBooks,
      introduced_today: introduced.size,
      reviewed_today: reviewedToday,
      planned: doneInBooks + reviews.length + news.length,
      // 今天做過又再次到期的字（例如答錯 10 分鐘後）算新的一個任務
      completion:
        doneInBooks + reviews.length + news.length
          ? doneInBooks / (doneInBooks + reviews.length + news.length)
          : null,
      streak: days,
      studied_today,
      notes,
    };
  }
}

/** 把 YYYY-MM-DD 變成固定的 seed：同一天的新字隨機順序固定（7.7） */
export function hashDay(day: string): number {
  let h = 2166136261;
  for (const ch of day) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

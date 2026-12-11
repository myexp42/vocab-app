import { ENABLED_MODES, PRACTICE_MODES } from '../config/algorithm';
import { STATS } from '../config/app';
import type { VocabDb } from '../db/schema';
import { isSubjective, type Mode } from '../domain/enums';
import type { Attempt } from '../domain/learning';
import { localDay, type Clock } from '../lib/clock';
import { ProgressService } from './progress';
import { ReviewService } from './review';

// 12 分析指標與報表口徑（STAT-01）、12.1 統計畫面（STAT-02）。全部由實際資料計算（FR-HOME-003）。

const DAY_MS = 86_400_000;

export type Granularity = 'day' | 'week' | 'month';

export interface TrendBucket {
  key: string; // YYYY-MM-DD（日、週一）或 YYYY-MM
  label: string;
  attempts: number; // 有效作答題數
  words: number; // 練到的不同單字
  minutes: number; // 學習分鐘（每題最多算 5 分鐘）
}

export interface Overview {
  learned: number;
  mastered: number;
  due: number;
  streak: number;
  total_minutes: number;
  /** 客觀題首次正確率；分母 0 時 null */
  first_try_rate: number | null;
  first_try_total: number;
  final_rate: number | null;
  hint_rate: number | null;
  self_ratings: { remembered: number; fuzzy: number; unknown: number } | null;
}

export interface BookStat {
  id: string;
  name: string;
  total: number;
  learned: number;
  due: number;
  mastered: number;
}

export interface ModeStat {
  mode: Mode;
  average: number | null; // 資料不足時 null
  samples: number;
  enough: boolean;
}

export interface TopError {
  lexeme_id: string;
  word: string;
  meaning_zh: string;
  error_count: number;
  last_error_at: string;
  weakest: Mode | null;
  improved: boolean;
}

export interface Stats {
  overview: Overview;
  trend: TrendBucket[];
  books: BookStat[];
  modes: ModeStat[];
  top_errors: TopError[];
  error_book: { entered: number; improved: number };
}

/** 學習時間：作答花的時間，閒置超過 5 分鐘只算 5 分鐘（12「學習時間」） */
export const activeMs = (a: Attempt) => Math.min(Math.max(0, a.latency_ms || 0), STATS.idle_cap_ms);

/** 某天所屬的週一（YYYY-MM-DD） */
export function weekStart(day: string): string {
  const t = Date.parse(`${day}T00:00:00Z`);
  const dow = (new Date(t).getUTCDay() + 6) % 7; // 週一 = 0
  return new Date(t - dow * DAY_MS).toISOString().slice(0, 10);
}

export function bucketKey(day: string, g: Granularity): string {
  if (g === 'day') return day;
  if (g === 'week') return weekStart(day);
  return day.slice(0, 7);
}

/** 由今天往回 n 個區間（舊 → 新） */
export function bucketKeys(today: string, g: Granularity, n: number): string[] {
  const keys: string[] = [];
  if (g === 'month') {
    const [y, m] = today.split('-').map(Number) as [number, number];
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(Date.UTC(y, m - 1 - i, 1));
      keys.push(d.toISOString().slice(0, 7));
    }
    return keys;
  }
  const step = g === 'day' ? 1 : 7;
  const base = Date.parse(`${bucketKey(today, g)}T00:00:00Z`);
  for (let i = n - 1; i >= 0; i--) keys.push(new Date(base - i * step * DAY_MS).toISOString().slice(0, 10));
  return keys;
}

function bucketLabel(key: string, g: Granularity): string {
  if (g === 'month') return `${Number(key.slice(5, 7))}月`;
  const md = `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;
  return g === 'week' ? `${md} 週` : md;
}

/** 純函式：作答 → 趨勢 */
export function buildTrend(attempts: Attempt[], today: string, g: Granularity): TrendBucket[] {
  const keys = bucketKeys(today, g, STATS.trend_buckets[g]);
  const map = new Map(keys.map((k) => [k, { attempts: 0, words: new Set<string>(), ms: 0 }]));
  for (const a of attempts) {
    if (a.quality === null) continue;
    const b = map.get(bucketKey(a.local_day, g));
    if (!b) continue;
    b.attempts++;
    b.words.add(a.lexeme_id);
    b.ms += activeMs(a);
  }
  return keys.map((k) => {
    const b = map.get(k)!;
    return {
      key: k,
      label: bucketLabel(k, g),
      attempts: b.attempts,
      words: b.words.size,
      minutes: Math.round(b.ms / 60_000),
    };
  });
}

export class AnalyticsService {
  private progress: ProgressService;
  private review: ReviewService;

  constructor(
    private db: VocabDb,
    private clock: Clock,
    private timeZone: string,
  ) {
    this.progress = new ProgressService(db, clock, timeZone);
    this.review = new ReviewService(db, clock);
  }

  async stats(g: Granularity = 'day'): Promise<Stats> {
    await this.progress.ensureFresh();
    const now = this.clock.now();
    const today = localDay(now, this.timeZone);
    const attempts = await this.db.attempts.toArray();
    const valid = attempts.filter((a) => a.quality !== null);
    const learnedSet = new Set(valid.map((a) => a.lexeme_id));

    // 階段（手動優先）
    const stageOf = new Map<string, string>();
    await this.db.overall_progress.each((o) => stageOf.set(o.lexeme_id, o.manual_stage ?? o.auto_stage));
    const masteredSet = new Set([...stageOf].filter(([, s]) => s === 'MASTERED').map(([id]) => id));

    // 待複習：開放模式中任一 due_at ≤ now；各模式分數
    const dueSet = new Set<string>();
    const scores = new Map<Mode, number[]>();
    await this.db.mode_progress.each((m) => {
      if (!PRACTICE_MODES.includes(m.mode) || m.attempts <= 0) return;
      // 字母排列不排進今日任務，所以不算「待複習」；但有自己的分數（ADR-009）
      if (ENABLED_MODES.includes(m.mode) && m.due_at && Date.parse(m.due_at) <= now) dueSet.add(m.lexeme_id);
      scores.set(m.mode, [...(scores.get(m.mode) ?? []), m.score]);
    });

    // 題目層級的比率（12：首次正確率、最終完成率、提示率、自評分布）
    const items = await this.db.session_items.toArray();
    const byItem = new Map<string, Attempt[]>();
    for (const a of attempts) byItem.set(a.session_item_id, [...(byItem.get(a.session_item_id) ?? []), a]);
    for (const l of byItem.values()) l.sort((x, y) => x.attempt_no - y.attempt_no);
    const latest = new Map<string, { pos: number; list: Attempt[] }>();
    for (const it of items) {
      const list = byItem.get(it.id);
      if (!list?.length) continue;
      const root = it.requeue_of ?? it.id;
      const cur = latest.get(root);
      if (!cur || it.position > cur.pos) latest.set(root, { pos: it.position, list });
    }
    let ftTotal = 0;
    let ftOk = 0;
    let presented = 0;
    let finalOk = 0;
    let hintable = 0;
    let hinted = 0;
    const self = { remembered: 0, fuzzy: 0, unknown: 0 };
    let selfAny = false;
    for (const it of items) {
      if ((it.phase ?? 'main') !== 'main') continue;
      const list = byItem.get(it.id);
      if (!list?.length) continue;
      const first = list[0]!;
      presented++;
      if (first.error_type !== 'technical_skip' && !isSubjective(it.mode)) {
        ftTotal++;
        if (first.is_correct) ftOk++;
      }
      const last = latest.get(it.id)!.list.at(-1)!;
      if (last.is_correct === true || last.self_rating === 'remembered' || last.self_rating === 'fuzzy')
        finalOk++;
      if (it.mode === 'spelling' || it.mode === 'zh_to_en' || it.mode === 'tiles') {
        hintable++;
        if (list.some((a) => a.hint_events.length)) hinted++;
      }
      for (const a of list)
        if (a.self_rating) {
          self[a.self_rating]++;
          selfAny = true;
        }
    }
    const rate = (a: number, b: number) => (b ? a / b : null);
    const { days } = await this.progress.streak();

    // 字庫進度
    const books: BookStat[] = [];
    for (const wb of await this.db.wordbooks.orderBy('sort_order').toArray()) {
      if (wb.archived_at) continue;
      const ids = new Set(
        (await this.db.entries.where('wordbook_id').equals(wb.id).toArray()).map((e) => e.lexeme_id),
      );
      const count = (s: Set<string>) => [...ids].filter((id) => s.has(id)).length;
      books.push({
        id: wb.id,
        name: wb.name,
        total: ids.size,
        learned: count(learnedSet),
        due: count(dueSet),
        mastered: count(masteredSet),
      });
    }

    // 常錯單字 Top N、錯題改善
    const errs = await this.review.errorSummaries();
    const top: TopError[] = [];
    for (const e of [...errs]
      .sort((a, b) => b.error_count - a.error_count || b.last_error_at.localeCompare(a.last_error_at))
      .slice(0, STATS.top_errors)) {
      const lx = await this.db.lexemes.get(e.lexeme_id);
      if (!lx) continue;
      const sense = (await this.db.senses.where('lexeme_id').equals(e.lexeme_id).toArray()).find(
        (s) => !s.archived_at,
      );
      const mps = (await this.db.mode_progress.where('lexeme_id').equals(e.lexeme_id).toArray()).filter(
        (m) => ENABLED_MODES.includes(m.mode) && m.attempts > 0,
      );
      const weakest = mps.sort((a, b) => a.score - b.score)[0]?.mode ?? null;
      top.push({
        lexeme_id: e.lexeme_id,
        word: lx.display_word,
        meaning_zh: sense?.meaning_zh ?? '',
        error_count: e.error_count,
        last_error_at: e.last_error_at,
        weakest,
        improved: e.improved,
      });
    }

    return {
      overview: {
        learned: learnedSet.size,
        mastered: masteredSet.size,
        due: dueSet.size,
        streak: days,
        total_minutes: Math.round(valid.reduce((t, a) => t + activeMs(a), 0) / 60_000),
        first_try_rate: rate(ftOk, ftTotal),
        first_try_total: ftTotal,
        final_rate: rate(finalOk, presented),
        hint_rate: rate(hinted, hintable),
        self_ratings: selfAny ? self : null,
      },
      trend: buildTrend(valid, today, g),
      books,
      modes: PRACTICE_MODES.map((m) => {
        const list = scores.get(m) ?? [];
        const enough = list.length >= STATS.min_samples;
        return {
          mode: m,
          samples: list.length,
          enough,
          average: enough ? Math.round(list.reduce((t, x) => t + x, 0) / list.length) : null,
        };
      }),
      top_errors: top,
      error_book: { entered: errs.length, improved: errs.filter((e) => e.improved).length },
    };
  }
}

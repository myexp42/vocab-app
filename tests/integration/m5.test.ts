import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { freshDb, stepClock } from './helpers';
import { applySeed } from '../../src/db/seed';
import type { VocabDb } from '../../src/db/schema';
import { SessionService } from '../../src/services/session';
import { AnalyticsService } from '../../src/services/analytics';
import { ProgressService } from '../../src/services/progress';
import type { SessionConfig, SessionItem } from '../../src/domain/learning';

const TZ = 'Asia/Taipei';
const DAY = 86_400_000;
let db: VocabDb;
let clock: ReturnType<typeof stepClock>;
let svc: SessionService;
let stats: AnalyticsService;
let k = 0;
const cfg = (p: Partial<SessionConfig> = {}): SessionConfig => ({
  wordbook_ids: ['builtin-elementary'],
  modes: ['mcq'],
  mcq_directions: ['en_zh'],
  plan: 'single',
  count: 4,
  order: 'original',
  ...p,
});
const right = (it: SessionItem) => (it.mode === 'spelling' ? it.word : it.lexeme_id);
const wrong = (it: SessionItem) =>
  it.mode === 'spelling' ? 'zzz' : it.choices!.find((c) => c.id !== it.lexeme_id)!.id;

async function playAll(id: string, bad: (it: SessionItem) => boolean = () => false, hint = false) {
  for (let n = 0; n < 300; n++) {
    const cur = await svc.currentItem(id);
    if (!cur) break;
    const main = (cur.item.phase ?? 'main') === 'main';
    await svc.submitAttempt(id, cur.item.id, {
      idempotency_key: `m5-${k++}`,
      answer: main && bad(cur.item) ? wrong(cur.item) : right(cur.item),
      latency_ms: 90_000,
      ...(hint && cur.item.mode === 'spelling'
        ? { hint_events: [{ type: 'first_letter' as const, at_ms: 10 }] }
        : {}),
    });
    clock.advance(1000);
    if ((await svc.advance(id)).status === 'COMPLETED') break;
  }
}

beforeEach(async () => {
  db = freshDb();
  clock = stepClock('2026-12-09T02:00:00Z');
  svc = new SessionService(db, clock, TZ);
  stats = new AnalyticsService(db, clock, TZ);
  await applySeed(db, clock);
});

describe('STAT-01／02 統計', () => {
  it('沒有資料：全部 0／空，比率為 null（顯示「—」）', async () => {
    const s = await stats.stats();
    expect(s.overview).toMatchObject({
      learned: 0,
      mastered: 0,
      due: 0,
      streak: 0,
      total_minutes: 0,
      first_try_rate: null,
      final_rate: null,
      hint_rate: null,
      self_ratings: null,
    });
    expect(s.trend.every((b) => b.attempts === 0)).toBe(true);
    expect(s.modes.every((m) => !m.enough && m.average === null && m.samples === 0)).toBe(true);
    expect(s.top_errors).toEqual([]);
    expect(s.books.map((b) => [b.name, b.total, b.learned])).toEqual([
      ['國小（測試）', 12, 0],
      ['國中（測試）', 10, 0],
      ['高中（測試）', 12, 0],
    ]);
  });

  it('首次正確率、最終完成率、重現題不重複計、學習分鐘、已學、字庫進度', async () => {
    const s1 = await svc.createSession(cfg(), 1);
    await playAll(s1.id, (it) => it.word === 'apple'); // 4 題主佇列，1 題首錯；重現與輪末答對
    const s = await stats.stats();
    expect(s.overview.first_try_total).toBe(4);
    expect(s.overview.first_try_rate).toBe(0.75);
    expect(s.overview.final_rate).toBe(1);
    expect(s.overview.learned).toBe(4);
    // 4 主題 + 輪末 1 題（apple 在第 1 題，後面剩 3 題 → 輪中也會重現）
    const answered = await db.attempts.count();
    expect(s.overview.total_minutes).toBe(Math.round((answered * 90_000) / 60_000));
    expect(s.trend.at(-1)).toMatchObject({ attempts: answered, words: 4 });
    expect(s.books[0]).toMatchObject({ total: 12, learned: 4, due: 0, mastered: 0 });
    expect(s.top_errors.map((e) => [e.word, e.error_count, e.weakest])).toEqual([['apple', 1, 'mcq']]);
    expect(s.error_book).toEqual({ entered: 1, improved: 0 });
  });

  it('待複習＝任一開放題型已到期；提示率只看拼字；連續天數', async () => {
    const s1 = await svc.createSession(cfg({ modes: ['spelling'], mcq_directions: undefined, count: 2 }), 1);
    await playAll(s1.id, () => false, true);
    clock.advance(2 * DAY);
    const s = await stats.stats();
    expect(s.overview.due).toBe(2);
    expect(s.books[0]!.due).toBe(2);
    expect(s.overview.hint_rate).toBe(1);
    expect(s.overview.streak).toBe(0); // 前天學過、昨天沒學
  });

  it('各題型分數：少於 5 個字顯示資料不足，達 5 個字才有平均', async () => {
    const s1 = await svc.createSession(cfg({ count: 4 }), 1);
    await playAll(s1.id);
    let m = (await stats.stats()).modes.find((x) => x.mode === 'mcq')!;
    expect(m).toMatchObject({ samples: 4, enough: false, average: null });
    const s2 = await svc.createSession(cfg({ count: 5 }), 2);
    await playAll(s2.id);
    m = (await stats.stats()).modes.find((x) => x.mode === 'mcq')!;
    expect(m.samples).toBe(5);
    expect(m.enough).toBe(true);
    expect(m.average).toBeGreaterThan(0);
  });

  it('精熟數＝有效階段為精熟（手動優先）', async () => {
    const s1 = await svc.createSession(cfg({ count: 1 }), 1);
    await playAll(s1.id);
    const id = (await db.attempts.toCollection().first())!.lexeme_id;
    await new ProgressService(db, clock, TZ).setManualStage(id, 'MASTERED', '測試');
    const s = await stats.stats();
    expect(s.overview.mastered).toBe(1);
    expect(s.books[0]!.mastered).toBe(1);
  });
});

describe('驗收補齊', () => {
  it('AC-001：同一個 apple 在國小、國中字庫共用同一組進度', async () => {
    const s1 = await svc.createSession(cfg({ count: 1 }), 1); // 國小第一個字 = apple
    await playAll(s1.id);
    const apple = (await db.lexemes.where('normalized_key').equals('apple').toArray()).map((l) => l.id);
    expect(apple).toHaveLength(1);
    const books = (await stats.stats()).books;
    expect(books.find((b) => b.name === '國小（測試）')!.learned).toBe(1);
    expect(books.find((b) => b.name === '國中（測試）')!.learned).toBe(1);
    const s2 = await svc.createSession(cfg({ wordbook_ids: ['builtin-junior'], count: 10 }), 2);
    const item = (await svc.items(s2.id)).find((i) => i.lexeme_id === apple[0]);
    expect(item).toBeTruthy();
    expect(await db.mode_progress.where('lexeme_id').equals(apple[0]!).count()).toBe(1);
  });

  it('AC-015：跨時區日界線——台北 12/10 凌晨的作答算在 12/10，儲存仍為 UTC', async () => {
    clock.advance(Date.parse('2026-12-09T16:30:00Z') - clock.now()); // 台北 12/10 00:30
    const s1 = await svc.createSession(cfg({ count: 1 }), 1);
    await playAll(s1.id);
    const a = (await db.attempts.toCollection().first())!;
    expect(a.answered_at.endsWith('Z')).toBe(true);
    expect(a.answered_at.startsWith('2026-12-09T16:3')).toBe(true);
    expect(a.local_day).toBe('2026-12-10');
    const t = (await stats.stats('day')).trend;
    expect(t.at(-1)).toMatchObject({ key: '2026-12-10' });
    expect(t.at(-1)!.attempts).toBeGreaterThan(0);
  });
});

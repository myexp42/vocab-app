import { beforeEach, describe, expect, it } from 'vitest';
import { freshDb, stepClock } from './helpers';
import { applySeed } from '../../src/db/seed';
import type { VocabDb } from '../../src/db/schema';
import { SessionService } from '../../src/services/session';
import { ProgressService } from '../../src/services/progress';
import { AnalyticsService } from '../../src/services/analytics';
import { DEFAULT_SETTINGS, type Settings } from '../../src/config/app';
import type { SessionConfig } from '../../src/domain/learning';
import { tilesFor } from '../../src/ui/Learn';

// ADR-009 字母排列：自己的熟悉度；可重試；不計入整體掌握度；不排進今日任務
let db: VocabDb;
let clock: ReturnType<typeof stepClock>;
let svc: SessionService;
const TZ = 'Asia/Taipei';
let k = 0;
const key = () => `tiles-${k++}`;
const cfg = (p: Partial<SessionConfig> = {}): SessionConfig => ({
  wordbook_ids: ['builtin-elementary'],
  modes: ['tiles'],
  plan: 'single',
  count: 3,
  order: 'original',
  ...p,
});
const settings = (p: Partial<Settings> = {}): Settings => ({
  ...DEFAULT_SETTINGS,
  active_wordbook_ids: ['builtin-elementary'],
  order: 'original',
  ...p,
});

beforeEach(async () => {
  db = freshDb();
  clock = stepClock('2026-12-09T02:00:00Z');
  svc = new SessionService(db, clock, TZ);
  await applySeed(db, clock);
});

describe('字母排列（ADR-009）', () => {
  it('可建立只有字母排列的練習；題目沒有選項', async () => {
    const s = await svc.createSession(cfg(), 1);
    const items = await svc.items(s.id);
    expect(items.map((i) => i.mode)).toEqual(['tiles', 'tiles', 'tiles']);
    expect(items.every((i) => i.choices === null)).toBe(true);
  });

  it('排對：字母排列熟悉度上升，但整體掌握度不受影響', async () => {
    const s = await svc.createSession(cfg(), 1);
    const { item } = (await svc.currentItem(s.id))!;
    const r = await svc.submitAttempt(s.id, item.id, {
      idempotency_key: key(),
      answer: item.word,
      latency_ms: 1,
    });
    expect(r.correct).toBe(true);
    const mp = await db.mode_progress.where('lexeme_id').equals(item.lexeme_id).toArray();
    expect(mp.find((m) => m.mode === 'tiles')!.score).toBeGreaterThan(0);
    const op = await db.overall_progress.get(item.lexeme_id);
    expect(op?.overall ?? 0).toBe(0);
    expect(op?.auto_stage ?? 'NEW').toBe('NEW');
  });

  it('排錯：可以再試一次（最多 2 次），錯誤類型記為拼字錯誤', async () => {
    const s = await svc.createSession(cfg(), 1);
    const { item } = (await svc.currentItem(s.id))!;
    const wrong = [...item.word].reverse().join('');
    const a = await svc.submitAttempt(s.id, item.id, {
      idempotency_key: key(),
      answer: wrong,
      latency_ms: 1,
    });
    expect(a).toMatchObject({ correct: false, can_retry: true });
    expect(a.attempt.error_type).toBe('spelling');
    const b = await svc.submitAttempt(s.id, item.id, {
      idempotency_key: key(),
      answer: wrong,
      latency_ms: 1,
    });
    expect(b.can_retry).toBe(false);
  });

  it('統計列出字母排列分數；待複習與今日任務不含字母排列', async () => {
    const s = await svc.createSession(cfg(), 1);
    const { item } = (await svc.currentItem(s.id))!;
    await svc.submitAttempt(s.id, item.id, { idempotency_key: key(), answer: item.word, latency_ms: 1 });
    clock.advance(30 * 86_400_000); // 遠超過下次複習時間
    const st = await new AnalyticsService(db, clock, TZ).stats();
    expect(st.modes.map((m) => m.mode)).toEqual(['mcq', 'spelling', 'listening', 'tiles']);
    expect(st.modes.find((m) => m.mode === 'tiles')!.samples).toBe(1);
    expect(st.overview.due).toBe(0);
    const plan = await new ProgressService(db, clock, TZ).todayPlan(settings());
    expect(plan.reviews).not.toContain(item.lexeme_id);
  });

  it('方塊：同一個 key 打亂順序固定；字母不缺；可加 2 個干擾字母', () => {
    const a = tilesFor('ice cream', 0, 'x:0');
    expect(a).toEqual(tilesFor('ice cream', 0, 'x:0'));
    expect([...a].sort().join('')).toBe([...'icecream'].sort().join(''));
    expect(a.join('')).not.toBe('icecream');
    expect(tilesFor('apple', 2, 'y:0')).toHaveLength(7);
  });
});

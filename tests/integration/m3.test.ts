import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { freshDb, stepClock } from './helpers';
import { applySeed } from '../../src/db/seed';
import { setMeta, type VocabDb } from '../../src/db/schema';
import { DEFAULT_SETTINGS, type Settings } from '../../src/config/app';
import { ALGORITHM_VERSION } from '../../src/config/algorithm';
import { SessionService } from '../../src/services/session';
import { ProgressService } from '../../src/services/progress';
import { buildBackup, parseBackup, restoreBackup } from '../../src/services/backup';
import type { SessionConfig, SessionItem } from '../../src/domain/learning';
import { sha256Hex, stableStringify } from '../../src/lib/stableJson';

const TZ = 'Asia/Taipei';
const DAY = 86_400_000;
let db: VocabDb;
let clock: ReturnType<typeof stepClock>;
let svc: SessionService;
let prog: ProgressService;
let k = 0;
const key = () => `m3-${k++}`;
const cfg = (p: Partial<SessionConfig> = {}): SessionConfig => ({
  wordbook_ids: ['builtin-elementary'],
  modes: ['mcq'],
  mcq_directions: ['en_zh'],
  plan: 'single',
  count: 10,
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
  clock = stepClock('2026-12-09T02:00:00Z'); // 台北 10:00
  svc = new SessionService(db, clock, TZ);
  prog = new ProgressService(db, clock, TZ);
  await applySeed(db, clock);
});

const rightAnswer = (it: SessionItem) => (it.mode === 'spelling' ? it.word : it.lexeme_id);
const wrongAnswer = (it: SessionItem) =>
  it.mode === 'spelling' ? 'zzzz' : it.choices!.find((c) => c.id !== it.lexeme_id)!.id;

/** 依序作答整輪；wrong(item) 為 true 的題目首次答錯（拼字不重試） */
async function playAll(id: string, wrong: (it: SessionItem, n: number) => boolean = () => false) {
  const seen: SessionItem[] = [];
  for (let n = 0; n < 500; n++) {
    const cur = await svc.currentItem(id);
    if (!cur) break;
    seen.push(cur.item);
    const bad = wrong(cur.item, n);
    await svc.submitAttempt(id, cur.item.id, {
      idempotency_key: key(),
      answer: bad ? wrongAnswer(cur.item) : rightAnswer(cur.item),
      latency_ms: 1,
    });
    clock.advance(1000);
    const s = await svc.advance(id);
    if (s.status === 'COMPLETED') break;
  }
  return seen;
}

describe('7.8 本輪錯題強化（AC-002）', () => {
  it('首次答錯 → 隔 3–7 題重現；重現答對不消除首次錯誤；輪末錯題再出一次', async () => {
    const s = await svc.createSession(cfg(), 7);
    const seen = await playAll(s.id, (_it, n) => n === 0); // 第一題答錯
    const first = seen[0]!;
    const again = seen.map((it, i) => ({ it, i })).filter((x) => x.it.lexeme_id === first.lexeme_id);
    expect(again.map((x) => x.it.phase)).toEqual(['main', 'requeue', 'review']);
    const gap = again[1]!.i - again[0]!.i - 1;
    expect(gap).toBeGreaterThanOrEqual(3);
    expect(gap).toBeLessThanOrEqual(7);
    expect(again[1]!.it.requeue_of).toBe(first.id);
    expect(again[2]!.it.requeue_of).toBe(first.id);
    // 重現題保存實際位置，選項相同（順序可不同）
    expect(new Set(again[1]!.it.choices!.map((c) => c.id))).toEqual(new Set(first.choices!.map((c) => c.id)));
    // 相鄰題目不重複
    for (let i = 1; i < seen.length; i++) expect(seen[i]!.lexeme_id).not.toBe(seen[i - 1]!.lexeme_id);

    const sum = await svc.summary(s.id);
    expect(sum.items).toBe(10);
    expect(sum.first_try).toEqual({ correct: 9, total: 10 });
    expect(sum.final_done).toBe(10);
    expect(sum.extra_answered).toBe(2);
    expect(sum.wrong.map((w) => w.word)).toEqual([first.word]);
    expect((await svc.getSession(s.id)).status).toBe('COMPLETED');
  });

  it('同一個字本輪最多重現 2 次（輪中 1 次＋輪末 1 次），一直答錯也不會無限循環', async () => {
    const s = await svc.createSession(cfg(), 3);
    let target = '';
    const seen = await playAll(s.id, (it, n) => {
      if (n === 0) target = it.lexeme_id;
      return it.lexeme_id === target;
    });
    expect(seen.filter((it) => it.lexeme_id === target)).toHaveLength(3);
    expect(seen).toHaveLength(12);
  });

  it('最後一題答錯（後面不足 3 題）→ 不在輪中重現，只進輪末錯題', async () => {
    const s = await svc.createSession(cfg({ count: 5 }), 3);
    const seen = await playAll(s.id, (_it, n) => n === 4);
    expect(seen.map((it) => it.phase)).toEqual(['main', 'main', 'main', 'main', 'main', 'review']);
  });

  it('沒有答錯 → 不建立輪末錯題；isLastStep 正確', async () => {
    const s = await svc.createSession(cfg({ count: 3 }), 3);
    const seen = await playAll(s.id);
    expect(seen).toHaveLength(3);
    const s2 = await svc.createSession(cfg({ count: 1 }), 4);
    const { item } = (await svc.currentItem(s2.id))!;
    await svc.submitAttempt(s2.id, item.id, {
      idempotency_key: key(),
      answer: wrongAnswer(item),
      latency_ms: 1,
    });
    expect(await svc.isLastStep(s2.id)).toBe(false); // 還有輪末錯題
    await svc.advance(s2.id);
    const r = (await svc.currentItem(s2.id))!;
    expect(r.item.phase).toBe('review');
    await svc.submitAttempt(s2.id, r.item.id, {
      idempotency_key: key(),
      answer: wrongAnswer(r.item),
      latency_ms: 1,
    });
    expect(await svc.isLastStep(s2.id)).toBe(true); // 錯題輪仍錯 → 留到未來排程
    expect((await svc.advance(s2.id)).status).toBe('COMPLETED');
  });
});

describe('7.6 間隔排程', () => {
  it('新詞答對 → 1 天後到期；答錯 → 10 分鐘；錯題重現不改到期日', async () => {
    const s = await svc.createSession(cfg({ count: 5 }), 11);
    const t0 = clock.now();
    const seen = await playAll(s.id, (_it, n) => n === 0);
    const wrongId = seen[0]!.lexeme_id;
    const okId = seen[1]!.lexeme_id;
    const wrong = (await db.mode_progress.get(`${wrongId}|mcq`))!;
    const ok = (await db.mode_progress.get(`${okId}|mcq`))!;
    expect(Date.parse(ok.due_at!) - (t0 + 1000)).toBe(DAY);
    expect(ok.interval_days).toBe(1);
    expect(Date.parse(wrong.due_at!) - t0).toBe(10 * 60_000); // 第一題在 t0 作答
    expect(wrong.ease).toBe(2.35); // quality 2：ease − 0.15
  });
});

describe('7.5 階段與 AC-008／AC-009', () => {
  it('AC-008：只做四選一並連續答對 → 熟悉度提高，但不會精熟', async () => {
    for (let d = 0; d < 20; d++) {
      const s = await svc.createSession(cfg({ count: 3 }), d + 1);
      await playAll(s.id);
      clock.advance(DAY);
    }
    const id = (await svc.items((await db.sessions.toCollection().first())!.id))[0]!.lexeme_id;
    const mp = (await db.mode_progress.get(`${id}|mcq`))!;
    expect(mp.score).toBeGreaterThan(90);
    const w = await prog.wordProgress(id);
    expect(w.overall!.overall).toBeLessThan(35);
    expect(w.overall!.auto_stage).not.toBe('MASTERED');
  });

  it('三種模式都練、到期複習都首次答對、跨度 ≥ 14 天 → 精熟', async () => {
    const one = cfg({ count: 1, order: 'original' });
    const run = async (c: Partial<SessionConfig>) => {
      const s = await svc.createSession({ ...one, ...c }, 5);
      await playAll(s.id);
    };
    // 先建立三種模式的紀錄
    await run({ modes: ['mcq'] });
    await run({ modes: ['spelling'] });
    await run({ modes: ['listening'] });
    const id = (await db.attempts.toCollection().first())!.lexeme_id;
    expect((await prog.wordProgress(id)).overall!.auto_stage).toBe('PRACTICING');
    // 每次等到所有模式到期再複習
    for (let i = 0; i < 12; i++) {
      const due = (await db.mode_progress.where('lexeme_id').equals(id).toArray()).map((m) =>
        Date.parse(m.due_at!),
      );
      clock.advance(Math.max(...due) - clock.now() + 1000);
      await run({ modes: ['spelling'] });
      await run({ modes: ['listening'] });
      await run({ modes: ['mcq'] });
    }
    const w = await prog.wordProgress(id);
    expect(w.modes.every((m) => m.score >= 75)).toBe(true);
    expect(w.overall!.overall).toBeGreaterThanOrEqual(85);
    expect(w.overall!.auto_stage).toBe('MASTERED');
    const dueReviews = await db.attempts.filter((a) => a.lexeme_id === id && !!a.due_review).count();
    expect(dueReviews).toBeGreaterThanOrEqual(3);
  });

  it('AC-009：手動切到精熟要寫原因；自動階段照算並保留差異；取消後回到自動', async () => {
    const s = await svc.createSession(cfg({ count: 1 }), 1);
    await playAll(s.id);
    const id = (await svc.items(s.id))[0]!.lexeme_id;
    await expect(prog.setManualStage(id, 'MASTERED', '  ')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    const op = await prog.setManualStage(id, 'MASTERED', '小朋友早就會了');
    expect(op).toMatchObject({
      manual_stage: 'MASTERED',
      manual_reason: '小朋友早就會了',
      auto_stage: 'NEW',
    });
    expect(op.manual_changed_at).toBe(new Date(clock.now()).toISOString());
    // 再作答一次：自動階段照算，手動保留
    const s2 = await svc.createSession(cfg({ count: 1 }), 1);
    await playAll(s2.id);
    const w = await prog.wordProgress(id);
    expect(w.overall).toMatchObject({ manual_stage: 'MASTERED', auto_stage: 'NEW' });
    expect(w.effective_stage).toBe('MASTERED');
    const back = await prog.setManualStage(id, null, '');
    expect(back.manual_stage).toBeNull();
    expect((await prog.wordProgress(id)).effective_stage).toBe('NEW');
  });
});

describe('7.7 今日任務', () => {
  it('第一次：只有新字，數量 = 每天新單字；學過後同一天不會再給新字', async () => {
    const plan = await prog.todayPlan(settings({ daily_new: 4 }));
    expect(plan.reviews).toEqual([]);
    expect(plan.news).toHaveLength(4);
    expect(plan.completion).toBe(0);
    const s = await svc.createTodaySession(settings({ daily_new: 4 }), 1);
    const items = await svc.items(s.id);
    expect(items.map((i) => i.lexeme_id)).toEqual(plan.news);
    // 新字（初學）→ 四選一英選中
    expect(items.every((i) => i.mode === 'mcq' && i.direction === 'en_zh')).toBe(true);
    expect(s.config.plan).toBe('smart');
    await playAll(s.id);
    const after = await prog.todayPlan(settings({ daily_new: 4 }));
    expect(after.news).toEqual([]);
    expect(after.introduced_today).toBe(4);
    expect(after.done_today).toBe(4);
    expect(after.completion).toBe(1);
    expect(after.notes.join()).toContain('新字已經學過了');
    expect(after.streak).toBe(1);
    await expect(svc.createTodaySession(settings({ daily_new: 4 }))).rejects.toMatchObject({
      code: 'INSUFFICIENT_ITEMS',
    });
  });

  it('答錯的新字 10 分鐘後到期，同一天再出現在今日任務（7.6 同日再現）', async () => {
    const s = await svc.createTodaySession(settings({ daily_new: 3 }), 1);
    const seen = await playAll(s.id, (_it, n) => n === 0);
    const missed = seen[0]!.lexeme_id;
    let plan = await prog.todayPlan(settings({ daily_new: 3 }));
    expect(plan.reviews).toEqual([]);
    expect(plan.completion).toBe(1);
    clock.advance(10 * 60_000);
    plan = await prog.todayPlan(settings({ daily_new: 3 }));
    expect(plan.reviews).toEqual([missed]);
    expect(plan.completion).toBe(0.75);
  });

  it('隔天：到期的字先複習，再學新字；複習題型依階段（練習 → 中選英或聽力）', async () => {
    const s = await svc.createTodaySession(settings({ daily_new: 3 }), 1);
    await playAll(s.id);
    clock.advance(DAY + 60_000);
    const plan = await prog.todayPlan(settings({ daily_new: 3 }));
    expect(plan.reviews).toHaveLength(3);
    expect(plan.news).toHaveLength(3);
    const t = await svc.createTodaySession(settings({ daily_new: 3 }), 2);
    const items = await svc.items(t.id);
    expect(
      items
        .slice(0, 3)
        .map((i) => i.lexeme_id)
        .sort(),
    ).toEqual([...plan.reviews].sort());
    expect(items.slice(3).map((i) => i.lexeme_id)).toEqual(plan.news);
    // 複習的字只有四選一一種紀錄、作答 1 次 → 初學 → 仍是英選中
    expect(items.slice(0, 3).every((i) => i.mode === 'mcq' && i.direction === 'en_zh')).toBe(true);
    expect(plan.streak).toBe(1);
    expect(plan.studied_today).toBe(false);
  });

  it('先新字／交錯的安排', async () => {
    const s = await svc.createTodaySession(settings({ daily_new: 4 }), 1);
    await playAll(s.id);
    clock.advance(DAY + 60_000);
    const t = await svc.createTodaySession(settings({ daily_new: 2, arrangement: 'new_first' }), 2);
    const plan = await prog.todayPlan(settings({ daily_new: 2 }));
    const ids = (await svc.items(t.id)).map((i) => i.lexeme_id);
    expect(ids.slice(0, 2)).toEqual(plan.news);
    const u = await svc.createTodaySession(
      settings({ daily_new: 2, arrangement: 'mixed', mix_review: 2, mix_new: 1 }),
      3,
    );
    const kinds = (await svc.items(u.id)).map((i) => (plan.news.includes(i.lexeme_id) ? 'n' : 'r'));
    expect(kinds.join('')).toBe('rrnrrn');
  });

  it('AC-011：到期數超過每日上限 → 只取上限；其餘仍到期、不改到期日', async () => {
    const s = await svc.createTodaySession(settings({ daily_new: 6 }), 1);
    await playAll(s.id);
    clock.advance(3 * DAY);
    const before = await db.mode_progress.toArray();
    const plan = await prog.todayPlan(settings({ daily_new: 0, daily_review_cap: 4 }));
    expect(plan.due_total).toBe(6);
    expect(plan.reviews).toHaveLength(4);
    expect(plan.notes.join()).toContain('還有 2 個到期的字');
    await svc.createTodaySession(settings({ daily_new: 0, daily_review_cap: 4 }), 5);
    expect(await db.mode_progress.toArray()).toEqual(before);
  });

  it('沒有選字庫 → 說明原因', async () => {
    const plan = await prog.todayPlan(settings({ active_wordbook_ids: [] }));
    expect(plan.notes[0]).toContain('還沒選要學的字庫');
    expect(plan.completion).toBeNull();
    await expect(svc.createTodaySession(settings({ active_wordbook_ids: [] }))).rejects.toMatchObject({
      code: 'INSUFFICIENT_ITEMS',
    });
  });

  it('連續天數依使用者時區（AC-015）', async () => {
    for (let d = 0; d < 3; d++) {
      const s = await svc.createSession(cfg({ count: 1 }), d + 1);
      await playAll(s.id);
      clock.advance(DAY);
    }
    expect(await prog.streak()).toEqual({ days: 3, studied_today: false });
    clock.advance(DAY); // 中斷一天
    expect((await prog.streak()).days).toBe(0);
  });
});

describe('重算與相容（ALGORITHM_VERSION、DATA-05）', () => {
  it('M2 的熟悉度沒有到期日 → ensureFresh 補上（最後作答 + 1 天）並重算階段', async () => {
    const s = await svc.createSession(cfg({ count: 2 }), 1);
    await playAll(s.id);
    await db.mode_progress.toCollection().modify((m) => {
      m.due_at = null;
      m.interval_days = null;
    });
    await db.overall_progress.clear();
    await setMeta(db, 'progress_algorithm_version', 'v2.0-m2');
    expect(await prog.ensureFresh()).toBe(true);
    const mps = await db.mode_progress.toArray();
    expect(mps.every((m) => Date.parse(m.due_at!) === Date.parse(m.last_attempt_at!) + DAY)).toBe(true);
    expect(await db.overall_progress.count()).toBe(2);
    expect(await prog.ensureFresh()).toBe(false);
  });

  it('還原舊版（schema 2，沒有 overall_progress）的備份後會自動重算', async () => {
    const s = await svc.createSession(cfg({ count: 2 }), 1);
    await playAll(s.id);
    const b = await buildBackup(db, clock, 'test');
    // 模擬 schema 2 的備份：拿掉新表與版本紀錄
    const old = JSON.parse(JSON.stringify(b)) as Record<string, unknown> & {
      tables: Record<string, unknown[]>;
    };
    old.schema_version = 2;
    delete old.tables.overall_progress;
    old.tables.meta = old.tables.meta!.filter(
      (m) => (m as { key: string }).key !== 'progress_algorithm_version',
    );
    old.checksum = await sha256Hex(
      stableStringify({
        format: old.format,
        schema_version: 2,
        app_version: old.app_version,
        created_at: old.created_at,
        tables: old.tables,
      }),
    );
    const { backup } = await parseBackup(JSON.stringify(old));
    await restoreBackup(db, clock, backup, 'test');
    expect(await db.overall_progress.count()).toBe(0);
    await prog.todayPlan(settings());
    expect(await db.overall_progress.count()).toBe(2);
    expect(ALGORITHM_VERSION).toBe('v2.0-m3');
  });
});

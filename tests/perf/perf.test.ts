import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { freshDb, stepClock } from '../integration/helpers';
import { applySeed } from '../../src/db/seed';
import type { VocabDb } from '../../src/db/schema';
import { DEFAULT_SETTINGS } from '../../src/config/app';
import { SessionService } from '../../src/services/session';
import { AnalyticsService } from '../../src/services/analytics';
import { ProgressService } from '../../src/services/progress';
import { ReviewService } from '../../src/services/review';
import { CatalogService } from '../../src/services/catalog';
import { newId } from '../../src/lib/id';

// NFR-001 效能：獨立執行（npm run test:perf），避免和其他測試搶 CPU 造成計時失準

const TZ = 'Asia/Taipei';
const DAY = 86_400_000;
let db: VocabDb;
let clock: ReturnType<typeof stepClock>;
let svc: SessionService;
let stats: AnalyticsService;

beforeEach(async () => {
  db = freshDb();
  clock = stepClock('2026-12-09T02:00:00Z');
  svc = new SessionService(db, clock, TZ);
  stats = new AnalyticsService(db, clock, TZ);
  await applySeed(db, clock);
});

describe('NFR-001 效能（大量資料）', () => {
  it('1,500 個字、6,000 筆作答：今日任務、統計、錯題本都在 2 秒內', async () => {
    const wb = 'perf-book';
    const now = clock.now();
    await db.wordbooks.add({
      ...(await db.wordbooks.get('builtin-elementary'))!,
      id: wb,
      name: 'perf',
      type: 'custom',
      readonly: false,
      sort_order: 99,
    });
    const lexemes = [];
    const senses = [];
    const entries = [];
    const mps = [];
    const atts = [];
    for (let i = 0; i < 1500; i++) {
      const id = `lx${i}`;
      const base = (await db.lexemes.toCollection().first())!;
      lexemes.push({ ...base, id, normalized_key: `perfword${i}`, display_word: `perfword${i}` });
      const sb = (await db.senses.toCollection().first())!;
      senses.push({
        ...sb,
        id: `se${i}`,
        lexeme_id: id,
        meaning_zh: `意思${i}`,
        source_type: 'user' as const,
      });
      const eb = (await db.entries.toCollection().first())!;
      entries.push({ ...eb, id: `en${i}`, wordbook_id: wb, lexeme_id: id, order_index: i });
      if (i < 1000)
        mps.push({
          id: `${id}|mcq`,
          lexeme_id: id,
          mode: 'mcq' as const,
          score: (i * 7) % 100,
          attempts: 6,
          correct_streak: 1,
          last_attempt_at: new Date(now - DAY).toISOString(),
          due_at: new Date(now - (i % 3) * DAY).toISOString(),
          interval_days: 1,
          ease: 2.5,
        });
    }
    for (let j = 0; j < 6000; j++) {
      const i = j % 1000;
      const t = now - (j % 60) * DAY;
      atts.push({
        id: newId(),
        idempotency_key: `p${j}`,
        session_id: 'perf',
        session_item_id: `it${j}`,
        lexeme_id: `lx${i}`,
        sense_id: `se${i}`,
        mode: 'mcq' as const,
        attempt_no: 1,
        answer_raw: '',
        answer_normalized: '',
        is_correct: j % 4 !== 0,
        self_rating: null,
        error_type: null,
        hint_events: [],
        latency_ms: 4000,
        audio_play_count: 0,
        slow_audio: false,
        reveal_ms: null,
        quality: j % 4 ? 5 : 2,
        evidence_factor: 1,
        score_before: 0,
        score_after: 0,
        algorithm_version: 'perf',
        answered_at: new Date(t).toISOString(),
        local_day: new Date(t + 8 * 3_600_000).toISOString().slice(0, 10),
      });
    }
    await db.lexemes.bulkAdd(lexemes);
    await db.senses.bulkAdd(senses);
    await db.entries.bulkAdd(entries);
    await db.mode_progress.bulkAdd(mps);
    await db.attempts.bulkAdd(atts);
    const prog = new ProgressService(db, clock, TZ);
    await prog.ensureFresh();
    const settings = { ...DEFAULT_SETTINGS, active_wordbook_ids: [wb] };
    const time = async (fn: () => Promise<unknown>) => {
      const t0 = performance.now();
      await fn();
      return performance.now() - t0;
    };
    const tPlan = await time(() => prog.todayPlan(settings));
    const tSession = await time(() => svc.createTodaySession(settings, 1));
    const tStats = await time(() => stats.stats('day'));
    const tErrors = await time(() => new ReviewService(db, clock).errorBook());
    const tBook = await time(() => new CatalogService(db, clock).listEntries(wb, { limit: 50 }));
    console.log(
      `perf ms: plan ${tPlan.toFixed(0)}, session ${tSession.toFixed(0)}, stats ${tStats.toFixed(0)}, errors ${tErrors.toFixed(0)}, book ${tBook.toFixed(0)}`,
    );
    for (const t of [tPlan, tSession, tStats, tErrors, tBook]) expect(t).toBeLessThan(2000);
  }, 60_000);
});

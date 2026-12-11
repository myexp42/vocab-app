import { describe, expect, it } from 'vitest';
import { errorSummary, isErrorAttempt } from '../../src/algorithms/errorbook';
import type { Attempt } from '../../src/domain/learning';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-31T00:00:00Z');
let n = 0;
function at(
  day: string,
  mode: Attempt['mode'],
  ok: boolean | 'unknown' | 'remembered' | 'skip',
  extra: Partial<Attempt> = {},
): Attempt {
  const subjective = ok === 'unknown' || ok === 'remembered';
  return {
    id: `a${n++}`,
    idempotency_key: `k${n}`,
    session_id: 's',
    session_item_id: `i${n}`,
    lexeme_id: 'L',
    sense_id: 'S',
    mode,
    attempt_no: 1,
    answer_raw: '',
    normalized_answer: '',
    is_correct: subjective || ok === 'skip' ? null : ok,
    self_rating: subjective ? ok : null,
    error_type: ok === 'skip' ? 'technical_skip' : null,
    hint_events: [],
    latency_ms: 1,
    audio_replays: 0,
    slow_audio: false,
    reveal_ms: null,
    quality: ok === 'skip' ? null : ok === true || ok === 'remembered' ? 5 : 1,
    evidence_factor: 1,
    score_before: 0,
    score_after: 0,
    algorithm_version: 'test',
    answered_at: `${day}T00:00:00.000Z`,
    local_day: day,
    ...extra,
  } as Attempt;
}

describe('FR-ERR-001 什麼算錯題', () => {
  it('首次答錯或自評不會；重試、技術跳過不算', () => {
    expect(isErrorAttempt(at('2026-12-01', 'mcq', false))).toBe(true);
    expect(isErrorAttempt(at('2026-12-01', 'flashcard', 'unknown'))).toBe(true);
    expect(isErrorAttempt(at('2026-12-01', 'spelling', false, { attempt_no: 2 }))).toBe(false);
    expect(isErrorAttempt(at('2026-12-01', 'listening', 'skip'))).toBe(false);
    expect(isErrorAttempt(at('2026-12-01', 'mcq', true))).toBe(false);
  });
  it('沒有錯誤 → 不在錯題本', () => {
    expect(errorSummary('L', [at('2026-12-01', 'mcq', true)], NOW)).toBeNull();
  });
  it('統計次數、題型、第一次與最近一次', () => {
    const s = errorSummary(
      'L',
      [at('2026-12-01', 'mcq', false), at('2026-12-03', 'spelling', false), at('2026-12-05', 'mcq', false)],
      NOW,
    )!;
    expect(s.error_count).toBe(3);
    expect(s.by_mode).toEqual({ mcq: 2, spelling: 1 });
    expect(s.first_error_at).toBe('2026-12-01T00:00:00.000Z');
    expect(s.last_error_at).toBe('2026-12-05T00:00:00.000Z');
  });
});

describe('FR-ERR-002 已改善', () => {
  const clean = ['2026-12-05', '2026-12-08', '2026-12-12'].map((d) => at(d, 'mcq', true));
  it('答錯題型最近 3 次無提示答對＋14 天內沒錯 → 已改善', () => {
    expect(errorSummary('L', [at('2026-12-01', 'mcq', false), ...clean], NOW)!.improved).toBe(true);
  });
  it('最近 14 天內有錯 → 還沒改善', () => {
    const recent = NOW - 10 * DAY;
    const d = new Date(recent).toISOString().slice(0, 10);
    expect(
      errorSummary(
        'L',
        [at(d, 'mcq', false), ...clean.map((a) => ({ ...a, answered_at: '2026-12-29T00:00:00.000Z' }))],
        NOW,
      )!.improved,
    ).toBe(false);
  });
  it('只答對 2 次、或其中一次用了提示 → 還沒改善', () => {
    expect(errorSummary('L', [at('2026-12-01', 'mcq', false), ...clean.slice(1)], NOW)!.improved).toBe(false);
    const hinted = [
      ...clean.slice(0, 2),
      at('2026-12-12', 'mcq', true, {
        hint_events: [{ type: 'first_letter', at_ms: 1 }],
      } as Partial<Attempt>),
    ];
    expect(errorSummary('L', [at('2026-12-01', 'mcq', false), ...hinted], NOW)!.improved).toBe(false);
  });
  it('每種答錯過的題型都要達標', () => {
    const list = [at('2026-12-01', 'mcq', false), at('2026-12-01', 'spelling', false), ...clean];
    expect(errorSummary('L', list, NOW)!.improved).toBe(false);
    const sp = ['2026-12-06', '2026-12-09', '2026-12-13'].map((d) => at(d, 'spelling', true));
    expect(errorSummary('L', [...list, ...sp], NOW)!.improved).toBe(true);
  });
  it('只在已拿掉的題型答錯 → 看所有題型最近 3 次', () => {
    expect(errorSummary('L', [at('2026-12-01', 'flashcard', 'unknown'), ...clean], NOW)!.improved).toBe(true);
  });
  it('同一輪的錯題重現／輪末複習不計入（不重複計錯、也不算之後答對）', () => {
    const rep = at('2026-12-01', 'mcq', true);
    const repWrong = at('2026-12-01', 'mcq', false);
    const ids = new Set([rep.session_item_id, repWrong.session_item_id]);
    const list = [at('2026-12-01', 'mcq', false), repWrong, rep, ...clean.slice(1)];
    expect(errorSummary('L', list, NOW, ids)!).toMatchObject({ error_count: 1, improved: false });
    expect(errorSummary('L', list, NOW)!).toMatchObject({ error_count: 2 });
  });
  it('已改善後又答錯 → 回到還沒改善，歷史保留', () => {
    const s = errorSummary(
      'L',
      [at('2026-12-01', 'mcq', false), ...clean, at('2026-12-30', 'mcq', false)],
      NOW,
    )!;
    expect(s.improved).toBe(false);
    expect(s.error_count).toBe(2);
  });
});

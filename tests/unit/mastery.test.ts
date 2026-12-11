import { describe, expect, it } from 'vitest';
import {
  autoStage,
  overallMastery,
  pickSmartKind,
  type ModeStat,
  type StageInput,
} from '../../src/algorithms/mastery';
import { masteryWeight } from '../../src/config/algorithm';

const st = (mode: ModeStat['mode'], score: number, attempts = 3): ModeStat => ({ mode, score, attempts });

describe('7.4 整體掌握度（ADR-005）', () => {
  it('權重只在開放模式間正規化：0.18 / 0.45 / 0.36', () => {
    expect(masteryWeight('mcq')).toBeCloseTo(0.1818, 3);
    expect(masteryWeight('spelling')).toBeCloseTo(0.4545, 3);
    expect(masteryWeight('listening')).toBeCloseTo(0.3636, 3);
    expect(masteryWeight('flashcard')).toBe(0);
  });
  it('沒有紀錄時 overall = 0', () => {
    expect(overallMastery([])).toBe(0);
    expect(overallMastery([st('mcq', 90, 0)])).toBe(0);
  });
  it('只有一種模式時 coverage = 1/3（AC-008：只做四選一不會高分）', () => {
    expect(overallMastery([st('mcq', 100)])).toBeCloseTo(33.33, 2);
  });
  it('三種都滿分 = 100；已拿掉的模式不計入', () => {
    expect(
      overallMastery([st('mcq', 100), st('spelling', 100), st('listening', 100), st('flashcard', 0)]),
    ).toBe(100);
  });
  it('弱項懲罰：最低分 < 60 時扣 (60 − min) × 0.2', () => {
    const w = (100 * 0.1 + 40 * 0.25 + 100 * 0.2) / 0.55;
    expect(overallMastery([st('mcq', 100), st('spelling', 40), st('listening', 100)])).toBeCloseTo(w - 4, 2);
  });
  it('不超出 0–100', () => {
    expect(overallMastery([st('mcq', 0), st('spelling', 0), st('listening', 0)])).toBe(0);
  });
});

const base: StageInput = {
  stats: [st('mcq', 95), st('spelling', 90), st('listening', 90)],
  overall: 91,
  total_attempts: 12,
  recent_production: true,
  due_reviews: [true, true, true],
  span_days: 20,
  prev: 'REVIEWING',
};

describe('7.5 學習階段', () => {
  it('作答少於 3 次或只有一種模式 → 初學', () => {
    expect(autoStage({ ...base, total_attempts: 2 })).toBe('NEW');
    expect(autoStage({ ...base, stats: [st('mcq', 100, 5)], overall: 33, total_attempts: 5 })).toBe('NEW');
  });
  it('全部條件達成 → 精熟', () => {
    expect(autoStage(base)).toBe('MASTERED');
  });
  it('AC-008：只做四選一＋拼字，聽力沒紀錄 → 不會精熟', () => {
    expect(
      autoStage({ ...base, stats: [st('mcq', 100), st('spelling', 100)], overall: 66.67, prev: null }),
    ).toBe('PRACTICING');
  });
  it('精熟要拼字與聽力都 ≥ 75', () => {
    expect(autoStage({ ...base, stats: [st('mcq', 95), st('spelling', 74), st('listening', 95)] })).toBe(
      'REVIEWING',
    );
  });
  it('精熟要近 3 次到期複習都首次無提示答對', () => {
    expect(autoStage({ ...base, due_reviews: [true, true] })).toBe('REVIEWING');
    expect(autoStage({ ...base, due_reviews: [true, false, true] })).toBe('REVIEWING');
  });
  it('精熟要跨度 ≥ 14 天', () => {
    expect(autoStage({ ...base, span_days: 13 })).toBe('REVIEWING');
  });
  it('已精熟：核心 ≥ 65 就維持；任一 < 65 或連續 2 次到期錯誤 → 降為複習', () => {
    const m: StageInput = { ...base, prev: 'MASTERED', overall: 80, due_reviews: [true, false, true] };
    expect(autoStage({ ...m, stats: [st('mcq', 90), st('spelling', 66), st('listening', 70)] })).toBe(
      'MASTERED',
    );
    expect(autoStage({ ...m, stats: [st('mcq', 90), st('spelling', 64), st('listening', 70)] })).toBe(
      'REVIEWING',
    );
    expect(autoStage({ ...m, due_reviews: [false, false, true] })).toBe('REVIEWING');
  });
  it('複習：任一核心 < 45 → 降回練習', () => {
    const r: StageInput = { ...base, prev: 'REVIEWING', overall: 50, due_reviews: [] };
    expect(autoStage({ ...r, stats: [st('mcq', 90), st('spelling', 50), st('listening', 60)] })).toBe(
      'REVIEWING',
    );
    expect(autoStage({ ...r, stats: [st('mcq', 90), st('spelling', 44), st('listening', 60)] })).toBe(
      'PRACTICING',
    );
  });
  it('進入複習需 overall ≥ 60、三種模式都有紀錄、最近 30 天有拼字', () => {
    const p: StageInput = { ...base, prev: 'PRACTICING', overall: 70, due_reviews: [], span_days: 3 };
    expect(autoStage(p)).toBe('REVIEWING');
    expect(autoStage({ ...p, overall: 59 })).toBe('PRACTICING');
    expect(autoStage({ ...p, recent_production: false })).toBe('PRACTICING');
  });
});

describe('6.9 智慧混合選題型', () => {
  const ms = (
    mode: ModeStat['mode'],
    score: number,
    extra: Partial<{ due: boolean; practiced_today: boolean }> = {},
  ) => ({
    mode,
    score,
    attempts: 1,
    due: false,
    practiced_today: false,
    ...extra,
  });
  it('初學 → 四選一英選中', () => {
    expect(pickSmartKind('NEW', [])).toEqual({ mode: 'mcq', dir: 'en_zh' });
  });
  it('練習 → 中選英或聽力，挑分數低的', () => {
    expect(pickSmartKind('PRACTICING', [ms('mcq', 60), ms('listening', 30)])).toEqual({
      mode: 'listening',
      dir: null,
    });
    expect(pickSmartKind('PRACTICING', [ms('mcq', 20), ms('listening', 30)])).toEqual({
      mode: 'mcq',
      dir: 'zh_en',
    });
  });
  it('今天練過的題型往後排（分散到不同天）', () => {
    expect(
      pickSmartKind('REVIEWING', [ms('spelling', 10, { practiced_today: true }), ms('listening', 90)]),
    ).toEqual({ mode: 'listening', dir: null });
  });
  it('已到期的優先於分數低的', () => {
    expect(pickSmartKind('REVIEWING', [ms('spelling', 10), ms('listening', 90, { due: true })])).toEqual({
      mode: 'listening',
      dir: null,
    });
  });
  it('同分時證據性高的優先（拼字 > 聽力）', () => {
    expect(pickSmartKind('REVIEWING', [ms('spelling', 50), ms('listening', 50)]).mode).toBe('spelling');
  });
  it('精熟會把最弱的題型（含四選一中選英）納入', () => {
    expect(pickSmartKind('MASTERED', [ms('mcq', 40), ms('spelling', 90), ms('listening', 90)])).toEqual({
      mode: 'mcq',
      dir: 'zh_en',
    });
  });
});

import { describe, expect, it } from 'vitest';
import { evidenceFactor, qualityOf, updateModeScore } from '../../src/algorithms/scoring';
import { MODE_WEIGHTS } from '../../src/config/algorithm';

const none = { hints: [], attempt_no: 1 };

describe('UT-ALG-01 權重（7.1）', () => {
  it('六維權重合計 1', () => {
    expect(Object.values(MODE_WEIGHTS).reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  });
});

describe('UT-ALG-02 evidence_factor 與 quality（7.2）', () => {
  it('evidence_factor：無提示 1；首字母 .75；長度 .85；多項相乘；最低 .40', () => {
    expect(evidenceFactor(none)).toBe(1);
    expect(evidenceFactor({ hints: [{ type: 'first_letter', at_ms: 1 }], attempt_no: 1 })).toBe(0.75);
    expect(evidenceFactor({ hints: [{ type: 'audio', at_ms: 1 }], attempt_no: 1 })).toBe(0.85); // 拼字聽發音
    expect(evidenceFactor({ hints: [{ type: 'length', at_ms: 1 }], attempt_no: 1 })).toBe(0.85);
    expect(
      evidenceFactor({
        hints: [
          { type: 'first_letter', at_ms: 1 },
          { type: 'length', at_ms: 2 },
        ],
        attempt_no: 2,
      }),
    ).toBeCloseTo(0.75 * 0.85 * 0.7, 4);
    expect(
      evidenceFactor({
        hints: [
          { type: 'partial_reveal', at_ms: 1 },
          { type: 'first_letter', at_ms: 1 },
          { type: 'length', at_ms: 1 },
        ],
        attempt_no: 2,
        slow_audio: true,
        audio_play_count: 5,
      }),
    ).toBe(0.4);
  });
  it('同一種提示用兩次只折減一次', () => {
    expect(
      evidenceFactor({
        hints: [
          { type: 'length', at_ms: 1 },
          { type: 'length', at_ms: 2 },
        ],
        attempt_no: 1,
      }),
    ).toBe(0.85);
  });
  it('慢速音訊 .85；重播超過 2 次 .85', () => {
    expect(evidenceFactor({ hints: [], attempt_no: 1, slow_audio: true })).toBe(0.85);
    expect(evidenceFactor({ hints: [], attempt_no: 1, audio_play_count: 3 })).toBe(0.85);
    expect(evidenceFactor({ hints: [], attempt_no: 1, audio_play_count: 2 })).toBe(1);
  });
  it('quality 對照表', () => {
    const obj = (correct: boolean, severe = false) => ({ kind: 'objective' as const, correct, severe });
    expect(qualityOf(obj(true), none)).toBe(5);
    expect(qualityOf(obj(true), { hints: [{ type: 'first_letter', at_ms: 1 }], attempt_no: 1 })).toBe(4);
    expect(qualityOf(obj(true), { hints: [], attempt_no: 1, slow_audio: true })).toBe(4);
    expect(qualityOf(obj(true), { hints: [], attempt_no: 2 })).toBe(3);
    expect(qualityOf(obj(false), none)).toBe(2);
    expect(qualityOf(obj(false, true), none)).toBe(1);
    expect(qualityOf({ kind: 'subjective', rating: 'remembered' }, none)).toBe(5);
    expect(qualityOf({ kind: 'subjective', rating: 'fuzzy' }, none)).toBe(3);
    expect(qualityOf({ kind: 'subjective', rating: 'unknown' }, none)).toBe(1);
    expect(qualityOf({ kind: 'skipped' }, none)).toBe(0);
    expect(qualityOf({ kind: 'technical_skip' }, none)).toBeNull();
  });
});

describe('UT-ALG-03 模式熟悉度（7.3）', () => {
  it('平滑估計：一次答對不會從 0 跳到 100', () => {
    const s = updateModeScore(0, 5, 1, false);
    expect(s).toBe(30); // alpha = 0.30
  });
  it('AC-010：提示後答對的增幅小於無提示', () => {
    const plain = updateModeScore(40, 5, 1, false);
    const ef = evidenceFactor({ hints: [{ type: 'first_letter', at_ms: 1 }], attempt_no: 1 });
    const hinted = updateModeScore(
      40,
      qualityOf(
        { kind: 'objective', correct: true },
        { hints: [{ type: 'first_letter', at_ms: 1 }], attempt_no: 1 },
      )!,
      ef,
      false,
    );
    expect(hinted).toBeLessThan(plain);
    expect(hinted).toBeGreaterThan(40);
  });
  it('首次答錯額外扣 8，最低 0', () => {
    expect(updateModeScore(80, 2, 1, true)).toBeCloseTo(80 + 0.3 * (30 - 80) - 8, 2);
    expect(updateModeScore(2, 0, 1, true)).toBe(0);
  });
  it('邊界：結果在 0～100', () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s = updateModeScore(s, 5, 1, false);
    expect(s).toBeLessThanOrEqual(100);
    expect(s).toBeGreaterThan(99);
  });
});

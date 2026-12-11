import { describe, expect, it } from 'vitest';
import { isSpellingCorrect, similarity, spellingDiff } from '../../src/algorithms/spelling';
import {
  balancedSlots,
  listeningDistractors,
  mcqDistractors,
  type Candidate,
} from '../../src/algorithms/distractors';
import { createRng } from '../../src/lib/random';

describe('UT-SPELL 拼字（6.6、AC-003）', () => {
  it('不分大小寫與頭尾空白；必須完全正確', () => {
    expect(isSpellingCorrect(' Apple ', 'apple')).toBe(true);
    expect(isSpellingCorrect(' aPle ', 'apple')).toBe(false);
  });
  it('AC-003：「 aPle 」標示少一個 p', () => {
    const d = spellingDiff(' aPle ', 'apple');
    expect(d.filter((o) => o.op === 'missing')).toEqual([{ op: 'missing', ch: 'p' }]);
    expect(
      d
        .filter((o) => o.op === 'ok')
        .map((o) => o.ch)
        .join(''),
    ).toBe('aple');
  });
  it('多字、替換、順序', () => {
    expect(spellingDiff('appple', 'apple').filter((o) => o.op === 'extra')).toHaveLength(1);
    expect(spellingDiff('appke', 'apple').find((o) => o.op === 'replace')).toMatchObject({
      ch: 'l',
      got: 'k',
    });
    expect(spellingDiff('aplpe', 'apple').find((o) => o.op === 'swap')).toMatchObject({
      ch: 'pl',
      got: 'lp',
    });
  });
  it('相似度', () => {
    expect(similarity('apple', 'apple')).toBe(1);
    expect(similarity('xyz', 'apple')).toBeLessThan(0.5);
  });
});

const C = (w: string, m: string, pos: Candidate['pos'] = 'noun'): Candidate => ({
  lexeme_id: w,
  word: w,
  key: w,
  meaning: m,
  pos,
});

describe('UT-MCQ 干擾項（6.5、6.7）', () => {
  const pool = [
    C('cat', '貓'),
    C('cap', '帽子'),
    C('hat', '帽子'),
    C('run', '跑', 'verb'),
    C('dog', '狗'),
    C('cut', '切', 'verb'),
    C('kitten', '小貓'),
  ];
  it('四選一：不重複、不含正解、不與正解同義，優先同詞性', () => {
    const t = C('cat', '貓');
    const ds = mcqDistractors(t, [...pool, C('kitty', '貓')], 'meaning', createRng(1));
    expect(ds).toHaveLength(3);
    expect(ds.map((d) => d.meaning)).not.toContain('貓');
    expect(new Set(ds.map((d) => d.meaning)).size).toBe(3);
    expect(ds.every((d) => d.pos === 'noun')).toBe(true);
  });
  it('聽力：拼法最接近的字優先', () => {
    const ds = listeningDistractors(C('cat', '貓'), pool, createRng(2));
    expect(ds.map((d) => d.key).sort()).toEqual(['cap', 'cut', 'hat']);
  });
  it('正解位置均衡', () => {
    const s = balancedSlots(8, createRng(3));
    expect([0, 1, 2, 3].map((k) => s.filter((x) => x === k).length)).toEqual([2, 2, 2, 2]);
  });
});

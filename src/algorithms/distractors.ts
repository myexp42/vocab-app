import { shuffled, type Rng } from '../lib/random';
import { editDistance } from './spelling';
import type { PartOfSpeech } from '../domain/catalog';

// 6.5 / 6.7：干擾選項。

export interface Candidate {
  lexeme_id: string;
  word: string; // 顯示用英文
  key: string; // normalized_key
  meaning: string;
  pos: PartOfSpeech;
}

/**
 * 四選一：優先同詞性；不得與正解同義（中文相同）或同字；選項文字不重複。
 * field = 'meaning' 為英選中（選項是中文），'word' 為中選英（選項是英文）。
 */
export function mcqDistractors(
  target: Candidate,
  pool: Candidate[],
  field: 'meaning' | 'word',
  rng: Rng,
  n = 3,
): Candidate[] {
  const used = new Set([target[field].toLowerCase(), target.meaning]);
  const ok = pool.filter(
    (c) => c.lexeme_id !== target.lexeme_id && c.meaning !== target.meaning && c.key !== target.key,
  );
  const samePos = shuffled(
    ok.filter((c) => c.pos === target.pos),
    rng,
  );
  const others = shuffled(
    ok.filter((c) => c.pos !== target.pos),
    rng,
  );
  const out: Candidate[] = [];
  for (const c of [...samePos, ...others]) {
    const k = c[field].toLowerCase();
    if (used.has(k) || used.has(c.meaning)) continue;
    used.add(k);
    used.add(c.meaning);
    out.push(c);
    if (out.length === n) break;
  }
  return out;
}

/**
 * 聽力：字庫沒有音標，改用「拼法最接近」的字近似發音相近（ADR-003）。距離相同時以亂數決定。
 */
export function listeningDistractors(target: Candidate, pool: Candidate[], rng: Rng, n = 3): Candidate[] {
  const seen = new Set([target.key]);
  const scored = shuffled(
    pool.filter((c) => c.key !== target.key),
    rng,
  ).map((c) => ({ c, d: editDistance(c.key, target.key) }));
  scored.sort((x, y) => x.d - y.d);
  const out: Candidate[] = [];
  for (const { c } of scored) {
    if (seen.has(c.key)) continue;
    seen.add(c.key);
    out.push(c);
    if (out.length === n) break;
  }
  return out;
}

/** 正解位置在一輪內大致均衡：0,1,2,3 輪流填滿後以 seed 打散（6.5） */
export function balancedSlots(count: number, rng: Rng): number[] {
  return shuffled(
    Array.from({ length: count }, (_, i) => i % 4),
    rng,
  );
}

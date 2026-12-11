import { normalizeKey } from './normalize';

// 6.6 拼字：正規化（大小寫、頭尾空白）後完全比對；逐字差異標示缺字、多字、替換、順序。

export type DiffOp =
  | { op: 'ok'; ch: string }
  | { op: 'missing'; ch: string } // 正解有、答案沒有
  | { op: 'extra'; ch: string } // 答案多出來
  | { op: 'replace'; ch: string; got: string }
  | { op: 'swap'; ch: string; got: string }; // 相鄰兩字對調（ch、got 各兩字）

export const normalizeAnswer = (s: string): string => normalizeKey(s);

export function isSpellingCorrect(answer: string, expected: string): boolean {
  return normalizeAnswer(answer) === normalizeAnswer(expected);
}

/** Damerau–Levenshtein（相鄰對調算一步）並回溯出操作 */
export function spellingDiff(answer: string, expected: string): DiffOp[] {
  const a = [...normalizeAnswer(answer)];
  const b = [...normalizeAnswer(expected)];
  const n = a.length,
    m = b.length;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) =>
    Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  const ops: DiffOp[] = [];
  let i = n,
    j = m;
  while (i > 0 || j > 0) {
    const cur = d[i]![j]!;
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1] && cur === d[i - 1]![j - 1]) {
      ops.push({ op: 'ok', ch: b[j - 1]! });
      i--;
      j--;
    } else if (
      i > 1 &&
      j > 1 &&
      a[i - 1] === b[j - 2] &&
      a[i - 2] === b[j - 1] &&
      cur === d[i - 2]![j - 2]! + 1
    ) {
      ops.push({ op: 'swap', ch: b[j - 2]! + b[j - 1]!, got: a[i - 2]! + a[i - 1]! });
      i -= 2;
      j -= 2;
    } else if (i > 0 && j > 0 && cur === d[i - 1]![j - 1]! + 1) {
      ops.push({ op: 'replace', ch: b[j - 1]!, got: a[i - 1]! });
      i--;
      j--;
    } else if (j > 0 && cur === d[i]![j - 1]! + 1) {
      ops.push({ op: 'missing', ch: b[j - 1]! });
      j--;
    } else {
      ops.push({ op: 'extra', ch: a[i - 1]! });
      i--;
    }
  }
  return ops.reverse();
}

export function editDistance(x: string, y: string): number {
  return spellingDiff(x, y).filter((o) => o.op !== 'ok').length;
}

/** 0～1，1 = 完全相同 */
export function similarity(answer: string, expected: string): number {
  const a = normalizeAnswer(answer),
    b = normalizeAnswer(expected);
  const len = Math.max(a.length, b.length);
  if (len === 0) return 1;
  return 1 - editDistance(a, b) / len;
}

/**
 * 拼字提示「顯示部分字母」：每個字的第 1、3、5… 個字母顯示，其餘以 _ 代替；
 * 空白、連字號、撇號照原樣保留。例：apple → a_p_e、ice cream → i_e c_e_m
 */
export function partialReveal(word: string): string {
  let k = 0;
  return [...word]
    .map((ch) => {
      if (!/[A-Za-z]/.test(ch)) {
        k = 0;
        return ch;
      }
      return k++ % 2 === 0 ? ch : '_';
    })
    .join('');
}

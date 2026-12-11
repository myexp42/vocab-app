import type { PartOfSpeech } from './catalog';

// 匯入／新增時把常見寫法轉成詞性列舉（IMP-002）。無法辨識回 null。
// prettier-ignore
const MAP: Record<string, PartOfSpeech> = {
  noun: 'noun', n: 'noun', 名: 'noun', 名詞: 'noun',
  verb: 'verb', v: 'verb', vt: 'verb', vi: 'verb', 動: 'verb', 動詞: 'verb', aux: 'verb', 助動詞: 'verb',
  adj: 'adj', a: 'adj', adjective: 'adj', 形: 'adj', 形容詞: 'adj',
  adv: 'adv', ad: 'adv', adverb: 'adv', 副: 'adv', 副詞: 'adv',
  prep: 'prep', preposition: 'prep', 介: 'prep', 介系詞: 'prep', 介詞: 'prep',
  conj: 'conj', conjunction: 'conj', 連: 'conj', 連接詞: 'conj',
  pron: 'pron', pronoun: 'pron', 代: 'pron', 代名詞: 'pron',
  other: 'other', art: 'other', article: 'other', 冠詞: 'other', num: 'other', 數詞: 'other',
  int: 'other', interj: 'other', 感嘆詞: 'other', phr: 'other', phrase: 'other', 片語: 'other', 其他: 'other',
};

export function parsePos(raw: string | null | undefined): PartOfSpeech | null {
  if (!raw) return null;
  const k = raw.normalize('NFKC').trim().toLowerCase().replace(/\.$/, '');
  return MAP[k] ?? null;
}

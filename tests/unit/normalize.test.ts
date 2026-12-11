import { describe, expect, it } from 'vitest';
import { cleanDisplay, normalizeKey, parseTags } from '../../src/algorithms/normalize';
import { parsePos } from '../../src/domain/pos';

describe('UT-NORM 正規化（FR-WORD-004、8.4）', () => {
  it('去頭尾空白、折疊空白、轉小寫', () => {
    expect(normalizeKey('  Ice   Cream ')).toBe('ice cream');
    expect(normalizeKey(' aPle ')).toBe('aple');
  });
  it('NFKC：全形英文轉半形', () => {
    expect(normalizeKey('ＡＰＰＬＥ')).toBe('apple');
  });
  it('保留連字號與撇號', () => {
    expect(normalizeKey('T-Shirt')).toBe('t-shirt');
    expect(normalizeKey("o'clock")).toBe("o'clock");
  });
  it('不合併詞形變化', () => {
    expect(normalizeKey('apples')).not.toBe(normalizeKey('apple'));
    expect(normalizeKey('ran')).not.toBe(normalizeKey('run'));
  });
  it('顯示值保留大小寫', () => {
    expect(cleanDisplay('  Taiwan ')).toBe('Taiwan');
  });
  it('標籤：逗號分號（含全形）分隔、去重', () => {
    expect(parseTags('Food, fruit；food;')).toEqual(['food', 'fruit']);
    expect(parseTags(null)).toEqual([]);
  });
});

describe('詞性解析（IMP-002）', () => {
  it.each([
    ['noun', 'noun'],
    ['n.', 'noun'],
    ['名詞', 'noun'],
    ['V', 'verb'],
    ['adj.', 'adj'],
    ['副詞', 'adv'],
    ['phr', 'other'],
  ])('%s → %s', (raw, pos) => expect(parsePos(raw)).toBe(pos));
  it('無法辨識回 null', () => {
    expect(parsePos('xyz')).toBeNull();
    expect(parsePos('')).toBeNull();
  });
});

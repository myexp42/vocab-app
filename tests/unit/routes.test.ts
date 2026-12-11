import { describe, expect, it } from 'vitest';
import { parseRoute, ROUTES } from '../../src/app/routes';
import { MODES, isSubjective } from '../../src/domain/enums';

describe('導覽與列舉（4.1、附錄 A）', () => {
  it('六個一級入口', () => {
    expect(ROUTES.map((r) => r.label)).toEqual(['首頁', '學習', '字庫', '複習', '統計', '設定']);
  });
  it('未知 hash 回首頁', () => {
    expect(parseRoute('#nope')).toBe('home');
    expect(parseRoute('#stats')).toBe('stats');
  });
  it('規格六種模式＋字母排列（ADR-009），主觀三種', () => {
    expect(MODES).toHaveLength(7);
    expect(MODES).toContain('tiles');
    expect(MODES.filter(isSubjective)).toEqual(['en_to_zh', 'zh_to_en', 'flashcard']);
  });
});

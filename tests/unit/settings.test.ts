import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/config/app';
import { validateSettings } from '../../src/services/settings';

describe('UT-SET 設定驗證（5.6、SET-001／004）', () => {
  it('預設值合法（新字 20、複習 50、提醒 30 天或 500 題）', () => {
    expect(() => validateSettings(DEFAULT_SETTINGS)).not.toThrow();
    expect(DEFAULT_SETTINGS).toMatchObject({
      daily_new: 20,
      daily_review_cap: 50,
      backup_remind_days: 30,
      backup_remind_attempts: 500,
    });
  });
  it('0 代表關閉該類任務，合法', () => {
    expect(() => validateSettings({ ...DEFAULT_SETTINGS, daily_new: 0, daily_review_cap: 0 })).not.toThrow();
  });
  it.each([
    { daily_new: -1 },
    { daily_new: 1.5 },
    { backup_remind_days: 0 },
    { backup_remind_attempts: 5 },
    { timezone: 'Mars/Base' },
    { order: 'weird' },
  ])('拒絕 %o', (patch) => {
    expect(() => validateSettings({ ...DEFAULT_SETTINGS, ...(patch as object) })).toThrow();
  });
  it('合法時區', () => {
    expect(() => validateSettings({ ...DEFAULT_SETTINGS, timezone: 'Asia/Taipei' })).not.toThrow();
  });
});

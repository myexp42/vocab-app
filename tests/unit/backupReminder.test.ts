import { describe, expect, it } from 'vitest';
import { backupFileName, backupReminder } from '../../src/services/backup';

const now = Date.parse('2026-12-09T02:00:00Z');
const base = {
  now,
  last_backup_at: null,
  attempts_since: 0,
  has_user_data: true,
  remind_days: 7,
  remind_attempts: 200,
};

describe('UT-BAK-REMIND 備份提醒', () => {
  it('沒有使用者資料不提醒', () => {
    expect(backupReminder({ ...base, has_user_data: false }).due).toBe(false);
  });
  it('從未備份 → 提醒', () => {
    expect(backupReminder(base)).toMatchObject({ due: true, reason: 'never' });
  });
  it('未滿 7 天且未滿 200 題 → 不提醒', () => {
    const r = backupReminder({ ...base, last_backup_at: '2026-12-03T02:00:01Z', attempts_since: 199 });
    expect(r).toMatchObject({ due: false, days_since: 5 });
  });
  it('滿 7 天 → 提醒', () => {
    expect(backupReminder({ ...base, last_backup_at: '2026-12-02T02:00:00Z' })).toMatchObject({
      due: true,
      reason: 'days',
      days_since: 7,
    });
  });
  it('滿 200 題 → 提醒（先到先提醒）', () => {
    expect(
      backupReminder({ ...base, last_backup_at: '2026-12-09T01:00:00Z', attempts_since: 200 }),
    ).toMatchObject({
      due: true,
      reason: 'attempts',
    });
  });
  it('檔名依使用者時區', () => {
    expect(backupFileName(now, 'Asia/Taipei')).toBe('vocab-backup-20261209-1000.json');
  });
});

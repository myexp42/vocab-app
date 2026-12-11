import { DEFAULT_SETTINGS, type Settings } from '../config/app';
import { DomainError } from '../domain/enums';
import { deviceTimeZone } from '../lib/clock';
import type { VocabDb } from '../db/schema';

// 5.6 設定。儲存在 settings 表的單一列（key = 'user'），讀取時與預設值合併，新增設定項不必 migration。

const KEY = 'user';

export async function getSettings(db: VocabDb): Promise<Settings> {
  const row = await db.settings.get(KEY);
  return { ...DEFAULT_SETTINGS, ...((row?.value as Partial<Settings>) ?? {}) };
}

export function effectiveTimeZone(s: Settings): string {
  return s.timezone || deviceTimeZone();
}

const intIn = (field: keyof Settings, v: unknown, min: number, max: number, label: string) => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw new DomainError('VALIDATION_ERROR', `${label}需為 ${min}～${max} 的整數`, field);
};

export function validateSettings(s: Settings): void {
  intIn('daily_new', s.daily_new, 0, 500, '每日新字數');
  intIn('daily_review_cap', s.daily_review_cap, 0, 2000, '每日複習上限');
  intIn('mix_review', s.mix_review, 1, 10, '混合比例（複習）');
  intIn('mix_new', s.mix_new, 1, 10, '混合比例（新字）');
  intIn('feedback_dwell_ms', s.feedback_dwell_ms, 0, 10000, '答題後停留時間');
  intIn('backup_remind_days', s.backup_remind_days, 1, 90, '備份提醒天數');
  intIn('backup_remind_attempts', s.backup_remind_attempts, 10, 5000, '備份提醒題數');
  if (!['original', 'random', 'easy_first'].includes(s.order))
    throw new DomainError('VALIDATION_ERROR', '學習順序不正確', 'order');
  if (!['review_first', 'new_first', 'mixed'].includes(s.arrangement))
    throw new DomainError('VALIDATION_ERROR', '每日安排不正確', 'arrangement');
  if (!['ask', 'allow', 'off'].includes(s.hint_policy))
    throw new DomainError('VALIDATION_ERROR', '提示策略不正確', 'hint_policy');
  if (s.tiles_extra_letters !== 0 && s.tiles_extra_letters !== 2)
    throw new DomainError('VALIDATION_ERROR', '字母排列的干擾字母不正確', 'tiles_extra_letters');
  if (!['auto', 'submit'].includes(s.tiles_judge))
    throw new DomainError('VALIDATION_ERROR', '字母排列的判題方式不正確', 'tiles_judge');
  if (s.timezone) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: s.timezone });
    } catch {
      throw new DomainError('VALIDATION_ERROR', '時區不正確', 'timezone');
    }
  }
}

export async function updateSettings(db: VocabDb, patch: Partial<Settings>): Promise<Settings> {
  // 讀取＋合併＋寫入放在同一個交易：連續快速改兩個設定時，後一次不會蓋掉前一次
  return db.transaction('rw', db.settings, async () => {
    const next = { ...(await getSettings(db)), ...patch };
    validateSettings(next);
    await db.settings.put({ key: KEY, value: next });
    return next;
  });
}

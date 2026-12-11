import { BACKUP_FORMAT } from '../config/app';
import { DomainError } from '../domain/enums';
import { toUtcIso, type Clock } from '../lib/clock';
import { newId } from '../lib/id';
import { sha256Hex, stableStringify } from '../lib/stableJson';
import {
  BACKUP_TABLES,
  SCHEMA_VERSION,
  TABLES_SINCE,
  getMeta,
  setMeta,
  type BackupTable,
  type VocabDb,
} from '../db/schema';
import { applySeed } from '../db/seed';

// SET-005 / NFR-009：完整匯出、還原（取代全部）、還原前快照與復原、備份提醒。

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  schema_version: number;
  app_version: string;
  created_at: string;
  tables: Record<BackupTable, unknown[]>;
  checksum: string; // SHA-256（不含 checksum 欄位本身的穩定 JSON）
}

export interface BackupSummary {
  created_at: string;
  app_version: string;
  schema_version: number;
  counts: Record<BackupTable, number>;
  user_words: number;
}

const body = (b: Omit<BackupFile, 'checksum'>) =>
  stableStringify({
    format: b.format,
    schema_version: b.schema_version,
    app_version: b.app_version,
    created_at: b.created_at,
    tables: b.tables,
  });

export async function buildBackup(db: VocabDb, clock: Clock, appVersion: string): Promise<BackupFile> {
  const tables = {} as Record<BackupTable, unknown[]>;
  await db.transaction(
    'r',
    BACKUP_TABLES.map((t) => db.table(t)),
    async () => {
      for (const t of BACKUP_TABLES) tables[t] = await db.table(t).toArray();
    },
  );
  const base = {
    format: BACKUP_FORMAT,
    schema_version: SCHEMA_VERSION,
    app_version: appVersion,
    created_at: toUtcIso(clock.now()),
    tables,
  } as const;
  return { ...base, checksum: await sha256Hex(body(base)) };
}

export function backupFileName(createdAtMs: number, timeZone: string): string {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(createdAtMs));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  // 用 ASCII 檔名：部分瀏覽器下載時會丟掉非 ASCII 檔名
  return `vocab-backup-${g('year')}${g('month')}${g('day')}-${g('hour')}${g('minute')}.json`;
}

/** 解析並驗證備份檔；不寫入任何資料 */
export async function parseBackup(text: string): Promise<{ backup: BackupFile; summary: BackupSummary }> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new DomainError('VALIDATION_ERROR', '這不是有效的備份檔（無法讀取 JSON）', 'file');
  }
  const b = raw as Partial<BackupFile>;
  if (b?.format !== BACKUP_FORMAT) throw new DomainError('VALIDATION_ERROR', '這不是本 App 的備份檔', 'file');
  if (typeof b.schema_version !== 'number' || b.schema_version < 1)
    throw new DomainError('VALIDATION_ERROR', '備份檔版本資訊錯誤', 'schema_version');
  if (b.schema_version > SCHEMA_VERSION)
    throw new DomainError(
      'VALIDATION_ERROR',
      '這個備份來自較新版本的 App，請先更新 App 再還原',
      'schema_version',
    );
  if (!b.tables || typeof b.tables !== 'object')
    throw new DomainError('VALIDATION_ERROR', '備份檔缺少資料', 'tables');
  for (const t of BACKUP_TABLES) {
    if (TABLES_SINCE[t] > b.schema_version) continue; // 較舊版本的備份沒有這張表
    if (!Array.isArray(b.tables[t]))
      throw new DomainError('VALIDATION_ERROR', `備份檔缺少資料表 ${t}`, 'tables');
  }
  const expected = await sha256Hex(body(b as BackupFile));
  if (expected !== b.checksum)
    throw new DomainError('VALIDATION_ERROR', '備份檔內容不完整或被修改過（檢查碼不符）', 'checksum');
  // 驗證檢查碼之後才補上舊版沒有的表（視為空表）
  for (const t of BACKUP_TABLES) if (!Array.isArray(b.tables[t])) b.tables[t] = [];

  const backup = b as BackupFile;
  const counts = Object.fromEntries(BACKUP_TABLES.map((t) => [t, backup.tables[t].length])) as Record<
    BackupTable,
    number
  >;
  const user_words = (backup.tables.lexemes as { source_type?: string }[]).filter(
    (l) => l.source_type !== 'builtin',
  ).length;
  return {
    backup,
    summary: {
      created_at: backup.created_at,
      app_version: backup.app_version,
      schema_version: backup.schema_version,
      counts,
      user_words,
    },
  };
}

async function replaceAll(
  db: VocabDb,
  backup: BackupFile,
  snapshotText: string | null,
  clock: Clock,
): Promise<void> {
  await db.transaction('rw', [...BACKUP_TABLES.map((t) => db.table(t)), db.snapshots], async () => {
    if (snapshotText !== null) {
      await db.snapshots.clear(); // 只保留最近一份
      await db.snapshots.add({
        id: newId(),
        created_at: toUtcIso(clock.now()),
        reason: 'before_restore',
        data: snapshotText,
      });
    }
    for (const t of BACKUP_TABLES) {
      await db.table(t).clear();
      await db.table(t).bulkAdd(backup.tables[t]);
    }
  });
  await applySeed(db, clock); // 備份若來自較舊的內建字庫版本，補上新版
}

/** 取代全部資料。取代前自動保存目前狀態為快照，可用 undoRestore 復原一次。 */
export async function restoreBackup(
  db: VocabDb,
  clock: Clock,
  backup: BackupFile,
  appVersion: string,
): Promise<void> {
  const snapshot = JSON.stringify(await buildBackup(db, clock, appVersion));
  await replaceAll(db, backup, snapshot, clock);
  await setMeta(db, 'restored_at', toUtcIso(clock.now()));
  // 還原後的內容本身就存在這個備份檔裡：視為在備份時間點已備份
  await setMeta(db, 'last_backup_at', backup.created_at);
  await setMeta(db, 'attempts_since_backup', 0);
}

export async function latestSnapshot(db: VocabDb): Promise<{ created_at: string } | null> {
  const s = await db.snapshots.orderBy('created_at').last();
  return s ? { created_at: s.created_at } : null;
}

export async function undoRestore(db: VocabDb, clock: Clock): Promise<void> {
  const s = await db.snapshots.orderBy('created_at').last();
  if (!s) throw new DomainError('VALIDATION_ERROR', '沒有可以復原的資料', 'snapshot');
  const { backup } = await parseBackup(s.data);
  await replaceAll(db, backup, null, clock);
  await db.snapshots.clear();
}

/** 清除本機全部資料（5.6 資料刪除），之後重新建立內建測試字庫 */
export async function clearAllData(db: VocabDb, clock: Clock): Promise<void> {
  await db.transaction('rw', [...BACKUP_TABLES.map((t) => db.table(t)), db.snapshots], async () => {
    for (const t of BACKUP_TABLES) await db.table(t).clear();
    await db.snapshots.clear();
  });
  await applySeed(db, clock);
}

// ---------- 備份提醒 ----------

export async function markBackedUp(db: VocabDb, clock: Clock): Promise<void> {
  await setMeta(db, 'last_backup_at', toUtcIso(clock.now()));
  await setMeta(db, 'attempts_since_backup', 0);
}

/** M2 起每次有效作答呼叫一次 */
export async function countAttemptForBackup(db: VocabDb, n = 1): Promise<void> {
  const cur = (await getMeta<number>(db, 'attempts_since_backup')) ?? 0;
  await setMeta(db, 'attempts_since_backup', cur + n);
}

export interface ReminderInput {
  now: number;
  last_backup_at: string | null;
  attempts_since: number;
  has_user_data: boolean;
  /** 從未備份時，從第一次產生資料（第一次作答或建立自訂字庫）起算天數 */
  first_use_at?: string | null;
  remind_days: number;
  remind_attempts: number;
}

export interface ReminderState {
  due: boolean;
  reason: 'never' | 'days' | 'attempts' | null;
  days_since: number | null;
}

const DAY = 86_400_000;

/** 純函式：是否該提醒備份 */
export function backupReminder(i: ReminderInput): ReminderState {
  const days_since = i.last_backup_at ? Math.floor((i.now - Date.parse(i.last_backup_at)) / DAY) : null;
  if (!i.has_user_data) return { due: false, reason: null, days_since };
  if (days_since === null) {
    // 從未備份：同樣等到滿天數或滿題數才提醒，不在第一次使用就跳出來
    const first = i.first_use_at ? Date.parse(i.first_use_at) : i.now;
    const due = i.attempts_since >= i.remind_attempts || Math.floor((i.now - first) / DAY) >= i.remind_days;
    return due ? { due: true, reason: 'never', days_since } : { due: false, reason: null, days_since };
  }
  if (i.attempts_since >= i.remind_attempts) return { due: true, reason: 'attempts', days_since };
  if (days_since >= i.remind_days) return { due: true, reason: 'days', days_since };
  return { due: false, reason: null, days_since };
}

/** 有沒有值得備份的使用者資料（自訂字庫、自訂詞條／字義、作答） */
export async function hasUserData(db: VocabDb): Promise<boolean> {
  if ((await db.wordbooks.where('type').notEqual('builtin').count()) > 0) return true;
  if ((await db.senses.filter((s) => s.source_type !== 'builtin').count()) > 0) return true;
  return ((await getMeta<number>(db, 'attempts_since_backup')) ?? 0) > 0;
}

/** 第一次產生使用者資料的時間：最早的作答或最早建立的自訂字庫 */
async function firstUseAt(db: VocabDb): Promise<string | null> {
  const a = (await db.attempts.orderBy('answered_at').first())?.answered_at ?? null;
  const books = await db.wordbooks.where('type').notEqual('builtin').toArray();
  const times = [a, ...books.map((b) => b.created_at)].filter((t): t is string => !!t).sort();
  return times[0] ?? null;
}

export async function reminderState(
  db: VocabDb,
  clock: Clock,
  remind: { days: number; attempts: number },
): Promise<ReminderState & { last_backup_at: string | null; attempts_since: number }> {
  const last_backup_at = (await getMeta<string>(db, 'last_backup_at')) ?? null;
  const attempts_since = (await getMeta<number>(db, 'attempts_since_backup')) ?? 0;
  const st = backupReminder({
    now: clock.now(),
    last_backup_at,
    attempts_since,
    has_user_data: await hasUserData(db),
    first_use_at: last_backup_at ? null : await firstUseAt(db),
    remind_days: remind.days,
    remind_attempts: remind.attempts,
  });
  return { ...st, last_backup_at, attempts_since };
}

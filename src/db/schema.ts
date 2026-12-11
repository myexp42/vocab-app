import Dexie, { type Table } from 'dexie';
import type {
  Example,
  ImportJob,
  ImportRowResult,
  Lexeme,
  Sense,
  Wordbook,
  WordbookEntry,
} from '../domain/catalog';
import type { Attempt, ModeProgress, OverallProgress, Session, SessionItem } from '../domain/learning';
import type { Favorite, FavoriteCollection, FavoriteMembership } from '../domain/favorites';

// IndexedDB schema（DATA-01 / DATA-05）。
// 規則：每次改 schema 都要「新增」一個 this.version(n)，不得修改舊版本定義；
// 需要轉換資料時在新版本加 .upgrade()。回滾策略見 docs/migrations.md。

export const SCHEMA_VERSION = 4;

export interface KV<T = unknown> {
  key: string;
  value: T;
}

export interface Snapshot {
  id: string;
  created_at: string;
  reason: 'before_restore';
  data: string; // 備份 JSON 全文
}

export class VocabDb extends Dexie {
  settings!: Table<KV, string>;
  meta!: Table<KV, string>;
  wordbooks!: Table<Wordbook, string>;
  lexemes!: Table<Lexeme, string>;
  senses!: Table<Sense, string>;
  examples!: Table<Example, string>;
  entries!: Table<WordbookEntry, string>;
  import_jobs!: Table<ImportJob, string>;
  import_rows!: Table<ImportRowResult, string>;
  snapshots!: Table<Snapshot, string>;
  sessions!: Table<Session, string>;
  session_items!: Table<SessionItem, string>;
  attempts!: Table<Attempt, string>;
  mode_progress!: Table<ModeProgress, string>;
  overall_progress!: Table<OverallProgress, string>;
  favorites!: Table<Favorite, string>;
  favorite_collections!: Table<FavoriteCollection, string>;
  favorite_memberships!: Table<FavoriteMembership, [string, string]>;

  constructor(name = 'vocab-memory') {
    super(name);
    this.version(1).stores({
      settings: 'key',
      meta: 'key',
      wordbooks: 'id, type, sort_order',
      lexemes: 'id, &normalized_key',
      senses: 'id, lexeme_id, overrides_sense_id',
      examples: 'id, sense_id',
      entries: 'id, wordbook_id, lexeme_id, &[wordbook_id+lexeme_id], *tags',
      import_jobs: 'id, created_at',
      import_rows: 'id, job_id',
      snapshots: 'id, created_at',
    });
    // v2（M2）：學習核心。只新增資料表，不轉換既有資料。
    this.version(2).stores({
      sessions: 'id, status, started_at',
      session_items: 'id, session_id, [session_id+position], lexeme_id',
      attempts: 'id, &idempotency_key, session_id, session_item_id, lexeme_id, answered_at, local_day',
      mode_progress: 'id, lexeme_id, mode',
    });
    // v3（M3）：整體掌握度／階段快取。只新增資料表；內容由 ProgressService.ensureFresh() 重算。
    this.version(3).stores({
      overall_progress: 'id, auto_stage, due_at',
    });
    // v4（M4）：收藏、收藏分類、分類成員（多對多）。只新增資料表。
    this.version(4).stores({
      favorites: 'lexeme_id, created_at',
      favorite_collections: 'id, sort_order',
      favorite_memberships: '[collection_id+lexeme_id], collection_id, lexeme_id',
    });
  }
}

/** 會被備份／還原的表（snapshots 不含在內） */
export const BACKUP_TABLES = [
  'settings',
  'meta',
  'wordbooks',
  'lexemes',
  'senses',
  'examples',
  'entries',
  'import_jobs',
  'import_rows',
  'sessions',
  'session_items',
  'attempts',
  'mode_progress',
  'overall_progress',
  'favorites',
  'favorite_collections',
  'favorite_memberships',
] as const;
export type BackupTable = (typeof BACKUP_TABLES)[number];

/** 各 schema 版本的備份檔必須包含哪些表（較舊的備份缺少新表時視為空表） */
export const TABLES_SINCE: Record<BackupTable, number> = {
  settings: 1,
  meta: 1,
  wordbooks: 1,
  lexemes: 1,
  senses: 1,
  examples: 1,
  entries: 1,
  import_jobs: 1,
  import_rows: 1,
  sessions: 2,
  session_items: 2,
  attempts: 2,
  mode_progress: 2,
  overall_progress: 3,
  favorites: 4,
  favorite_collections: 4,
  favorite_memberships: 4,
};

let instance: VocabDb | null = null;
export function getDb(): VocabDb {
  if (!instance) instance = new VocabDb();
  return instance;
}

export async function getMeta<T>(db: VocabDb, key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}
export async function setMeta(db: VocabDb, key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

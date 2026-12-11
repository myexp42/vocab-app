// 集中設定（NFR-007）。可被使用者覆寫的值放在 settings；這裡是預設值與系統上限。
import type { DuplicateStrategy } from '../domain/catalog';
import type { SessionConfig } from '../domain/learning';
import type { Level, Mode } from '../domain/enums';

export const DEFAULT_SETTINGS = {
  daily_new: 20, // 4.2 建議預設
  daily_review_cap: 50,
  order: 'random' as 'original' | 'random' | 'easy_first', // 5.6 學習順序（需求方指定預設隨機）
  arrangement: 'review_first' as 'review_first' | 'new_first' | 'mixed', // 5.6 每日安排
  mix_review: 2, // 混合比例 複習:新字 = 2:1
  mix_new: 1,
  auto_play_audio: true,
  show_phonetic: true,
  hint_policy: 'ask' as 'ask' | 'allow' | 'off', // ask = 使用前先說明會降低增幅
  /** 字母排列（ADR-009）：多放幾個干擾字母、填滿自動判對錯或按「送出」 */
  tiles_extra_letters: 0 as 0 | 2,
  tiles_judge: 'auto' as 'auto' | 'submit',
  feedback_dwell_ms: 0, // 0 = 手動按下一題
  timezone: '', // 空字串 = 使用裝置時區
  backup_remind_days: 30, // 需求方指定：30 天或 500 題，先到先提醒
  backup_remind_attempts: 500,
  active_wordbook_ids: [] as string[],
  onboarded: false,
  /** 上次開始練習的設定（FR-HOME-002：下次沿用） */
  last_session: null as SessionConfig | null,
  /** 字庫列表是否顯示已封存 */
  show_archived_books: false,
  /** Excel 匯入：重複處理方式與是否只匯入有效列（上次選的） */
  import_duplicate_strategy: 'skip' as DuplicateStrategy,
  import_only_valid: true,
  /** 複習中心（M4）：上次看的分頁、錯題本篩選、收藏分類（記住使用者的選擇） */
  review_tab: 'errors' as 'errors' | 'favorites',
  error_filter: {
    status: 'open' as 'open' | 'improved' | 'all',
    mode: 'all' as Mode | 'all',
    level: 'all' as Level | 'all',
    since_days: null as number | null,
    min_count: 1,
  },
  favorite_collection: null as string | null,
  /** 統計（M5）：趨勢的區間與指標 */
  stats_granularity: 'day' as 'day' | 'week' | 'month',
  stats_metric: 'attempts' as 'attempts' | 'words' | 'minutes',
};
export type Settings = typeof DEFAULT_SETTINGS;

export const IMPORT_LIMITS = {
  max_file_bytes: 5 * 1024 * 1024,
  max_rows: 5000,
  max_cell_chars: 500,
};

export const BACKUP_FORMAT = 'vocab-memory-backup';

/** 複習中心「練習這些字」一次最多幾個字 */
export const FOCUS_SESSION_MAX = 30;

/** 12 統計：資料不足門檻、閒置上限、趨勢區間數、常錯 Top N */
export const STATS = {
  min_samples: 5,
  idle_cap_ms: 5 * 60_000,
  trend_buckets: { day: 14, week: 8, month: 6 } as Record<'day' | 'week' | 'month', number>,
  top_errors: 10,
};

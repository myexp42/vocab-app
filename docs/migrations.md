# 資料庫 schema 與遷移（DATA-05）

資料存在裝置的 IndexedDB（資料庫名稱 `vocab-memory`），以 Dexie 管理版本。定義在 `src/db/schema.ts`。

## 規則

1. 每次變更 schema 都**新增**一個 `this.version(n)`，不得修改已發布的版本定義。
2. 需要轉換資料時，在新版本加 `.upgrade(tx => …)`，並補整合測試（舊版資料 → 開新版 → 檢查轉換結果）。
3. `SCHEMA_VERSION`（備份檔的 schema 版本）與最新 Dexie 版本號同步。
4. 新增設定項目不需要遷移：設定讀取時會與預設值合併。

## 版本紀錄

| 版本 | App 版本 | 內容 |
|---|---|---|
| 1 | 0.1.0-m1 | settings、meta、wordbooks、lexemes（normalized_key 唯一）、senses、examples、entries（[wordbook_id+lexeme_id] 唯一）、import_jobs、import_rows、snapshots |
| 2 | 0.2.0-m2 | 新增 sessions、session_items、attempts（idempotency_key 唯一，只新增不修改）、mode_progress。只加表，不轉換既有資料；M1 的備份檔（schema 1）仍可還原，缺少的新表視為空表 |
| 3 | 0.3.0-m3 | 新增 overall_progress（整體掌握度、自動／手動階段、最早到期日；衍生快取）。只加表；內容由 `ProgressService.ensureFresh()` 依演算法版本重算，並補上 M2 熟悉度缺少的到期日（最後作答 + 1 天）。schema 1、2 的備份檔仍可還原，還原後自動重算 |
| 4 | 0.4.0-m4 | 新增 favorites（以 lexeme_id 為主鍵，唯一收藏狀態）、favorite_collections、favorite_memberships（[collection_id+lexeme_id]）。只加表；schema 1～3 的備份檔仍可還原，缺少的表視為空表 |

## 回滾

IndexedDB 無法把資料庫版本往回降：舊版 App 開啟較新版本的資料庫會失敗。所以回滾的方式是：

1. 升級前，在設定頁按「備份」產生備份檔（新版若有 schema 變更，發布說明會提醒先備份）。
2. 部署舊版 App。
3. 在設定頁「清除本機所有資料」後，用升級前的備份檔還原。

備份檔帶有 `schema_version`。較新版本產生的備份不能還原到較舊的 App，App 會拒絕並提示先更新。

## 不需遷移的擴充

- 0.6.x：題型列舉多了 `tiles`（字母排列，ADR-009）；提示類型多了 `audio`（拼字聽發音）。都是既有欄位的新值，資料表不變。
- 0.6.x：設定多了 `tiles_extra_letters`、`tiles_judge`；備份提醒預設改為 30 天或 500 題。讀取舊設定時自動補預設值；已存過的門檻不會被改。

## 內建字庫（種子）

內建字庫資料在 `src/db/seed-data/`，版本記在 `meta.seed_version`。版本號改變時，App 啟動會補上新的內建資料（以 normalized_key 共用詞條，不會重複；同詞性同中文的字義不重複）。

| 版本 | App 版本 | 內容 |
|---|---|---|
| 1 | 0.1.0-m1 | 測試種子：國小／國中／高中（測試）各約 10 字 |
| 2 | 0.6.0-m6 | 正式字庫：教育部國中小基本 1,200 字、國中進階 800 字；大考中心高中參考詞彙第 1～6 級。共 8 本、約 6,300 字。移除版本 1 的三本測試字庫（`retired_book_ids`）；學習紀錄、收藏跟著單字保留；沒有紀錄也沒收藏的測試單字清掉；設定中選的測試字庫改成國中小基本字彙 |

自動測試（Vitest、E2E）固定用測試種子（Vitest 的 mode 是 test；E2E 由 `npm run build:e2e` 以 `--mode e2e` 建置），正式資料由 `tests/integration/official-seed.test.ts` 檢查。

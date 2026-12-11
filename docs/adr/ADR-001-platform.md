# ADR-001：平台與技術棧

- 狀態：已採用（2026-12-09，需求方確認）
- 對應：規格書 V2.0 第 15.2 節技術決策閘門、D-01、OPEN-01／02／03／04

## 1. 決策

| 項目 | 決定 | 來源 |
|---|---|---|
| 平台 | **純前端離線 PWA**（無伺服器），部署在 GitHub Pages | 需求方確認：iPhone 安裝後須可離線使用 |
| 使用者 | 單一使用者、無登入；資料只存在該裝置 | 需求方：取代「背單字小卡」，給小朋友在 iPhone 使用 |
| 語言／框架 | TypeScript 5.9（strict）＋ React 19 ＋ Vite 8 | 規格 15.3 建議前端 |
| 資料儲存 | IndexedDB（M1 引入 Dexie 4：版本化 schema、交易、索引） | 取代 15.3 的 PostgreSQL／SQLite |
| 離線 | vite-plugin-pwa（Workbox generateSW）預先快取全部靜態檔 | — |
| 發音 | 瀏覽器 Web Speech API（iPhone 內建語音），以 adapter 包裝 | 離線下唯一可用的 TTS |
| AI 解釋 | **先做 adapter 介面＋失敗降級**，預設 provider = `none`；供應商之後再接 | 需求方確認 |
| 內建字庫 | **先只用小型測試種子**，明確標示「非正式課綱字庫」 | 需求方確認；規格 8.5 |
| 測試 | Vitest（單元／整合，IndexedDB 用 fake-indexeddb）＋ Playwright（Chromium 與 WebKit iPhone 14） | 規格 13.1 |
| 品質 | ESLint 9 ＋ typescript-eslint、Prettier、`tsc -b` | 規格 14.3 |
| CI／部署 | GitHub Actions：全部檢查通過後，main 分支自動部署 Pages | 規格 M0 出口 |

## 2. 與規格書原文的差異（實作假設）

規格書 15.3 的建議架構是前後端＋關聯式資料庫＋REST。本專案改為純前端，以下差異需求方已知悉：

1. **服務邊界改為程式內模組**：第 10 章的 CatalogService、ImportService、SessionService、AssessmentService、ProgressService、SchedulerService、ContentService、AnalyticsService 以 TypeScript 介面實作，方法名稱對應 10.2 的 API（例：`POST /sessions/{id}/attempts` → `SessionService.submitAttempt()`）。錯誤沿用 10.4 的 `code + field + message`（`DomainError`）。
2. **冪等**：Attempt 仍帶 `idempotency_key`，在 IndexedDB 建唯一索引；重送時回傳原結果（AC-005）。單機下主要防的是連點兩次與頁面重載重送。
3. **「完整離線」由範圍外改為範圍內**：規格 1.4 將完整離線列為非本版範圍；因本專案無伺服器，學習、排程、統計全部在裝置上完成，自然離線可用。**需要網路的只有 AI 解釋。**
4. **發音**：規格 15.3 把瀏覽器 TTS 列為非正式 fallback；離線下它是唯一來源。找不到英文語音或語音引擎失敗時，視為 `AUDIO_UNAVAILABLE`，聽力題記為 `technical_skip`，不影響熟悉度（AC-004）。「慢速」以語速 0.6 實作。
5. **帳號資料刪除**（5.6、11.1）改為「清除本機所有資料」，執行前二次確認；完整匯出（NFR-009）為 JSON 檔，可再匯入還原。
6. **匯入原始檔**（11.1）只在記憶體中解析，從不寫入儲存，自然符合「24 小時內刪除」。
7. **時區**：預設取裝置時區，可在設定中更改；時間一律存 UTC ISO（NFR-006）。

## 3. 考慮過的替代方案

| 方案 | 不選的原因 |
|---|---|
| 前後端＋資料庫（規格 15.3 原建議） | 手機每次使用都要連網，與「安裝後離線可用」衝突；還需要一台長期維運的對外 HTTPS 伺服器 |
| 前端離線＋只為 AI 架小型伺服器 | 可行，但 AI 供應商與機器都還沒決定；介面先做好，之後可以直接接上（見 §5） |
| 原生 iOS App（Swift） | 需要 Mac＋Xcode；免費帳號簽章 7 天失效 |
| 沿用「背單字小卡」的單一 HTML | 規格要求的資料模型、測試與 migration 規模不適合單檔 |

## 4. 版本與執行需求

- Node.js 22 LTS、npm 10；套件版本見 `package-lock.json`（已鎖版）。
- @playwright/test 固定在 1.63.0（與開發環境已安裝的瀏覽器版本一致）；CI 會自行安裝 Chromium 與 WebKit。
- 執行期依賴只有 react、react-dom（M1 起加 dexie）。`npm audit --omit=dev`：0 個漏洞。開發依賴有 2 個 moderate（glob／minimatch，來自 workbox-build，只在建置時使用），等上游更新。

## 5. 未決事項（沿用規格附錄 D，更新狀態）

| ID | 狀態 | 說明 |
|---|---|---|
| OPEN-01 平台 | **已決定** | 本 ADR |
| OPEN-02 登入／多裝置 | **已決定** | 單一使用者、無同步；資料搬移靠匯出／匯入 |
| OPEN-03 正式字庫來源 | 未決 | 先用測試種子。教育部課綱附錄五基本 1,200 字（中文解釋已撰寫，但缺詞性、例句、音標）待需求方核准後再補齊匯入 |
| OPEN-04 AI／TTS 供應商 | 部分決定 | TTS = Web Speech。AI 供應商、金鑰存放（手機或代轉伺服器）、費用未決 |
| OPEN-05 刪除與備份政策 | 部分決定 | 單機：清除本機資料＋JSON 匯出 |
| OPEN-06（新增） | 未決 | 「背單字小卡」的學習紀錄要不要搬進新系統。若兩者放在同一個 github.io 網域，可以直接讀取舊資料轉換 |
| ADR-002（待寫，M1） | 未決 | Excel .xlsx 解析套件選擇（候選：read-excel-file、SheetJS）；比較授權、大小、維護狀態後在 M1 決定 |

## 6. 風險

| 風險 | 影響 | 處理 |
|---|---|---|
| iOS 清除網站資料 | 學習紀錄遺失 | 加入主畫面的 PWA 不受 Safari 7 天清除規則影響；仍呼叫 `navigator.storage.persist()`，並在設定頁提示定期匯出 |
| 刪除主畫面圖示 | 資料一併刪除 | 設定頁與首次使用說明中明示 |
| WebKit 差異 | 功能在 iPhone 上異常 | CI 跑 WebKit（iPhone 14 設定）E2E；每個里程碑請需求方實機驗收 |
| 開發環境無 WebKit | 本機只能驗證 Chromium | WebKit 交由 CI 驗證，回報時標明 |

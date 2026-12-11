# 英文單字記憶系統

依《英文單字記憶系統｜Claude 專用完整開發規格書 V2.0》實作的純前端離線 PWA。iPhone 用 Safari 加入主畫面後，不連網也能使用。

- 技術決策：[docs/adr/ADR-001-platform.md](docs/adr/ADR-001-platform.md)
- 需求追蹤矩陣：[docs/traceability.md](docs/traceability.md)
- Excel 匯入套件：[docs/adr/ADR-002-excel.md](docs/adr/ADR-002-excel.md)
- 學習模式與評分細節：[docs/adr/ADR-003-learning-rules.md](docs/adr/ADR-003-learning-rules.md)
- 模式調整（拿掉主觀模式、四選一分方向）：[docs/adr/ADR-004-modes-scope.md](docs/adr/ADR-004-modes-scope.md)
- 資料庫遷移與回滾：[docs/migrations.md](docs/migrations.md)
- 里程碑：[docs/milestones.md](docs/milestones.md)
- Excel 匯入範本：[docs/import-template.xlsx](docs/import-template.xlsx)
- 發布與回滾：[docs/release.md](docs/release.md)
- 內建字庫決定：[docs/adr/ADR-008-builtin-wordlists.md](docs/adr/ADR-008-builtin-wordlists.md)
- 內建字庫的產生方式：[scripts/official-seed/README.md](scripts/official-seed/README.md)

目前版本：**M6（發布）**。內建教育部國中小 2,000 字與大考中心高中參考詞彙（6 級），共 8 本、約 6,300 字（中文由 Claude 補寫，未經人工校對）。可以管理字庫、匯入 Excel、用四種題型練習（四選一：英選中、四選一：中選英、拼字、聽力）、暫停續學、備份與還原；首頁有「今日任務」與「快速開始」；「複習」分頁有錯題本與收藏；「統計」分頁顯示學習量、字庫進度、各題型分數與常錯的字。AI 解釋依需求方決定暫不提供。設計決定見 `docs/adr/`。

每個里程碑會先發布成 Claude 上的預覽頁給你試用。預覽頁不能離線，也不能用分享選單存檔（會改用「複製內容」），這兩項要放上 GitHub 安裝到 iPhone 才能驗證。

## 一、只想放上網、裝到 iPhone（不需要在電腦裝任何東西）

GitHub 會自動幫你建置與部署。

1. 註冊並登入 https://github.com 。
2. 右上角「+」→ New repository：名稱例如 `vocab`，選 **Public**，按 Create repository。
3. 點「uploading an existing file」上傳檔案。GitHub 網頁一次最多 100 個檔案，所以**分兩次**：
   - 第一次：把 `src` 資料夾拖進去，按 Commit changes。
   - 第二次：再按 Add file → Upload files，把 `docs`、`public`、`tests`、`scripts` 四個資料夾和根目錄的所有檔案（`package.json`、`package-lock.json`、`index.html`、`vite.config.ts`、`tsconfig*.json`、`.gitignore` 等）一起拖進去，按 Commit changes。
   - **不要**上傳 `_github`、`字表來源`、`node_modules`、`dist`、`dist-e2e`（如果有的話）。`字表來源` 是官方字表原檔，著作權屬原單位，不要公開放上網。
   - `.gitignore` 這類以點開頭的檔案在 Windows 預設可能看不到，請在檔案總管「檢視」勾選「隱藏的項目」再一起拖。
   - 補上自動部署設定檔：在 repository 頁面按 Add file → Create new file，檔名欄輸入 `.github/workflows/ci.yml`（打到 `/` 時會自動變成資料夾），內容貼上本資料夾 `_github/workflows/ci.yml` 的全部文字，按 Commit changes。
     （`_github` 是因為 Claude 無法直接在你電腦建立 `.github` 資料夾而用的暫存位置；用 git 的話，直接把它改名為 `.github` 即可。）
4. repository 的 Settings → Pages → Build and deployment → Source 選 **GitHub Actions**。
5. 到 Actions 分頁，點最新一筆 CI，按 Re-run all jobs（第一次上傳時 Pages 還沒啟用，所以要重跑）。全部打勾後，網址是 `https://你的帳號.github.io/vocab/`。
6. iPhone 用 Safari 開網址 → 分享 → 加入主畫面 → 連網狀態下從圖示開一次。之後可離線。

更新：上傳覆蓋檔案後會自動重新部署；iPhone 連網時開 App 一次就會更新。發生問題要退回上一版，見 [docs/release.md](docs/release.md)。

## 二、在電腦上開發（需要 Node.js 22）

```bash
npm ci                 # 安裝套件（依 package-lock.json）
npm run dev            # 開發伺服器 http://localhost:5173
npm run typecheck      # 型別檢查
npm run lint           # ESLint
npm run format:check   # Prettier
npm test               # 單元與整合測試（Vitest）
npm run test:perf      # 效能測試（單獨執行）
npm run build          # 建置到 dist/
npm run build:e2e      # E2E 用建置（內建字庫改用測試種子，單字固定）
npx playwright install chromium webkit   # 第一次跑 E2E 前
npm run test:e2e       # E2E（Chromium＋WebKit iPhone 14，會自動啟動 preview）
npm run ci             # 以上全部依序執行
```

環境變數：複製 `.env.example` 為 `.env.local`。前端環境變數會被打包進網頁，**不要放任何金鑰**。

## 三、資料

- 所有資料存在裝置的 IndexedDB。刪除主畫面圖示會一起刪除資料。
- **換手機**：舊手機「設定 → 備份」，用分享選單存到 iCloud 雲碟（或 AirDrop、LINE）；新手機安裝 App 後「設定 → 從備份檔還原」。還原前會自動保留一份目前資料，可復原一次。
- 首頁會在超過 7 天或作答超過 200 題沒備份時提醒（可在設定修改）。
- schema 變更與回滾方式見 docs/migrations.md。
- 內建字庫出處：教育部十二年國教英語文課綱附錄五參考字彙表（2,000 字）；財團法人大學入學考試中心基金會《高中英文參考詞彙表》（111 學年度起適用，著作權屬大考中心，僅供非營利使用）。中文意思與詞性由 Claude 補寫，未經人工校對，發現錯誤可在 App 的「字庫」修改。

## 四、目錄

```
src/
  app/        導覽、版面、全域狀態（AppContext）
  ui/         各頁面：首頁、學習、字庫、匯入、複習中心、統計、設定與備份
  services/   字庫、匯入、學習（作答、評分、排程）、進度、收藏、錯題、統計、設定、備份
  db/         IndexedDB schema（Dexie）、內建字庫寫入；seed-data/ 正式字庫與測試種子
  algorithms/ 正規化、評分、掌握度與階段、排程、錯題判定、拼字差異、干擾選項
  domain/     列舉值、實體型別、詞性解析
  config/     預設設定、系統上限、演算法參數（含版本）
  lib/        時鐘、亂數、id、分享／下載、發音（TTS）、穩定 JSON 與 SHA-256
  pwa.ts      service worker 註冊
tests/
  unit/         Vitest 純函式
  integration/  Vitest＋fake-indexeddb（服務與資料庫）
  e2e/          Playwright（用測試種子建置）
  perf/         效能測試
  fixtures/     測試用 Excel
docs/         ADR、追蹤矩陣、里程碑、發布說明
scripts/official-seed/  正式內建字庫的產生腳本與中文資料
.github/workflows/ci.yml   檢查 → main 分支部署 GitHub Pages
```

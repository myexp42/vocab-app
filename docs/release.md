# 發布、更新與回滾（M6）

## 發布

- 推到 `main`（或用 GitHub 網頁上傳到 `main`）→ GitHub Actions 的 CI 跑：型別、lint、格式、單元／整合測試、效能測試、建置、E2E（Chromium＋WebKit iPhone 14）。
- 全部通過才會執行 `deploy` 工作，把 `dist/` 部署到 GitHub Pages（`https://帳號.github.io/repository名稱/`）。測試沒過就不會部署，線上維持上一版。
- 第一次設定步驟見 README「一、只想放上網、裝到 iPhone」。

## iPhone 上的更新

- App 用 service worker 離線快取（vite-plugin-pwa，`registerType: autoUpdate`）。iPhone 連網開啟 App 時會下載新版，下次開啟生效。
- 資料存在手機的 IndexedDB，更新 App 不會清掉。資料庫版本升級（目前 schema 4）只新增資料表，舊資料保留。
- 內建字庫有自己的版本（`seed_version`，目前 2）。升級時：
  - 新字庫寫入，舊的測試字庫（國小／國中／高中（測試））移除；
  - 學習紀錄跟著單字走，同一個字（例如 apple）的熟悉度、錯題、收藏都保留；
  - 沒有學習紀錄、也沒收藏的舊測試單字一併清掉；
  - 設定裡選的舊測試字庫會換成「國中小基本字彙」。

## 回滾（退回上一版）

1. GitHub repository → Actions → 左邊選 CI → 找到上一次成功的執行 → 右上角 Re-run all jobs。這會用當時的程式重新部署。
   - 或在 Code 頁把有問題的檔案改回去（History → 舊版本 → 複製內容貼回），提交後自動重新部署。
2. iPhone 連網開一次 App 就會換回舊版。
3. **資料庫不會自動降版**：若新版升級了資料庫結構，舊版程式打不開新結構的資料。這時請在新版先「設定 → 備份」，退回舊版後清除資料再「從備份檔還原」（備份檔可跨版本還原，見 docs/migrations.md）。M6 沒有變更資料庫結構（仍是 schema 4），退回 M5 不受影響。

## 從零重建

```bash
npm ci
npm run ci        # 全部檢查、建置、E2E
```

內建字庫資料已在 `src/db/seed-data/official.ts`，不需要重新產生；要改中文見 scripts/official-seed/README.md。

## 安全與隱私

- 純前端，沒有伺服器、帳號、對外連線；資料只在手機上。
- 沒有加 Content-Security-Policy：Claude 預覽環境會注入自己的腳本，加了可能讓預覽失效；GitHub Pages 版本若要加，可在 `index.html` 放 `<meta http-equiv="Content-Security-Policy">`，需要時再評估。
- `npm audit`：正式執行的套件 0 個漏洞；開發工具（vite-plugin-pwa 的打包相依）有中度漏洞，只影響打包時，不進入 App。

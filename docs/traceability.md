# 需求追蹤矩陣（規格書 V2.0 附錄 C）

更新：2026-12-09（M2）。狀態：未開始／進行中／完成／部分（附說明）。
規格中沒有編號的段落，本矩陣自行編號（IMP、CNT、SET、FLOW、SES、MODE、ALG、DATA、UI、STAT），括號內為規格章節。
程式檔欄位為預定位置；實作後更新為實際檔案。

## 已確認決策 D-01～D-18

| 需求 ID | 內容 | 里程碑 | 主要落點 | 測試 ID | 狀態 |
|---|---|---|---|---|---|
| D-01 | 平台走決策閘門 | M0 | docs/adr/ADR-001-platform.md | — | 完成 |
| D-02 | 國小／國中／高中／自訂 | M1、M6 | src/db/seed、seed-data/official.ts、CatalogService | AC-001、IT-SEED | 完成（M6：教育部 2,000 字＋大考中心高中 6 級；中文由 Claude 補寫，ADR-008） |
| D-03 | 內建、Excel、手動新增 | M1 | CatalogService、ImportService | AC-007 | 完成（M1） |
| D-04 | 六種模式 | M2 | src/ui/modes/* | E2E-MODE-A～F | 變更（ADR-004：只開放四選一［英選中、中選英］、拼字、聽力） |
| D-05 | 間隔重複＋答錯加強 | M3 | src/algorithms/schedule.ts | UT-ALG-06、AC-011 | 完成（M3） |
| D-06 | 每日量自訂 | M1 | 設定 | UT-SET-01 | 完成（設定；排程使用在 M3） |
| D-07 | 完整統計 | M5 | src/services/analytics.ts | UT-STAT、IT-M5、E2E-M5 | 完成（M5，ADR-007） |
| D-08 | 發音、例句、AI | M4 | ContentService | AC-004、AC-012 | 部分（發音 adapter、例句完成；AI 依需求方決定延後，見 ADR-006） |
| D-09 | 原順序／隨機／由易到難 | M2 | SessionService | UT-SES-ORDER | 完成（M2） |
| D-10 | 單一／混合／同詞多模式 | M2–M3 | SessionService、MODE-G | UT-MIX、IT-M3、E2E-M3 | 完成（M3：今日任務為智慧混合） |
| D-11 | 自評＋系統判定 | M2 | AssessmentService | UT-ALG-02 | 變更（ADR-004：只剩系統判定） |
| D-12 | 答錯：答案、提示、重現、輪末 | M2–M3 | SessionService.advance | AC-002、UT-ALG-08 | 完成（M3） |
| D-13 | 同詞跨字庫共享熟悉度 | M1–M3 | normalized_key、mode_progress | AC-001 | 部分（資料層共用 lexeme 完成；進度表 M2／M3） |
| D-14 | 先複習／先新字／混合 | M3 | src/algorithms/schedule.ts arrange | UT-ALG-07、IT-M3 | 完成（M3） |
| D-15 | 收藏＋自訂分類 | M4 | FavoriteService | IT-M4、E2E-M4、AC-014 | 完成（M4） |
| D-16 | 隔幾題重現＋輪末 | M3 | schedule.ts、SessionService.advance | UT-ALG-08、IT-M3 | 完成（M3） |
| D-17 | 六維熟悉度 | M3 | src/algorithms/mastery.ts | UT-ALG-03／04、AC-008 | 完成（M3；依 ADR-004／005 只計開放的三種模式） |
| D-18 | 階段自動＋手動切換 | M3 | src/algorithms/mastery.ts、ProgressService | UT-ALG-05、AC-009 | 完成（M3） |

## 流程與功能需求

| 需求 ID | 內容 | 里程碑 | 主要落點 | 測試 ID | 狀態 |
|---|---|---|---|---|---|
| FLOW-001 (4.2) | 首次使用只問字庫、每日新字、每日複習上限；無字庫顯示空狀態 | M1 | src/ui/onboarding | E2E-FLOW-01 | 完成（M1） |
| FLOW-002 (4.3) | 每日主流程與三種順序；任務量大於可用數時說明差額 | M3 | ProgressService.todayPlan、首頁今日任務 | UT-ALG-07、IT-M3、E2E-M3 | 完成（M3） |
| FLOW-003 (4.4) | 每題即存；暫停保留游標、佇列、seed、提示、計時 | M2 | SessionService | AC-006 | 完成（M2） |
| FLOW-004 (4.4) | 跨日續學不重複計入新一天目標 | M2 | SessionService | AC-006 | 部分（session 與作答各自記錄當地日期；每日目標計算在 M3） |
| FR-HOME-001 | 首頁今日新字／待複習／已完成／連續天數／完成率 | M3 | src/ui/Home.tsx TodayCard | E2E-M3 | 完成（M3，提前） |
| FR-HOME-002 | 快速開始沿用上次設定 | M5 | src/ui/Home.tsx QuickStart | E2E-M5 | 完成（M5：首頁快速開始） |
| FR-HOME-003 | 計數皆由實際資料計算，無資料顯示 0／空狀態 | M3 | ProgressService.todayPlan | E2E-M3 | 完成（今日任務；統計頁 M5） |
| FR-HOME-004 | 今日完成率口徑，分母 0 顯示「尚未設定」 | M3 | ProgressService.todayPlan | IT-M3、E2E-M3 | 完成（口徑見 ADR-005 第 7 點） |
| FR-HOME-005 | 連續天數依使用者時區自然日 | M3 | ProgressService.streak | UT-CLOCK、IT-M3 | 完成（M3） |
| FR-WORD-001 | 內建程度字庫＋多個自訂字庫 | M1 | CatalogService | UT-CAT-01 | 完成（內建為測試種子） |
| FR-WORD-002 | 自訂詞條增改封存刪；內建唯讀可覆寫 | M1 | CatalogService | UT-CAT-02 | 完成（M1） |
| FR-WORD-003 | 詞條必填欄位 | M1 | src/domain/catalog.ts | UT-CAT-03 | 完成（M1） |
| FR-WORD-004 | normalized_key 規則 | M1 | src/algorithms/normalize.ts | UT-NORM-* | 完成（M1） |
| FR-WORD-005 | 同 key 共用進度，字義與關聯不合併 | M1 | CatalogService | AC-001 | 部分（資料層完成；進度共用 M2／M3） |
| FR-WORD-006 (P1) | 標籤篩選、批次加入 | M1 | CatalogService | UT-CAT-06 | 部分（可輸入標籤；篩選與批次延到 M4，P1） |
| FR-WORD-007 | 刪字庫只刪關聯 | M1 | CatalogService | UT-CAT-07 | 完成（M1） |
| IMP-001 (5.3) | 上傳→對應→預覽→確認→寫入→報告 | M1 | ImportService、src/ui/import | E2E-IMP-01 | 完成（M1） |
| IMP-002 | 欄位規則（附錄 B 範本） | M1 | ImportService | UT-IMP-02 | 完成（M1） |
| IMP-003 | 只支援 .xlsx；大小／列數上限可設定 | M1 | ImportService | UT-IMP-03 | 完成（ADR-002；上限 5 MB、5000 列） |
| IMP-004 | 逐列錯誤報告 | M1 | ImportService | AC-007 | 完成（M1，含 CSV 錯誤清單） |
| IMP-005 | 重複策略：略過／新字義／補齊，禁止無提示覆蓋 | M1 | ImportService | AC-007 | 完成（M1） |
| IMP-006 | 交易化；可選只匯入有效列 | M1 | ImportService | AC-007 | 完成（M1） |
| FR-FAV-001 | 唯一收藏狀態＋多分類 | M4 | src/services/favorites.ts | IT-M4 | 完成（M4） |
| FR-FAV-002 | 分類管理；刪分類不取消收藏 | M4 | src/services/favorites.ts、CollectionManager | IT-M4、E2E-M4 | 完成（M4） |
| FR-ERR-001 | 首次錯誤／自評不會加入錯題本 | M4 | src/algorithms/errorbook.ts | UT-ERR、IT-M4 | 完成（M4；由作答紀錄推導，見 ADR-006） |
| FR-ERR-002 | 連 3 次無提示正確＋14 天無錯 → 已改善 | M4 | src/algorithms/errorbook.ts | UT-ERR、IT-M4 | 完成（M4） |
| FR-ERR-003 | 錯題本篩選 | M4 | src/ui/Review.tsx、ReviewService | IT-M4、E2E-M4 | 完成（M4；篩選會記住） |
| CNT-001 (5.5) | 發音手動播放、正常／慢速、失敗可重試 | M4 | src/lib/tts.ts | IT-M4 | 完成（M4：TtsProvider 可抽換；iPhone 實機待驗） |
| CNT-002 | 音標只顯示來源資料，不猜測 | M1 | CatalogService | UT-CAT-03 | 完成（只存來源音標；內建種子不附音標） |
| CNT-003 | 例句含翻譯，綁定字義 | M1／M4 | DATA examples | AC-013 | 完成（例句綁字義，顯示於詞條詳情與作答回饋） |
| CNT-004 | AI 解釋按需請求 | M4 | ContentService（AI adapter） | AC-012 | 延後（需求方決定 M4 不做 AI，見 ADR-006） |
| CNT-005 | AI 內容標記 provider/model/prompt_version/generated_at/status | M4 | ai_explanations | UT-AI-01 | 延後（需求方決定 M4 不做 AI，見 ADR-006） |
| CNT-006 | AI 快取與版本 | M4 | ContentService | UT-AI-02 | 延後（需求方決定 M4 不做 AI，見 ADR-006） |
| CNT-007 | AI 失敗不寫入正式內容 | M4 | ContentService | AC-012 | 延後（需求方決定 M4 不做 AI，見 ADR-006） |
| SET-001 (5.6) | 每日新字／複習上限，0 = 關閉 | M1 | settings | UT-SET-01 | 完成（M1） |
| SET-002 | 原順序／隨機（seed）／由易到難 | M2 | SessionService | UT-SES-ORDER | 完成（M2） |
| SET-003 | 先複習／先新字／混合（預設 2:1） | M3 | arrange、createTodaySession | UT-ALG-07、IT-M3 | 完成（M3） |
| SET-004 | 自動發音、音標、提示策略、停留時間、時區 | M1 | settings | UT-SET-04 | 完成（設定項；作用於 M2／M4） |
| SET-005 | 完整匯出（字庫、進度、Attempt、設定）與清除資料 | M1 | src/db/backup.ts | UT-BAK-01 | 完成（M1：分享匯出、檔案／貼上還原、還原前快照、清除資料） |

## Session 與學習模式

| 需求 ID | 內容 | 里程碑 | 主要落點 | 測試 ID | 狀態 |
|---|---|---|---|---|---|
| SES-01 (6.1) | Session 狀態機 SETUP→…→SUMMARY | M2 | src/services/session.ts | UT-SES-01 | 完成（M2；FEEDBACK 為介面狀態，REQUEUE 在 M3） |
| SES-02 (6.2) | first_try、提示事件、跳過、冪等、回饋計時分開 | M2 | AssessmentService | AC-002、AC-005、AC-010 | 完成（M2） |
| MODE-A (6.3) | 英翻中（主觀自評） | M2 | src/ui/modes/EnToZh | E2E-MODE-A | 已拿掉（ADR-004；程式保留供舊資料） |
| MODE-B (6.4) | 中翻英（主觀，首字母／長度提示） | M2 | src/ui/modes/ZhToEn | E2E-MODE-B、AC-013 | 已拿掉（ADR-004；程式保留供舊資料） |
| MODE-C (6.5) | 四選一（干擾項規則、正解位置均衡） | M2 | src/ui/modes/Mcq、src/algorithms/distractors.ts | UT-MCQ-*、E2E-MODE-C | 完成（M2；拆成英選中、中選英兩個可選題型，ADR-004） |
| MODE-D (6.6) | 拼字（完全比對、逐字差異） | M2 | src/algorithms/spellingDiff.ts | AC-003、UT-SPELL-* | 完成（M2） |
| MODE-E (6.7) | 聽力（播放次數、慢速折減、technical_skip） | M2／M4 | src/ui/modes/Listening | AC-004 | 完成（M2；干擾項用拼法相近，見 ADR-003） |
| MODE-F (6.8) | 單字卡（翻面前後計時） | M2 | src/ui/modes/Flashcard | E2E-MODE-F | 已拿掉（ADR-004；程式保留供舊資料） |
| MODE-G (6.9) | 智慧混合編排器（非第七維） | M3 | mastery.ts pickSmartKind、SessionService.createTodaySession | UT-MIX、IT-M3、E2E-M3 | 完成（M3；對照表見 ADR-005） |

## 演算法（第 7 章，參數集中於 src/config/algorithm.ts 並帶版本號）

| 需求 ID | 內容 | 里程碑 | 主要落點 | 測試 ID | 狀態 |
|---|---|---|---|---|---|
| ALG-01 (7.1) | 六維權重 | M2 | src/config/algorithm.ts | UT-ALG-01 | 完成（M2） |
| ALG-02 (7.2) | quality 0–5 與 evidence_factor（相乘、下限 0.40） | M2 | src/algorithms/scoring.ts | UT-ALG-02、AC-010 | 完成（M2） |
| ALG-03 (7.3) | 模式熟悉度更新（EMA＋首錯懲罰） | M2 | src/algorithms/scoring.ts | UT-ALG-03 | 完成（M2） |
| ALG-04 (7.4) | 整體掌握度（coverage、弱項懲罰） | M3 | src/algorithms/mastery.ts | UT-ALG-04、AC-008 | 完成（M3；ADR-005） |
| ALG-05 (7.5) | 階段自動判定與手動切換紀錄 | M3 | mastery.ts autoStage、ProgressService | UT-ALG-05、AC-009 | 完成（M3；ADR-005） |
| ALG-06 (7.6) | 間隔重複（ease 1.30–2.80、上限 180 天、新詞種子間隔） | M3 | src/algorithms/schedule.ts | UT-ALG-06 | 完成（M3） |
| ALG-07 (7.7) | 今日佇列優先分數與每日上限 | M3 | schedule.ts、ProgressService.todayPlan | UT-ALG-07、AC-011 | 完成（M3；收藏加權 M4 完成） |
| ALG-08 (7.8) | 本輪錯題重現（3–7／5–9 題、最多 2 次、輪末） | M3 | schedule.ts、SessionService.advance | UT-ALG-08、AC-002 | 完成（M3） |

## 資料、介面、統計

| 需求 ID | 內容 | 里程碑 | 主要落點 | 測試 ID | 狀態 |
|---|---|---|---|---|---|
| DATA-01 (8.1–8.2) | 核心實體與關聯 | M1 | src/db/schema.ts | UT-DB-01 | 部分（M4 加入收藏三表；AI 表延後） |
| DATA-02 (8.3) | Attempt 必存欄位、追加式 | M2 | src/db/schema.ts | UT-DB-02 | 完成（M2） |
| DATA-03 (8.4) | 正規化（NFKC、trim、空白折疊、casefold）；不合併詞形變化 | M1 | src/algorithms/normalize.ts | UT-NORM-* | 完成（M1） |
| DATA-04 (8.5) | 測試種子標示為非正式 | M1、M6 | src/db/seed、seed-data/ | UT-SEED-01、IT-SEED | 完成（M6 起正式版用正式字庫並標示出處與未校對；測試種子只用於自動測試） |
| DATA-05 | schema migration 與回滾說明 | M1 起每版 | src/db/schema.ts | UT-MIG-* | 完成（schema v4、docs/migrations.md） |
| UI-01 (9.1) | 一屏一題、正誤不只靠顏色、可鍵盤操作、響應式 | M2 | src/ui | A11Y-* | 部分（一屏一題、正誤有文字與符號、鍵盤 Enter／數字鍵；完整無障礙檢查 M5） |
| UI-02 (9.2) | SCR-01～SCR-12 | M1–M5 | src/ui | E2E-* | 完成（SCR-01～SCR-12 皆已實作） |
| UI-03 (9.3) | 作答頁元件規格（返回確認、Enter／數字鍵） | M2 | src/ui/session | E2E-SES-* | 部分（進度、模式名、暫停、提示說明、Enter／數字鍵；字級縮放 M5） |
| UI-04 (9.4) | 空白、錯誤、載入狀態 | M1–M5 | src/ui | E2E-STATE-* | 部分（M1 頁面的空白、錯誤、匯入錯誤狀態） |
| UI-05 (9.5) | 文案基準 | M2–M4 | src/ui/copy.ts | — | 部分（自評、提示確認、技術跳過文案已用） |
| STAT-01 (12) | 指標口徑 | M5 | src/services/analytics.ts | UT-STAT、IT-M5 | 完成（M5；口徑見 ADR-007） |
| STAT-02 (12.1) | 統計畫面最低要求 | M5 | src/ui/Stats.tsx | E2E-M5 | 完成（M5） |

## 非功能需求

| 需求 ID | 內容 | 里程碑 | 主要落點 | 測試 ID | 狀態 |
|---|---|---|---|---|---|
| NFR-001 | P95 互動 2 秒、提交回饋 1 秒 | M5 | — | IT-M5 PERF | 部分（1,500 字／6,000 筆作答在 Node 測量皆 < 2 秒；iPhone 實機未測） |
| NFR-002 | 冪等、中斷不遺失已提交 | M2 | SessionService | AC-005、AC-006 | 完成（M2：冪等鍵、每題即存） |
| NFR-003 | 輸入驗證、上傳限制、秘密不進版控 | M1 | ImportService、.gitignore | UT-IMP-03 | 部分（匯入檔類型、大小、列數、儲存格長度限制；.env 不進版控） |
| NFR-004 | AI 只送詞條與字義 | M4 | ContentService | UT-AI-03 | 延後（需求方決定 M4 不做 AI，見 ADR-006） |
| NFR-005 | WCAG 2.1 AA 目標 | M5 | src/ui | E2E-M5 A11Y | 部分（深色模式配色、焦點框、分頁鍵盤、元件名稱檢查完成；VoiceOver 實機未測） |
| NFR-006 | zh-TW、使用者時區、時間存 UTC | M0–M1 | src/lib/clock.ts | UT-CLOCK | 部分（時鐘與日界線完成） |
| NFR-007 | 純函式、可注入時鐘與亂數、參數版本化 | M0–M3 | src/lib/clock.ts、src/lib/random.ts、ESLint 規則 | UT-RNG、UT-CLOCK | 部分（時鐘、亂數可注入；演算法參數集中於 src/config/algorithm.ts 並帶版本） |
| NFR-008 | 結構化日誌、錯誤追蹤 | M5 | src/lib/log.ts | — | 未開始（單機：本機錯誤紀錄，可隨備份匯出） |
| NFR-009 | 單機完整匯出／匯入 | M1 | src/db/backup.ts | UT-BAK-01 | 完成（M1） |
| NFR-010 | 支援矩陣 | M0 | ADR-001、CI | E2E（Chromium、WebKit） | 部分（支援目標：iPhone Safari 主畫面 App；CI 跑 WebKit） |

## 驗收案例 AC-001～AC-015

| 測試 ID | 情境 | 里程碑 | 狀態 |
|---|---|---|---|
| AC-001 | 同一 apple 在國小與國中字庫共用一組六維進度 | M1–M3 | 通過（IT-M5） |
| AC-002 | 四選一首錯、重現答對：首次正確率記錯 | M3 | 通過（IT-M3、E2E-M3） |
| AC-003 | 拼字「 aPle 」判錯並顯示差異 | M2 | 完成（UT＋E2E） |
| AC-004 | 聽力音訊失敗 → technical_skip，熟悉度不變 | M4 | 部分（服務層與介面技術跳過完成；iPhone 實機待驗） |
| AC-005 | 重送同一提交只建立一筆 Attempt | M2 | 完成（UT） |
| AC-006 | 暫停後跨日恢復，題序、seed、錯題位置不變 | M2 | 完成（UT＋E2E） |
| AC-007 | Excel 有效列、空 word、重複詞的預覽與只匯入有效列 | M1 | 完成（UT＋E2E） |
| AC-008 | 只做四選一連續答對不會進入 MASTERED | M3 | 通過（UT-ALG-04／05、IT-M3） |
| AC-009 | 手動切到精熟，auto stage 仍顯示初學並提示差異 | M3 | 通過（IT-M3、E2E-M3） |
| AC-010 | 提示後拼字正確，增幅小於無提示 | M2 | 完成（UT＋E2E） |
| AC-011 | 到期數超過每日上限，不修改 due | M3 | 通過（IT-M3） |
| AC-012 | AI 逾時不中斷學習、不寫入失敗內容 | M4 | 延後（需求方決定 M4 不做 AI，見 ADR-006） |
| AC-013 | 多義詞題幹含詞性／語境，答案綁 sense | M2 | 部分（題目綁定字義、顯示詞性與例句；同中文多英文消歧待字庫資料） |
| AC-014 | 刪收藏分類不取消收藏 | M4 | 通過（IT-M4、E2E-M4） |
| AC-015 | 跨時區日界線，儲存仍為 UTC | M0（函式）／M5（統計） | 通過（UT-CLOCK、IT-M5；作答的當地日期以作答當下的時區記錄） |

## 目前的測試

| 測試 ID | 檔案 | 涵蓋 |
|---|---|---|
| UT-RNG | tests/unit/random.test.ts | 固定 seed 可重現、shuffle、randInt 區間（13.3） |
| UT-CLOCK | tests/unit/clock.test.ts | 時區日界線、UTC 儲存（NFR-006、AC-015 函式層） |
| UT-ROUTE | tests/unit/routes.test.ts | 六個一級入口、列舉值 |
| E2E-SHELL-01 | tests/e2e/shell.spec.ts | 骨架開啟、六入口切換、無 JS 錯誤 |
| E2E-PWA-01 | tests/e2e/shell.spec.ts | manifest、service worker 註冊 |
| E2E-PWA-02 | tests/e2e/shell.spec.ts | 斷網重新整理仍可開啟 |
| UT-NORM | tests/unit/normalize.test.ts | 正規化、詞性解析（FR-WORD-004、DATA-03、IMP-002） |
| UT-SET | tests/unit/settings.test.ts | 設定驗證（SET-001／004） |
| UT-BAK-REMIND | tests/unit/backupReminder.test.ts、tests/integration/backup.test.ts | 備份提醒（7 天或 200 題）、檔名 |
| UT-CAT-* | tests/integration/catalog.test.ts | 種子、AC-001 資料層、新增驗證、內建唯讀與覆寫、刪字庫只刪關聯、搜尋 |
| UT-IMP-* | tests/integration/import.test.ts | 讀檔、欄位對應、逐列驗證、CSV、三種重複策略、交易回滾（AC-007） |
| UT-BAK-01 | tests/integration/backup.test.ts | 換手機匯出還原、檢查碼、版本、快照復原、清除資料 |
| E2E-FLOW-01 | tests/e2e/m1.spec.ts | 首次使用 |
| E2E-BOOK-01 | tests/e2e/m1.spec.ts | 字庫、多義詞、自訂新增、重複處理 |
| E2E-IMP-01 | tests/e2e/m1.spec.ts | Excel 匯入精靈（AC-007） |
| E2E-BAK-01 | tests/e2e/m1.spec.ts | 備份提醒 → 備份檔 → 清除 → 還原 → 復原；竄改檔案拒絕 |
| UT-ALG-01／02／03 | tests/unit/scoring.test.ts | 權重、evidence_factor、quality、熟悉度更新、AC-010 |
| UT-SPELL、UT-MCQ | tests/unit/spelling.test.ts | 拼字比對與差異（AC-003）、四選一與聽力干擾項、正解位置均衡 |
| UT-ALG-04～08、UT-MIX | tests/unit/mastery.test.ts、tests/unit/schedule.test.ts | 整體掌握度、階段（含遲滯與降級）、智慧混合選題型、排程、優先分數、安排順序、重現位置、13.3 邊界 |
| IT-SEED | tests/integration/seed.test.ts、official-seed.test.ts | 內建字庫升級（移除測試字庫、保留紀錄、清孤兒單字、設定改指向）、批次寫入、正式資料完整性 |
| UT-STAT | tests/unit/analytics.test.ts | 週／月區間、跨年、學習時間上限、趨勢彙總 |
| IT-M5 | tests/integration/m5.test.ts | 統計口徑、資料不足門檻、精熟（手動優先）、效能（1,500 字／6,000 筆） |
| E2E-M5 | tests/e2e/m5.spec.ts | 統計頁數字與記憶、首頁快速開始、分頁鍵盤操作、所有控制項有名稱 |
| UT-ERR | tests/unit/errorbook.test.ts | 錯題判定、已改善（3 次無提示答對＋14 天）、同輪重現不計入 |
| IT-M4 | tests/integration/m4.test.ts | 收藏與分類、AC-014、收藏加權、錯題本篩選與改善、只練錯題／收藏、schema v4 備份還原、發音 adapter |
| E2E-M4 | tests/e2e/m4.spec.ts | 錯題本、篩選記憶、只練錯題、作答後收藏、分類管理、刪除分類不取消收藏 |
| IT-M3 | tests/integration/m3.test.ts | AC-002／008／009／011、錯題重現與輪末、排程、今日任務、連續天數、ensureFresh、舊備份還原後重算 |
| E2E-M3 | tests/e2e/m3.spec.ts | 首頁今日任務、一鍵開始、輪末複習、繼續今日任務、無字庫說明、AC-009 介面 |
| UT-SES-* | tests/integration/session.test.ts | 建立、seed 可重現、同詞多模式、AC-013、作答評分、AC-002／003／004／005／006／010、暫停續學、摘要、schema v1→v2、舊備份還原 |
| E2E-MODE-A～F、E2E-SES-* | tests/e2e/m2.spec.ts | 四選一、拼字（差異、提示、重試）、單字卡與英翻中自評、聽力技術跳過、暫停重整後續學、作答累計備份題數 |
| IT-TILES | tests/integration/tiles.test.ts | ADR-009 字母排列：建立、答對只加字母排列熟悉度不動整體掌握度、可重試、統計列出分數、不算待複習也不進今日任務、方塊打亂可重現 |
| E2E-TILES | tests/e2e/m2.spec.ts | 字母排列：排錯重試、首字母提示鎖第一格、排滿自動判；設定改按送出＋2 個干擾字母 |

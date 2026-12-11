# 正式內建字庫的產生方式

輸出：`src/db/seed-data/official.ts`（自動產生，不要手動改）。

## 來源

- 教育部《十二年國民基本教育課程綱要 國民中小學暨普通型高級中等學校語文領域—英語文》附錄五「參考字彙表（2,000 字）」：表一基本 1,200 字、表二其他常用 800 字（.odt）。
- 財團法人大學入學考試中心基金會《高中英文參考詞彙表》（111 學年度起適用，109 年 7 月）：約 6,000 詞條、6 級（PDF）。著作權屬大考中心，僅供非營利使用，轉載須註明出處（App 的設定頁與字庫頁有標示）。
- 原始檔放在專案的 `字表來源/` 資料夾（不放進 GitHub）。

## 步驟

1. `0a-ceec-pdf-columns.py`、`0b-ceec-parse.py`：讀 PDF「依字母排序」三欄版面，還原成「單字、詞性、級別」（6,012 筆，每級 1,002 筆）。最後一頁版面不同，另用 `pdftotext -layout` 處理。需要 Python 套件 pdfplumber。
2. `1-extract-lists.py`：讀 .odt 的附錄五表一、表二；把大考中心的寫法展開成單字（`achieve(ment)` → achieve、achievement；`bicycle/bike` → 兩個字；`wood(s)` → wood），產生 `lists.json`。
3. 中文意思：`old_gloss.json` 是先前「背單字小卡」整理的 1,200 基本字中文；`glosses-new.txt` 是其餘 5,072 字，格式 `單字|詞性代碼|中文`（n 名詞、v 動詞、a 形容詞、d 副詞、p 介系詞、c 連接詞、r 代名詞、o 其他）。**中文與詞性由 Claude 補寫，未經人工校對。**
4. `2-build-seed.py`：合併成 8 本內建字庫（國中小基本、國中進階、高中第 1～6 級），輸出 `official.ts`。舊小卡中文的詞性修正與大小寫同字（May/may、Miss/miss）合併寫在腳本的 `POSFIX`、`ZHFIX`。

改中文後重新執行 `python 2-build-seed.py`，並把 `src/db/seed-data/official.ts` 裡 `version` 加 1，App 下次開啟時會補上新字義；原本的字義也會保留（可以在字庫裡封存），使用者自己修改過的字義不受影響。

注意：0a／0b／1 是當初在 Claude 的環境執行的，檔案路徑寫死在 /tmp 等位置；要重跑請先改成你的路徑。

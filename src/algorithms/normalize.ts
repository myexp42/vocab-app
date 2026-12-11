// FR-WORD-004 / 8.4：規範化鍵。NFKC → 去頭尾空白 → 折疊連續空白 → 轉小寫。
// 連字號與撇號保留；不合併單複數或時態（apple/apples 為不同詞條）。
// JS 沒有完整的 Unicode casefold；英文詞條用 toLowerCase 已足夠，特殊字元（如 ß）不另轉換。

export function normalizeKey(word: string): string {
  return word.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** 顯示值：只做 NFKC、去頭尾空白、折疊空白，保留原拼法大小寫 */
export function cleanDisplay(word: string): string {
  return word.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

/** 中文等其他文字欄位的一般清理 */
export function cleanText(s: string): string {
  return s
    .normalize('NFKC')
    .trim()
    .replace(/[ \t]+/g, ' ');
}

/** 標籤：逗號、分號（含全形）分隔，去空白、去重、轉小寫 */
export function parseTags(s: string | null | undefined): string[] {
  if (!s) return [];
  const out = s
    .split(/[,;，；]/)
    .map((t) => cleanText(t).toLowerCase())
    .filter(Boolean);
  return [...new Set(out)];
}

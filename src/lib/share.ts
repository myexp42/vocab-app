// 把檔案交給使用者保存（備份、錯誤清單）。
// 1) iPhone：分享選單（可存到 iCloud 雲碟／檔案、AirDrop、LINE）→ 能知道是否完成
// 2) 不支援分享：嘗試下載 → 無法得知是否成功，由介面詢問使用者
// claude.ai 預覽會擋掉分享與下載，介面需再提供「複製內容」的退路。

export type DeliverResult = 'shared' | 'cancelled' | 'download_attempted';

export async function deliverFile(content: string, filename: string, mime: string): Promise<DeliverResult> {
  const file = new File([content], filename, { type: mime });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: filename });
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      // NotAllowedError 等（例如在不允許分享的框架內）→ 改用下載
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
  return 'download_attempted';
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

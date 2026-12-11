// 註冊 service worker（離線快取）。失敗不影響使用，只是不能離線。
import { registerSW } from 'virtual:pwa-register';

export function setupPwa(): void {
  if (!('serviceWorker' in navigator)) return;
  // 在別的頁面裡以框架開啟（例如 claude.ai 預覽）時不註冊：那裡不允許 service worker
  if (window.top !== window.self) return;
  try {
    registerSW({ immediate: true });
  } catch {
    // 不允許 service worker 的環境
  }
}

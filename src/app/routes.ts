// 4.1 導覽架構：六個一級入口。以 #hash 路由，適合 GitHub Pages 靜態託管。
export const ROUTES = [
  { id: 'home', label: '首頁', milestone: 'M5', note: '今日任務、進度摘要、快速開始、連續天數' },
  { id: 'learn', label: '學習', milestone: 'M2', note: '選字庫與模式、作答、輪末結果' },
  { id: 'books', label: '字庫', milestone: 'M1', note: '內建程度、自訂字庫、Excel 匯入、詞條詳情' },
  { id: 'review', label: '複習', milestone: 'M4', note: '錯題本、收藏與分類、只練這些字' },
  { id: 'stats', label: '統計', milestone: 'M5', note: '學習量趨勢、各題型分數、字庫進度、常錯字' },
  { id: 'prefs', label: '設定', milestone: 'M1', note: '每日目標、順序、發音、資料匯出／刪除' },
] as const;

export type RouteId = (typeof ROUTES)[number]['id'];

export const parseRoute = (hash: string): RouteId => {
  const id = hash.replace(/^#/, '');
  return (ROUTES.find((r) => r.id === id)?.id ?? 'home') as RouteId;
};

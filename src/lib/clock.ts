// NFR-007：時間可注入；NFR-006：儲存一律 UTC，日界線依使用者時區計算。

export interface Clock {
  /** 目前時間（UTC 毫秒） */
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export const fixedClock = (iso: string): Clock => {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw new Error(`無效時間：${iso}`);
  return { now: () => t };
};

/** 儲存用：UTC ISO 字串 */
export const toUtcIso = (ms: number): string => new Date(ms).toISOString();

/** 依 IANA 時區取得當地自然日 YYYY-MM-DD（FR-HOME-005、AC-015） */
export function localDay(ms: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** 裝置目前的 IANA 時區；取不到時回 UTC */
export const deviceTimeZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

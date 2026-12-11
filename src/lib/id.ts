// 隨機 id（iOS 15.4+ 有 crypto.randomUUID）
export const newId = (): string => globalThis.crypto.randomUUID();

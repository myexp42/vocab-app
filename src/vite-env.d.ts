/// <reference types="vite/client" />
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  /** 'test' = 使用測試種子（自動測試用的建置） */
  readonly VITE_SEED?: string;
}

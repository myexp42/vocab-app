import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Settings } from '../config/app';
import { getDb, type VocabDb } from '../db/schema';
import { applySeed } from '../db/seed';
import { systemClock, type Clock } from '../lib/clock';
import { CatalogService } from '../services/catalog';
import { getSettings, updateSettings } from '../services/settings';

interface AppState {
  db: VocabDb;
  clock: Clock;
  catalog: CatalogService;
  settings: Settings;
  saveSettings: (patch: Partial<Settings>) => Promise<void>;
  /** 資料變動後呼叫，讓各頁重新讀取 */
  bump: () => void;
  version: number;
  /** 整批資料被取代（還原、復原、清除）時呼叫；會重建依賴初始資料的表單 */
  resetAll: () => void;
  epoch: number;
}

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp 必須在 AppProvider 內使用');
  return v;
}

type Boot =
  { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; settings: Settings };

export function AppProvider({ children }: { children: ReactNode }) {
  const db = useMemo(() => getDb(), []);
  const clock = systemClock;
  const catalog = useMemo(() => new CatalogService(db, clock), [db, clock]);
  const [boot, setBoot] = useState<Boot>({ status: 'loading' });
  const [version, setVersion] = useState(0);
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await db.open();
        await applySeed(db, clock);
        // 盡量要求瀏覽器不要自動清除資料（iOS 主畫面 App 本身已不受 7 天清除限制）
        await navigator.storage?.persist?.().catch(() => false);
        const s = await getSettings(db);
        if (alive) setBoot({ status: 'ready', settings: s });
      } catch (e) {
        if (alive)
          setBoot({
            status: 'error',
            message: e instanceof Error ? e.message : String(e),
          });
      }
    })();
    return () => {
      alive = false;
    };
  }, [db, clock]);

  // 資料變動（含還原、清除）後重讀設定並通知各頁重新讀取
  const bump = useCallback(() => {
    void getSettings(db).then((s) => {
      setBoot({ status: 'ready', settings: s });
      setVersion((v) => v + 1);
    });
  }, [db]);
  const resetAll = useCallback(() => {
    setEpoch((e) => e + 1);
    bump();
  }, [bump]);
  const saveSettings = useCallback(
    async (patch: Partial<Settings>) => {
      const s = await updateSettings(db, patch);
      setBoot({ status: 'ready', settings: s });
      setVersion((v) => v + 1);
    },
    [db],
  );
  if (boot.status === 'loading')
    return <p className="center muted">載入中…（第一次開啟要建立內建字庫，約需幾秒）</p>;
  if (boot.status === 'error')
    return (
      <main className="page">
        <h1>無法開啟資料儲存</h1>
        <section className="panel" role="alert">
          <p>這個瀏覽器目前不允許 App 儲存資料，所以無法使用。</p>
          <p className="muted">
            可能原因：無痕模式、瀏覽器設定封鎖網站資料，或在不允許儲存的預覽框架中開啟。技術訊息：
            {boot.message}
          </p>
        </section>
      </main>
    );

  return (
    <Ctx.Provider
      value={{ db, clock, catalog, settings: boot.settings, saveSettings, bump, version, resetAll, epoch }}
    >
      {children}
    </Ctx.Provider>
  );
}

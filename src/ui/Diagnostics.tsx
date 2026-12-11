import { useEffect, useState } from 'react';
import { useApp } from '../app/AppContext';
import { SCHEMA_VERSION, getMeta } from '../db/schema';
import { loadSeedData } from '../db/seed';

// 資料狀態（排查用）：在手機上看不到內建字庫等問題時，可截圖這一區回報。

interface Info {
  builtin: { name: string; ok: boolean; entries: number }[];
  custom_books: number;
  lexemes: number;
  attempts: number;
  seed_version: number | null;
  seed_program: number;
  db_version: number;
  persisted: string;
  usage: string;
  framed: boolean;
}

export function Diagnostics() {
  const { db, version } = useApp();
  const [info, setInfo] = useState<Info | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const seed = await loadSeedData();
        const builtin = [];
        for (const b of seed.books) {
          const wb = await db.wordbooks.get(b.id);
          builtin.push({
            name: b.name,
            ok: !!wb,
            entries: await db.entries.where('wordbook_id').equals(b.id).count(),
          });
        }
        let persisted = '不支援';
        let usage = '不支援';
        try {
          if (navigator.storage?.persisted) persisted = (await navigator.storage.persisted()) ? '是' : '否';
          const est = await navigator.storage?.estimate?.();
          if (est?.usage !== undefined) usage = `${Math.round(est.usage / 1024)} KB`;
        } catch {
          /* 部分環境不允許 */
        }
        const next: Info = {
          builtin,
          custom_books: await db.wordbooks.where('type').notEqual('builtin').count(),
          lexemes: await db.lexemes.count(),
          attempts: await db.attempts.count(),
          seed_version: (await getMeta<number>(db, 'seed_version')) ?? null,
          seed_program: seed.version,
          db_version: db.verno,
          persisted,
          usage,
          framed: window.top !== window.self,
        };
        if (alive) setInfo(next);
      } catch (e) {
        if (alive) setErr(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [db, version]);

  return (
    <details className="panel diag">
      <summary>資料狀態（排查問題用）</summary>
      {err && <p role="alert">讀取失敗：{err}</p>}
      {info && (
        <dl className="kv small">
          <dt>App 版本</dt>
          <dd>{__APP_VERSION__}</dd>
          {info.builtin.map((b) => (
            <div key={b.name} style={{ display: 'contents' }}>
              <dt>{b.name}</dt>
              <dd>{b.ok ? `有，${b.entries} 字` : '不存在'}</dd>
            </div>
          ))}
          <dt>自訂／匯入字庫</dt>
          <dd>{info.custom_books} 個</dd>
          <dt>詞條總數</dt>
          <dd>{info.lexemes}</dd>
          <dt>作答紀錄</dt>
          <dd>{info.attempts} 筆</dd>
          <dt>內建字庫版本</dt>
          <dd>
            {info.seed_version ?? '未建立'}（程式 {info.seed_program}）
          </dd>
          <dt>資料庫版本</dt>
          <dd>
            {info.db_version}（程式 {SCHEMA_VERSION}）
          </dd>
          <dt>資料已設為保留</dt>
          <dd>{info.persisted}</dd>
          <dt>已用空間</dt>
          <dd>{info.usage}</dd>
          <dt>在預覽框架中開啟</dt>
          <dd>{info.framed ? '是' : '否'}</dd>
        </dl>
      )}
    </details>
  );
}

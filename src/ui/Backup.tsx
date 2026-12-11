import { useEffect, useState } from 'react';
import { useApp } from '../app/AppContext';
import { effectiveTimeZone } from '../services/settings';
import {
  backupFileName,
  buildBackup,
  clearAllData,
  latestSnapshot,
  markBackedUp,
  parseBackup,
  reminderState,
  restoreBackup,
  undoRestore,
  type BackupFile,
  type BackupSummary,
  type ReminderState,
} from '../services/backup';
import { copyText, deliverFile } from '../lib/share';
import { Dialog, Field, Notice, errorText, fmtDateTime } from './kit';

type Status = ReminderState & { last_backup_at: string | null; attempts_since: number };

export function useBackupStatus() {
  const { db, clock, settings, version } = useApp();
  const [st, setSt] = useState<Status | null>(null);
  useEffect(() => {
    let alive = true;
    reminderState(db, clock, {
      days: settings.backup_remind_days,
      attempts: settings.backup_remind_attempts,
    }).then((s) => alive && setSt(s));
    return () => {
      alive = false;
    };
  }, [db, clock, settings.backup_remind_days, settings.backup_remind_attempts, version]);
  return st;
}

function reasonText(st: Status, days: number, attempts: number): string {
  if (st.reason === 'never') return '你還沒有備份過。換手機或刪掉 App 時，學習紀錄會全部不見。';
  if (st.reason === 'attempts')
    return `上次備份後已經作答 ${st.attempts_since} 題（提醒門檻 ${attempts} 題）。`;
  return `距離上次備份已經 ${st.days_since} 天（提醒門檻 ${days} 天）。`;
}

/** 首頁提醒列 */
export function BackupBanner() {
  const { settings } = useApp();
  const st = useBackupStatus();
  if (!st?.due) return null;
  return (
    <div className="banner" role="status">
      <p>
        <strong>該備份了</strong>{' '}
        {reasonText(st, settings.backup_remind_days, settings.backup_remind_attempts)}
      </p>
      <a className="btn small" href="#prefs">
        去備份
      </a>
    </div>
  );
}

/** 設定頁的備份／還原區塊 */
export function BackupPanel() {
  const { db, clock, settings, saveSettings, bump, resetAll, version } = useApp();
  const tz = effectiveTimeZone(settings);
  const st = useBackupStatus();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const [askSaved, setAskSaved] = useState<{ text: string; name: string } | null>(null);
  const [copyMode, setCopyMode] = useState<{ text: string; name: string } | null>(null);
  const [pending, setPending] = useState<{ backup: BackupFile; summary: BackupSummary } | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [snapshot, setSnapshot] = useState<{ created_at: string } | null>(null);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    latestSnapshot(db).then(setSnapshot);
  }, [db, version]);

  async function done() {
    await markBackedUp(db, clock);
    bump();
    setMsg({ kind: 'ok', text: '已記錄為備份完成。' });
  }

  async function doExport() {
    setBusy(true);
    setMsg(null);
    try {
      const b = await buildBackup(db, clock, __APP_VERSION__);
      const text = JSON.stringify(b);
      const name = backupFileName(clock.now(), tz);
      const r = await deliverFile(text, name, 'application/json');
      if (r === 'shared') await done();
      else if (r === 'cancelled') setMsg({ kind: 'info', text: '已取消，這次不算備份。' });
      else setAskSaved({ text, name });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  async function loadText(text: string) {
    setMsg(null);
    try {
      setPending(await parseBackup(text));
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  async function doRestore() {
    if (!pending) return;
    setBusy(true);
    try {
      await restoreBackup(db, clock, pending.backup, __APP_VERSION__);
      setPending(null);
      setPasteOpen(false);
      setPasteText('');
      resetAll();
      setMsg({ kind: 'ok', text: '還原完成。若還原錯了，可以按「復原到還原前」。' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="bk-title">
      <h2 id="bk-title">備份與換手機</h2>
      {st && (
        <p className="muted">
          上次備份：
          {st.last_backup_at ? `${fmtDateTime(st.last_backup_at, tz)}（${st.days_since} 天前）` : '從未備份'}
          {st.last_backup_at && `；之後作答 ${st.attempts_since} 題`}
        </p>
      )}
      {st?.due && (
        <Notice kind="warn">
          {reasonText(st, settings.backup_remind_days, settings.backup_remind_attempts)}
        </Notice>
      )}
      <p>
        按「備份」會產生一個備份檔，用 iPhone 的分享選單選「儲存到檔案」存到 iCloud 雲碟，或用 AirDrop／LINE
        傳到別的地方。換手機後，在新手機按「從備份檔還原」選這個檔案即可。
      </p>
      <div className="row">
        <button className="btn primary" onClick={doExport} disabled={busy}>
          備份
        </button>
        <label className="btn file-btn">
          從備份檔還原
          <input
            type="file"
            accept=".json,application/json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) await loadText(await f.text());
            }}
          />
        </label>
        <button className="btn" onClick={() => setPasteOpen((v) => !v)} aria-expanded={pasteOpen}>
          貼上備份內容還原
        </button>
      </div>
      {pasteOpen && (
        <div className="stack">
          <Field label="備份內容" hint="貼上先前用「複製」保存的備份文字">
            <textarea value={pasteText} onChange={(e) => setPasteText(e.target.value)} rows={4} />
          </Field>
          <button className="btn" onClick={() => loadText(pasteText)} disabled={!pasteText.trim()}>
            檢查備份內容
          </button>
        </div>
      )}
      {snapshot && (
        <p>
          <button className="btn small" onClick={() => setConfirmUndo(true)}>
            復原到還原前（{fmtDateTime(snapshot.created_at, tz)}）
          </button>
        </p>
      )}
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}

      <h3>提醒</h3>
      <div className="grid2">
        <Field label="超過幾天提醒">
          <input
            key={`d${settings.backup_remind_days}`}
            type="number"
            inputMode="numeric"
            min={1}
            max={90}
            defaultValue={settings.backup_remind_days}
            onBlur={(e) =>
              saveSettings({ backup_remind_days: Number(e.target.value) }).catch((er) =>
                setMsg({ kind: 'error', text: errorText(er) }),
              )
            }
          />
        </Field>
        <Field label="作答超過幾題提醒">
          <input
            key={`a${settings.backup_remind_attempts}`}
            type="number"
            inputMode="numeric"
            min={10}
            max={5000}
            defaultValue={settings.backup_remind_attempts}
            onBlur={(e) =>
              saveSettings({ backup_remind_attempts: Number(e.target.value) }).catch((er) =>
                setMsg({ kind: 'error', text: errorText(er) }),
              )
            }
          />
        </Field>
      </div>

      <h3>清除資料</h3>
      <p className="muted">刪除這支手機上所有學習紀錄、自訂字庫與設定，內建字庫會重新建立。</p>
      <button className="btn danger" onClick={() => setConfirmClear(true)}>
        清除本機所有資料
      </button>

      {askSaved && (
        <Dialog
          title="檔案有存下來嗎？"
          onClose={() => setAskSaved(null)}
          actions={
            <>
              <button
                className="btn"
                onClick={() => {
                  setCopyMode(askSaved);
                  setAskSaved(null);
                }}
              >
                沒有，改用複製
              </button>
              <button
                className="btn primary"
                onClick={async () => {
                  setAskSaved(null);
                  await done();
                }}
              >
                有，已存好
              </button>
            </>
          }
        >
          <p>
            這個瀏覽器不支援分享選單，已改用下載「{askSaved.name}」。請確認檔案有出現在下載項目或檔案 App 裡。
          </p>
        </Dialog>
      )}

      {copyMode && (
        <Dialog
          title="複製備份內容"
          onClose={() => setCopyMode(null)}
          actions={
            <>
              <button className="btn" onClick={() => setCopyMode(null)}>
                關閉
              </button>
              <button
                className="btn primary"
                onClick={async () => {
                  setCopyMode(null);
                  await done();
                }}
              >
                我已保存好
              </button>
            </>
          }
        >
          <p>這個環境無法存成檔案。請複製下面的內容，貼到備忘錄等地方保存；還原時用「貼上備份內容還原」。</p>
          <textarea
            readOnly
            value={copyMode.text}
            rows={5}
            onFocus={(e) => e.currentTarget.select()}
            aria-label="備份內容"
          />
          <button
            className="btn"
            onClick={async () =>
              setMsg(
                (await copyText(copyMode.text))
                  ? { kind: 'ok', text: '已複製到剪貼簿。' }
                  : { kind: 'error', text: '無法自動複製，請長按文字框全選後複製。' },
              )
            }
          >
            複製
          </button>
        </Dialog>
      )}

      {pending && (
        <Dialog
          title="確認還原"
          onClose={() => setPending(null)}
          actions={
            <>
              <button className="btn" onClick={() => setPending(null)}>
                取消
              </button>
              <button className="btn danger" onClick={doRestore} disabled={busy}>
                取代目前資料並還原
              </button>
            </>
          }
        >
          <ul className="plain">
            <li>備份時間：{fmtDateTime(pending.summary.created_at, tz)}</li>
            <li>App 版本：{pending.summary.app_version}</li>
            <li>
              自訂字庫：
              {
                (pending.backup.tables.wordbooks as { type: string }[]).filter((w) => w.type !== 'builtin')
                  .length
              }{' '}
              個
            </li>
            <li>自訂／匯入詞條：{pending.summary.user_words} 個</li>
          </ul>
          <Notice kind="warn">
            還原會取代這支手機上目前的全部資料。還原前會自動保留一份目前資料，還原錯了可以復原一次。
          </Notice>
        </Dialog>
      )}

      {confirmUndo && (
        <Dialog
          title="復原到還原前？"
          onClose={() => setConfirmUndo(false)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirmUndo(false)}>
                取消
              </button>
              <button
                className="btn danger"
                onClick={async () => {
                  setConfirmUndo(false);
                  try {
                    await undoRestore(db, clock);
                    resetAll();
                    setMsg({ kind: 'ok', text: '已復原到還原前的資料。' });
                  } catch (e) {
                    setMsg({ kind: 'error', text: errorText(e) });
                  }
                }}
              >
                復原
              </button>
            </>
          }
        >
          <p>會把目前資料換回上次還原前保留的那一份。這個動作只能做一次。</p>
        </Dialog>
      )}

      {confirmClear && (
        <Dialog
          title="確定清除所有資料？"
          onClose={() => setConfirmClear(false)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirmClear(false)}>
                取消
              </button>
              <button
                className="btn danger"
                onClick={async () => {
                  setConfirmClear(false);
                  await clearAllData(db, clock);
                  resetAll();
                  setMsg({ kind: 'ok', text: '已清除，內建字庫已重新建立。' });
                }}
              >
                清除（無法復原）
              </button>
            </>
          }
        >
          <Notice kind="error">清除後無法復原。如果還想保留紀錄，請先按「備份」。</Notice>
        </Dialog>
      )}
    </section>
  );
}

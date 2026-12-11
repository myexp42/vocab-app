import { useEffect, useState } from 'react';
import { useApp } from '../app/AppContext';
import type { Settings } from '../config/app';
import type { WordbookSummary } from '../services/catalog';
import { deviceTimeZone } from '../lib/clock';
import { SEED_SOURCE } from '../db/seed';
import { Diagnostics } from './Diagnostics';
import { BackupPanel } from './Backup';
import { Field, Notice, errorText } from './kit';

const TIMEZONES = [
  'Asia/Taipei',
  'Asia/Tokyo',
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'America/Los_Angeles',
  'America/New_York',
  'Europe/London',
  'UTC',
];

export function SettingsPage() {
  const { epoch } = useApp();
  return (
    <>
      <BackupPanel />
      {/* 設定被還原／清除後以 key 重建表單，讀取最新值 */}
      <LearningSettings key={epoch} />
    </>
  );
}

function LearningSettings() {
  const { settings, saveSettings, catalog, version } = useApp();
  const [f, setF] = useState<Settings>(settings);
  const [books, setBooks] = useState<WordbookSummary[]>([]);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    catalog.listWordbooks().then(setBooks);
  }, [catalog, version]);

  // 每一項改了就自動儲存（數字欄位在離開欄位時儲存），下次開啟沿用
  const persist = async (patch: Partial<Settings>) => {
    try {
      await saveSettings({ ...patch, onboarded: true });
      setMsg({ kind: 'ok', text: '已自動儲存。' });
    } catch (er) {
      setMsg({ kind: 'error', text: errorText(er) });
    }
  };
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => {
    setF((x) => ({ ...x, [k]: v }));
    void persist({ [k]: v } as Partial<Settings>);
  };
  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF((x) => ({ ...x, [k]: Number(e.target.value) }));

  return (
    <>
      <form
        className="panel stack"
        aria-labelledby="learn-set"
        onSubmit={(e) => {
          e.preventDefault();
          void persist(f);
        }}
      >
        <h2 id="learn-set">學習設定</h2>
        <fieldset className="stack">
          <legend>正在學的字庫</legend>
          {books.map((b) => (
            <label key={b.id} className="check">
              <input
                type="checkbox"
                checked={f.active_wordbook_ids.includes(b.id)}
                onChange={(e) =>
                  set(
                    'active_wordbook_ids',
                    e.target.checked
                      ? [...f.active_wordbook_ids, b.id]
                      : f.active_wordbook_ids.filter((x) => x !== b.id),
                  )
                }
              />
              {b.name}（{b.entry_count} 字）
            </label>
          ))}
        </fieldset>
        <div className="grid2">
          <Field label="每天新單字" hint="0 = 關閉">
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={500}
              value={f.daily_new}
              onChange={num('daily_new')}
              onBlur={() => persist({ daily_new: f.daily_new })}
            />
          </Field>
          <Field label="每天最多複習" hint="0 = 關閉">
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={2000}
              value={f.daily_review_cap}
              onChange={num('daily_review_cap')}
              onBlur={() => persist({ daily_review_cap: f.daily_review_cap })}
            />
          </Field>
        </div>
        <Field label="學習順序">
          <select value={f.order} onChange={(e) => set('order', e.target.value as Settings['order'])}>
            <option value="original">字庫原順序</option>
            <option value="random">隨機</option>
            <option value="easy_first">由易到難</option>
          </select>
        </Field>
        <Field label="每日安排">
          <select
            value={f.arrangement}
            onChange={(e) => set('arrangement', e.target.value as Settings['arrangement'])}
          >
            <option value="review_first">先複習，再學新字</option>
            <option value="new_first">先學新字，再複習</option>
            <option value="mixed">新舊混合</option>
          </select>
        </Field>
        {f.arrangement === 'mixed' && (
          <div className="grid2">
            <Field label="混合：複習">
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={10}
                value={f.mix_review}
                onChange={num('mix_review')}
                onBlur={() => persist({ mix_review: f.mix_review })}
              />
            </Field>
            <Field label="比 新字">
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={10}
                value={f.mix_new}
                onChange={num('mix_new')}
                onBlur={() => persist({ mix_new: f.mix_new })}
              />
            </Field>
          </div>
        )}
        <Field label="提示">
          <select
            value={f.hint_policy}
            onChange={(e) => set('hint_policy', e.target.value as Settings['hint_policy'])}
          >
            <option value="ask">可以用，旁邊註明會降低熟悉度增幅</option>
            <option value="allow">可以用（不顯示註明）</option>
            <option value="off">不使用提示</option>
          </select>
        </Field>
        <Field label="字母排列：干擾字母" hint="多放幾個用不到的字母，難度較高">
          <select
            value={f.tiles_extra_letters}
            onChange={(e) =>
              set('tiles_extra_letters', Number(e.target.value) as Settings['tiles_extra_letters'])
            }
          >
            <option value={0}>不加</option>
            <option value={2}>多 2 個</option>
          </select>
        </Field>
        <Field label="字母排列：判對錯">
          <select
            value={f.tiles_judge}
            onChange={(e) => set('tiles_judge', e.target.value as Settings['tiles_judge'])}
          >
            <option value="auto">排滿就自動判</option>
            <option value="submit">排好後按「送出」</option>
          </select>
        </Field>
        <Field label="答題後停留（毫秒）" hint="0 = 手動按「下一題」">
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={10000}
            step={500}
            value={f.feedback_dwell_ms}
            onChange={num('feedback_dwell_ms')}
            onBlur={() => persist({ feedback_dwell_ms: f.feedback_dwell_ms })}
          />
        </Field>
        <label className="check">
          <input
            type="checkbox"
            checked={f.auto_play_audio}
            onChange={(e) => set('auto_play_audio', e.target.checked)}
          />
          自動播放發音
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={f.show_phonetic}
            onChange={(e) => set('show_phonetic', e.target.checked)}
          />
          顯示音標
        </label>
        <Field label="時區" hint={`影響「今天」從幾點開始與連續天數。裝置目前：${deviceTimeZone()}`}>
          <select value={f.timezone} onChange={(e) => set('timezone', e.target.value)}>
            <option value="">跟隨裝置</option>
            {TIMEZONES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </Field>
        {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
        <p className="muted small">改了就會自動儲存，下次開啟沿用。</p>
      </form>
      <Diagnostics />
      <p className="muted small center">
        內建字庫出處：{SEED_SOURCE}
        <br />
        版本 {__APP_VERSION__}
      </p>
    </>
  );
}

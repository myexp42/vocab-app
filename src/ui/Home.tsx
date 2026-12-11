import { useEffect, useState } from 'react';
import { useApp } from '../app/AppContext';
import { LEVEL_LABEL } from '../domain/catalog';
import type { WordbookSummary } from '../services/catalog';
import { SEED_LABEL, SEED_NOTE } from '../db/seed';
import { BackupBanner } from './Backup';
import { SessionService } from '../services/session';
import { effectiveTimeZone } from '../services/settings';
import { localDay } from '../lib/clock';
import type { Session } from '../domain/learning';
import type { TodayPlan } from '../services/progress';
import { kindsText, playSession, sanitizeConfig } from './Learn';
import { primeTts } from '../lib/tts';
import { Field, Notice, errorText } from './kit';

/** FLOW-001：首次使用只問必要設定 */
function Onboarding() {
  const { catalog, settings, saveSettings } = useApp();
  const [books, setBooks] = useState<WordbookSummary[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [dailyNew, setDailyNew] = useState(settings.daily_new);
  const [cap, setCap] = useState(settings.daily_review_cap);
  const [err, setErr] = useState('');

  useEffect(() => {
    catalog.listWordbooks().then(setBooks);
  }, [catalog]);

  return (
    <section className="panel" aria-labelledby="ob-title">
      <h2 id="ob-title">開始之前</h2>
      <p>先選要學的字庫和每天的份量，之後都可以在「設定」修改。</p>
      <fieldset className="stack">
        <legend>要學哪些字庫？</legend>
        {books.map((b) => (
          <label key={b.id} className="check">
            <input
              type="checkbox"
              checked={picked.includes(b.id)}
              onChange={(e) =>
                setPicked((p) => (e.target.checked ? [...p, b.id] : p.filter((x) => x !== b.id)))
              }
            />
            {b.name}（{b.entry_count} 字）
          </label>
        ))}
        <p className="muted small">
          內建字庫：{SEED_LABEL}。{SEED_NOTE}也可以先跳過，之後到「字庫」建立自己的字庫或匯入 Excel。
        </p>
      </fieldset>
      <div className="grid2">
        <Field label="每天新單字" hint="0 = 不學新字">
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={500}
            value={dailyNew}
            onChange={(e) => setDailyNew(Number(e.target.value))}
          />
        </Field>
        <Field label="每天最多複習" hint="0 = 不安排複習">
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={2000}
            value={cap}
            onChange={(e) => setCap(Number(e.target.value))}
          />
        </Field>
      </div>
      {err && <Notice kind="error">{err}</Notice>}
      <button
        className="btn primary big"
        onClick={() =>
          saveSettings({
            active_wordbook_ids: picked,
            daily_new: dailyNew,
            daily_review_cap: cap,
            onboarded: true,
          }).catch((e) => setErr(errorText(e)))
        }
      >
        完成設定
      </button>
    </section>
  );
}

/** FR-HOME-001～005：今日任務（M3） */
function TodayCard({ resumable }: { resumable: Session | null }) {
  const { settings, version, db, clock } = useApp();
  const [plan, setPlan] = useState<TodayPlan | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const tz = effectiveTimeZone(settings);
  useEffect(() => {
    new SessionService(db, clock, tz)
      .todayPlan(settings)
      .then(setPlan)
      .catch((e) => setErr(errorText(e)));
  }, [db, clock, tz, settings, version]);

  if (!plan)
    return (
      <section className="panel" aria-labelledby="today-title">
        <h2 id="today-title">今日任務</h2>
        {err ? <Notice kind="error">{err}</Notice> : <p className="muted">計算中…</p>}
      </section>
    );

  const tasks = plan.reviews.length + plan.news.length;
  // 今天的今日任務還沒做完：主要按鈕改成「繼續」，避免重複出同一批字
  const resumeToday =
    !!resumable &&
    resumable.config.plan === 'smart' &&
    (resumable.config.source ?? 'today') === 'today' &&
    resumable.local_day === localDay(clock.now(), tz);
  const start = async () => {
    if (settings.auto_play_audio) primeTts(); // 必須在第一個 await 之前（iOS）
    setBusy(true);
    setErr('');
    try {
      const s = await new SessionService(db, clock, tz).createTodaySession(settings);
      playSession(s.id);
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };

  return (
    <section className="panel" aria-labelledby="today-title" data-testid="today">
      <h2 id="today-title">今日任務</h2>
      {resumable && !resumeToday && (
        <Notice kind="info">
          上次的練習還沒做完（{resumable.cursor} / {resumable.total} 題）。<a href="#learn">繼續練習</a>
        </Notice>
      )}
      <ul className="stats">
        <li>
          <b data-testid="today-review">{plan.reviews.length}</b>
          <span>待複習</span>
        </li>
        <li>
          <b data-testid="today-new">{plan.news.length}</b>
          <span>新單字</span>
        </li>
        <li>
          <b data-testid="today-done">{plan.done_today}</b>
          <span>今天已完成</span>
        </li>
        <li>
          <b data-testid="today-rate">
            {plan.completion === null ? '—' : `${Math.round(plan.completion * 100)}%`}
          </b>
          <span>{plan.completion === null ? '尚未設定' : '今日完成率'}</span>
        </li>
        <li>
          <b data-testid="today-streak">{plan.streak}</b>
          <span>連續學習天數</span>
        </li>
      </ul>
      {resumeToday ? (
        <button
          className="btn primary big"
          onClick={() => {
            if (settings.auto_play_audio) primeTts();
            playSession(resumable.id);
          }}
        >
          繼續今日任務（{resumable.cursor} / {resumable.total} 題）
        </button>
      ) : tasks > 0 ? (
        <button className="btn primary big" onClick={start} disabled={busy}>
          開始今日任務（{tasks} 個字）
        </button>
      ) : (
        <p className="empty-title">{plan.done_today > 0 ? '今天的任務完成了 🎉' : '今天沒有要做的任務'}</p>
      )}
      {plan.notes.length > 0 && (
        <Notice kind="info">
          {plan.notes.map((n) => (
            <span key={n} className="block">
              {n}
            </span>
          ))}
        </Notice>
      )}
      {err && <Notice kind="error">{err}</Notice>}
      <p className="muted small">
        先複習到期的字，再學新字；每個字依學習階段自動選題型。答錯的字會隔幾題再出現，最後再集中複習一次。想自己選字庫和題型，請到{' '}
        <a href="#learn">學習</a>。
      </p>
    </section>
  );
}

const ORDER_TEXT = { original: '原始順序', random: '隨機', easy_first: '由易到難' } as const;

/** FR-HOME-002：快速開始，沿用上次學習頁的設定；要改就到學習頁 */
function QuickStart() {
  const { settings, db, clock } = useApp();
  const [names, setNames] = useState<string[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const last = settings.last_session;
  const tz = effectiveTimeZone(settings);
  const ids = last?.wordbook_ids.join('|') ?? '';
  useEffect(() => {
    if (!ids) return;
    Promise.all(ids.split('|').map((id) => db.wordbooks.get(id))).then((bs) =>
      setNames(bs.filter((b) => b && !b.archived_at).map((b) => b!.name)),
    );
  }, [db, ids]);
  if (!last || !names) return null;

  const start = async () => {
    if (settings.auto_play_audio) primeTts(); // 必須在第一個 await 之前（iOS）
    setBusy(true);
    setErr('');
    try {
      const s = await new SessionService(db, clock, tz).createSession(sanitizeConfig(last));
      playSession(s.id);
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };
  return (
    <section className="panel" aria-labelledby="quick-title" data-testid="quick-start">
      <h2 id="quick-title">快速開始</h2>
      <p>
        沿用上次的設定：{names.length ? names.join('、') : '（字庫已不存在）'}・{kindsText(last)}・
        {last.count} 個字・{ORDER_TEXT[last.order]}
      </p>
      <div className="row">
        <button className="btn primary" onClick={start} disabled={busy || !names.length}>
          用上次設定開始
        </button>
        <a className="btn" href="#learn">
          改設定
        </a>
      </div>
      {err && <Notice kind="error">{err}</Notice>}
    </section>
  );
}

export function HomePage() {
  const { catalog, settings, version, db, clock } = useApp();
  const [books, setBooks] = useState<WordbookSummary[]>([]);
  const [resumable, setResumable] = useState<Session | null>(null);
  useEffect(() => {
    catalog.listWordbooks().then(setBooks);
    new SessionService(db, clock, effectiveTimeZone(settings)).findResumable().then(setResumable);
  }, [catalog, version, db, clock, settings]);

  if (!settings.onboarded) return <Onboarding />;
  const active = books.filter((b) => settings.active_wordbook_ids.includes(b.id));

  return (
    <>
      <BackupBanner />
      <TodayCard resumable={resumable} />
      <QuickStart />
      <section className="panel" aria-labelledby="mine-title">
        <h2 id="mine-title">正在學的字庫</h2>
        <p className="muted small">
          每天新單字 {settings.daily_new === 0 ? '關閉' : `${settings.daily_new} 個`}、每天最多複習{' '}
          {settings.daily_review_cap === 0 ? '關閉' : `${settings.daily_review_cap} 個`}（可到「設定」修改）
        </p>
        {active.length === 0 ? (
          <p className="muted">
            還沒有選字庫。到 <a href="#prefs">設定</a> 選擇，或到 <a href="#books">字庫</a> 建立。
          </p>
        ) : (
          <ul className="plain">
            {active.map((b) => (
              <li key={b.id}>
                {b.name} <span className="tag">{LEVEL_LABEL[b.level]}</span> {b.entry_count} 字
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

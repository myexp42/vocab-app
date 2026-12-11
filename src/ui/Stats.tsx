import { useEffect, useState } from 'react';
import { useApp } from '../app/AppContext';
import { STATS } from '../config/app';
import { AnalyticsService, type Granularity, type Stats, type TrendBucket } from '../services/analytics';
import { effectiveTimeZone } from '../services/settings';
import { MODE_LABEL } from './Learn';
import { Notice, errorText, fmtDateTime } from './kit';

// SCR-11 統計（STAT-01／02）。所有數字由實際資料計算，沒有資料時顯示 0 或空狀態。

type Metric = 'attempts' | 'words' | 'minutes';
const METRIC_LABEL: Record<Metric, string> = { attempts: '題數', words: '單字數', minutes: '學習分鐘' };
const G_LABEL: Record<Granularity, string> = { day: '日', week: '週', month: '月' };

const pct = (r: number | null) => (r === null ? '—' : `${Math.round(r * 100)}%`);

export function StatsPage() {
  const { db, clock, settings, saveSettings, version } = useApp();
  const tz = effectiveTimeZone(settings);
  const g = settings.stats_granularity;
  const metric = settings.stats_metric;
  const [stats, setStats] = useState<Stats | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    new AnalyticsService(db, clock, tz)
      .stats(g)
      .then(setStats)
      .catch((e) => setErr(errorText(e)));
  }, [db, clock, tz, g, version]);

  if (err) return <Notice kind="error">{err}</Notice>;
  if (!stats) return <p className="muted">計算中…</p>;
  const o = stats.overview;
  if (o.learned === 0)
    return (
      <section className="panel empty" data-testid="empty-state">
        <p className="empty-title">還沒有學習紀錄</p>
        <p>
          做完第一輪練習後，這裡會顯示學習量、各字庫進度、各題型分數和常錯的字。
          <a href="#home">回首頁開始今日任務</a>
        </p>
      </section>
    );

  return (
    <>
      <section className="panel" aria-labelledby="ov-title" data-testid="stats-overview">
        <h2 id="ov-title">總覽</h2>
        <ul className="stats">
          <Stat label="已學單字" value={o.learned} id="learned" />
          <Stat label="已精熟" value={o.mastered} id="mastered" />
          <Stat label="待複習" value={o.due} id="due" />
          <Stat label="連續學習天數" value={o.streak} id="streak" />
          <Stat label="學習分鐘" value={o.total_minutes} id="minutes" />
          <Stat label="第一次就答對" value={pct(o.first_try_rate)} id="first-try" />
          <Stat label="最後完成" value={pct(o.final_rate)} id="final" />
          <Stat label="拼字用提示" value={pct(o.hint_rate)} id="hint" />
        </ul>
        <p className="muted small">
          「第一次就答對」只算選擇、拼字、聽力題的第一次作答（不含無法播放而跳過的題目）；學習時間每題最多算 5
          分鐘。
        </p>
      </section>

      <section className="panel" aria-labelledby="trend-title">
        <h2 id="trend-title">學習量</h2>
        <div className="row wrap">
          <div className="seg small" role="group" aria-label="區間">
            {(['day', 'week', 'month'] as Granularity[]).map((x) => (
              <button
                key={x}
                aria-pressed={g === x}
                className={g === x ? 'on' : undefined}
                onClick={() => saveSettings({ stats_granularity: x })}
              >
                {G_LABEL[x]}
              </button>
            ))}
          </div>
          <label>
            顯示{' '}
            <select value={metric} onChange={(e) => saveSettings({ stats_metric: e.target.value as Metric })}>
              {(Object.keys(METRIC_LABEL) as Metric[]).map((m) => (
                <option key={m} value={m}>
                  {METRIC_LABEL[m]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Bars data={stats.trend} metric={metric} />
      </section>

      <section className="panel" aria-labelledby="books-title">
        <h2 id="books-title">字庫進度</h2>
        <ul className="list progress-list">
          {stats.books.map((b) => (
            <li key={b.id}>
              <div className="row between">
                <strong>{b.name}</strong>
                <span className="muted small">
                  已學 {b.learned} / {b.total}・精熟 {b.mastered}・待複習 {b.due}
                </span>
              </div>
              <Meter
                label={`${b.name} 已學 ${b.total ? Math.round((b.learned / b.total) * 100) : 0}%`}
                value={b.total ? b.learned / b.total : 0}
                inner={b.total ? b.mastered / b.total : 0}
              />
            </li>
          ))}
        </ul>
        <p className="muted small">長條淺色的部分是已學、深色的部分是精熟。</p>
      </section>

      <section className="panel" aria-labelledby="modes-title">
        <h2 id="modes-title">各題型分數</h2>
        <ul className="list progress-list">
          {stats.modes.map((m) => (
            <li key={m.mode} data-testid={`mode-${m.mode}`}>
              <div className="row between">
                <strong>{MODE_LABEL[m.mode]}</strong>
                <span className="muted small">
                  {m.enough ? `${m.average} 分` : '資料不足'}・樣本 {m.samples} 個字
                </span>
              </div>
              <Meter
                label={`${MODE_LABEL[m.mode]} ${m.enough ? `${m.average} 分` : '資料不足'}`}
                value={m.enough ? (m.average ?? 0) / 100 : 0}
              />
            </li>
          ))}
        </ul>
        <p className="muted small">每種題型練過至少 {STATS.min_samples} 個字才顯示平均分數。</p>
      </section>

      <section className="panel" aria-labelledby="err-title">
        <h2 id="err-title">常錯的字</h2>
        <p data-testid="error-improve">
          進入錯題本 <strong>{stats.error_book.entered}</strong> 個字，已改善{' '}
          <strong>{stats.error_book.improved}</strong> 個。
          <a href="#review">到錯題本</a>
        </p>
        {stats.top_errors.length === 0 ? (
          <p className="muted">還沒有答錯過的字。</p>
        ) : (
          <table className="stack-table">
            <thead>
              <tr>
                <th>單字</th>
                <th>答錯次數</th>
                <th>最近答錯</th>
                <th>最弱題型</th>
              </tr>
            </thead>
            <tbody>
              {stats.top_errors.map((e) => (
                <tr key={e.lexeme_id}>
                  <td data-label="單字">
                    <span className="en">{e.word}</span> {e.meaning_zh}
                    {e.improved && <span className="tag ok">已改善</span>}
                  </td>
                  <td data-label="答錯次數">{e.error_count}</td>
                  <td data-label="最近答錯">{fmtDateTime(e.last_error_at, tz)}</td>
                  <td data-label="最弱題型">{e.weakest ? MODE_LABEL[e.weakest] : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

function Stat({ label, value, id }: { label: string; value: number | string; id: string }) {
  return (
    <li>
      <b data-testid={`stat-${id}`}>{value}</b>
      <span>{label}</span>
    </li>
  );
}

function Meter({ label, value, inner }: { label: string; value: number; inner?: number }) {
  return (
    <div className="meter" role="img" aria-label={label}>
      <span className="meter-a" style={{ width: `${Math.round(value * 100)}%` }} />
      {inner !== undefined && <span className="meter-b" style={{ width: `${Math.round(inner * 100)}%` }} />}
    </div>
  );
}

function Bars({ data, metric }: { data: TrendBucket[]; metric: Metric }) {
  const max = Math.max(1, ...data.map((d) => d[metric]));
  const total = data.reduce((t, d) => t + d[metric], 0);
  return (
    <>
      <ol className="bars" aria-label={`學習量（${METRIC_LABEL[metric]}）`} data-testid="trend">
        {data.map((d) => (
          <li key={d.key}>
            <span className="sr-only">
              {d.label}：{d[metric]} {METRIC_LABEL[metric]}
            </span>
            <span className="bar-v" aria-hidden="true">
              {d[metric] || ''}
            </span>
            <span className="bar" aria-hidden="true" style={{ height: `${(d[metric] / max) * 100}%` }} />
            <span className="bar-l" aria-hidden="true">
              {d.label}
            </span>
          </li>
        ))}
      </ol>
      <p className="muted small">
        這段期間合計 {total} {METRIC_LABEL[metric]}
      </p>
    </>
  );
}

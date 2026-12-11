import { useEffect, useState } from 'react';
import { useApp } from '../app/AppContext';
import { STAGES, type Stage } from '../domain/enums';
import { ProgressService, STAGE_LABEL, type WordProgress } from '../services/progress';
import { effectiveTimeZone } from '../services/settings';
import { MODE_LABEL } from './Learn';
import { Notice, errorText, fmtDateTime } from './kit';

// 單字的學習進度（7.4／7.5）與手動切換階段（AC-009）

export function WordProgressPanel({ lexemeId }: { lexemeId: string }) {
  const { db, clock, settings, bump, version } = useApp();
  const tz = effectiveTimeZone(settings);
  const svc = new ProgressService(db, clock, tz);
  const [wp, setWp] = useState<WordProgress | null>(null);
  const [editing, setEditing] = useState(false);
  const [stage, setStage] = useState<Stage | ''>('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    new ProgressService(db, clock, effectiveTimeZone(settings))
      .wordProgress(lexemeId)
      .then(setWp)
      .catch((e) => setErr(errorText(e)));
  }, [db, clock, settings, lexemeId, version]);

  if (!wp) return err ? <Notice kind="error">{err}</Notice> : null;
  const o = wp.overall;
  const auto = o?.auto_stage ?? 'NEW';

  const save = async (s: Stage | null) => {
    setErr('');
    try {
      await svc.setManualStage(lexemeId, s, reason);
      setEditing(false);
      setReason('');
      bump();
    } catch (e) {
      setErr(errorText(e));
    }
  };

  return (
    <section className="stack" aria-label="學習進度" data-testid="word-progress">
      <h3>學習進度</h3>
      <dl className="kv">
        <dt>階段</dt>
        <dd data-testid="stage">
          {STAGE_LABEL[wp.effective_stage]}
          {o?.manual_stage && <span className="tag">手動</span>}
        </dd>
        {o?.manual_stage && o.manual_stage !== auto && (
          <>
            <dt>系統判定</dt>
            <dd className="stage-diff">{STAGE_LABEL[auto]}（與手動設定不同）</dd>
          </>
        )}
        {o?.manual_stage && (
          <>
            <dt>手動原因</dt>
            <dd>
              {o.manual_reason}
              {o.manual_changed_at && (
                <span className="muted small">（{fmtDateTime(o.manual_changed_at, tz)}）</span>
              )}
            </dd>
          </>
        )}
        <dt>整體掌握度</dt>
        <dd>{o ? Math.round(o.overall) : 0} / 100</dd>
        {wp.modes.map((m) => (
          <ModeRow key={m.id} label={MODE_LABEL[m.mode]} score={m.score} due={m.due_at} tz={tz} />
        ))}
        {wp.modes.length === 0 && (
          <>
            <dt>作答紀錄</dt>
            <dd className="muted">還沒練習過</dd>
          </>
        )}
      </dl>
      {!editing ? (
        <div className="row">
          <button className="btn small" onClick={() => (setEditing(true), setStage(o?.manual_stage ?? auto))}>
            手動調整階段
          </button>
          {o?.manual_stage && (
            <button className="btn small" onClick={() => save(null)}>
              改回自動判定
            </button>
          )}
        </div>
      ) : (
        <div className="stack">
          <label>
            階段{' '}
            <select value={stage} onChange={(e) => setStage(e.target.value as Stage)}>
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {STAGE_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label>
            原因（必填）
            <input
              value={reason}
              maxLength={200}
              onChange={(e) => setReason(e.target.value)}
              placeholder="例如：已經很熟了"
            />
          </label>
          <p className="muted small">
            手動階段會決定今日任務出的題型；系統仍會持續計算自動階段，兩者不同時會提示。
          </p>
          <div className="row">
            <button className="btn primary small" onClick={() => stage && save(stage)}>
              儲存
            </button>
            <button className="btn small" onClick={() => setEditing(false)}>
              取消
            </button>
          </div>
        </div>
      )}
      {err && <Notice kind="error">{err}</Notice>}
    </section>
  );
}

function ModeRow({
  label,
  score,
  due,
  tz,
}: {
  label: string;
  score: number;
  due: string | null;
  tz: string;
}) {
  return (
    <>
      <dt>{label}</dt>
      <dd>
        {Math.round(score)} 分{due && <span className="muted small">，下次複習 {fmtDateTime(due, tz)}</span>}
      </dd>
    </>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../app/AppContext';
import { FavoriteStar } from './Favorites';
import { POS_LABEL } from '../domain/catalog';
import { DomainError, type Mode, type SelfRating } from '../domain/enums';
import type {
  McqDirection,
  ModePlan,
  Session,
  SessionConfig,
  SessionItem,
  SubmitInput,
  SubmitResult,
} from '../domain/learning';
import type { HintEvent } from '../algorithms/scoring';
import { partialReveal, type DiffOp } from '../algorithms/spelling';
import { SessionService, type SessionSummary } from '../services/session';
import type { WordbookSummary } from '../services/catalog';
import { effectiveTimeZone } from '../services/settings';
import { newId } from '../lib/id';
import { createRng, shuffled } from '../lib/random';
import { primeTts, speak, stopSpeaking } from '../lib/tts';
import { Field, Notice, errorText } from './kit';

// SCR-06 設定、SCR-07 作答、SCR-08 回饋、SCR-09 結果（M2）

export const MODE_LABEL: Record<Mode, string> = {
  en_to_zh: '英翻中',
  zh_to_en: '中翻英',
  mcq: '四選一',
  spelling: '拼字',
  listening: '聽力',
  flashcard: '單字卡',
  tiles: '字母排列',
};
const RATING_LABEL: Record<SelfRating, string> = { remembered: '記得', fuzzy: '模糊', unknown: '不會' };
const SOURCE_LABEL = { today: '今日任務', errors: '錯題練習', favorites: '收藏練習' } as const;
const HINT_NOTE = '使用提示仍可繼續作答，但本題熟悉度增幅會較低。';

/** 學習頁可勾選的題型（四選一拆成兩個方向；見 ADR-004） */
type Kind = 'mcq_en_zh' | 'mcq_zh_en' | 'spelling' | 'listening' | 'tiles';
const KINDS: { key: Kind; label: string; desc: string }[] = [
  { key: 'mcq_en_zh', label: '四選一：英選中', desc: '看英文，從四個中文選出意思' },
  { key: 'mcq_zh_en', label: '四選一：中選英', desc: '看中文，從四個英文選出正確的字' },
  { key: 'spelling', label: '拼字', desc: '看中文拼出英文' },
  { key: 'listening', label: '聽力', desc: '聽發音選出單字' },
  { key: 'tiles', label: '字母排列', desc: '把打亂的字母排成英文（另計分數，不算入拼字）' },
];

function kindsFromConfig(c: SessionConfig | null | undefined): Kind[] {
  if (!c) return ['mcq_en_zh', 'mcq_zh_en'];
  const out: Kind[] = [];
  if (c.modes.includes('mcq')) {
    const dirs = c.mcq_directions?.length ? c.mcq_directions : (['en_zh', 'zh_en'] as const);
    for (const d of dirs) out.push(d === 'en_zh' ? 'mcq_en_zh' : 'mcq_zh_en');
  }
  if (c.modes.includes('spelling')) out.push('spelling');
  if (c.modes.includes('listening')) out.push('listening');
  if (c.modes.includes('tiles')) out.push('tiles');
  return out.length ? out : ['mcq_en_zh', 'mcq_zh_en'];
}

function configModes(kinds: Kind[]): Pick<SessionConfig, 'modes' | 'mcq_directions'> {
  const dirs = kinds
    .filter((k) => k.startsWith('mcq_'))
    .map((k) => (k === 'mcq_en_zh' ? 'en_zh' : 'zh_en') as McqDirection);
  const modes: Mode[] = [
    ...(dirs.length ? (['mcq'] as Mode[]) : []),
    ...kinds.filter((k): k is 'spelling' | 'listening' | 'tiles' => !k.startsWith('mcq_')),
  ];
  return dirs.length ? { modes, mcq_directions: dirs } : { modes };
}

/** 題型的顯示文字（首頁快速開始用） */
export function kindsText(c: SessionConfig): string {
  return kindsFromConfig(c)
    .map((k) => KINDS.find((x) => x.key === k)!.label)
    .join('、');
}

/** 舊設定可能含已拿掉的模式：只保留目前開放的（ADR-004） */
export function sanitizeConfig(c: SessionConfig): SessionConfig {
  return { ...c, ...configModes(kindsFromConfig(c)) };
}

function itemLabel(item: SessionItem): string {
  if (item.mode === 'mcq') return item.direction === 'en_zh' ? '四選一：英選中' : '四選一：中選英';
  return MODE_LABEL[item.mode];
}

function useSessionService() {
  const { db, clock, settings } = useApp();
  const tz = effectiveTimeZone(settings);
  return useMemo(() => new SessionService(db, clock, tz), [db, clock, tz]);
}

type View = { k: 'setup' } | { k: 'play'; id: string } | { k: 'summary'; id: string };

/** 從其他頁（首頁今日任務）直接開始作答：記下要播放的 session，再切到學習頁 */
let pendingPlay: string | null = null;
export function playSession(id: string): void {
  pendingPlay = id;
  location.hash = '#learn';
}

export function LearnPage() {
  const svc = useSessionService();
  const { saveSettings, settings } = useApp();
  const [view, setView] = useState<View>(() =>
    pendingPlay ? { k: 'play', id: pendingPlay } : { k: 'setup' },
  );
  useEffect(() => {
    pendingPlay = null;
  }, []);
  const [resumable, setResumable] = useState<Session | null>(null);
  const [lastConfig, setLastConfig] = useState<SessionConfig | null>(null);

  useEffect(() => {
    svc.findResumable().then(setResumable);
  }, [svc, view]);

  if (view.k === 'play')
    return (
      <Player
        sessionId={view.id}
        onFinished={(id) => setView({ k: 'summary', id })}
        onPaused={() => setView({ k: 'setup' })}
      />
    );
  if (view.k === 'summary')
    return (
      <SummaryView
        sessionId={view.id}
        onAgain={async (cfg) => {
          if (settings.auto_play_audio) primeTts();
          const s = await svc.createSession(cfg);
          setView({ k: 'play', id: s.id });
        }}
        onBack={() => setView({ k: 'setup' })}
      />
    );
  return (
    <>
      {resumable && (
        <section className="panel" aria-labelledby="resume-title">
          <h2 id="resume-title">上次還沒做完</h2>
          <p>
            {resumable.config.plan === 'smart'
              ? SOURCE_LABEL[resumable.config.source ?? 'today']
              : resumable.config.modes.map((m) => MODE_LABEL[m]).join('、')}
            ，已完成 {resumable.cursor} / {resumable.total} 題{resumable.status === 'PAUSED' && '（已暫停）'}
          </p>
          <div className="row">
            <button
              className="btn primary"
              onClick={() => {
                if (settings.auto_play_audio) primeTts();
                setView({ k: 'play', id: resumable.id });
              }}
            >
              繼續
            </button>
            <button
              className="btn"
              onClick={async () => {
                await svc.abandon(resumable.id);
                setResumable(null);
              }}
            >
              結束這一輪
            </button>
          </div>
          <p className="muted small">結束這一輪不會刪除已經作答的紀錄。</p>
        </section>
      )}
      <SetupForm
        initial={lastConfig}
        onStart={async (cfg) => {
          if (settings.auto_play_audio) primeTts(); // 必須在第一個 await 之前（iOS）
          setLastConfig(cfg);
          const s = await svc.createSession(cfg);
          await saveSettings({ last_session: cfg, order: cfg.order });
          setView({ k: 'play', id: s.id });
        }}
      />
    </>
  );
}

// ---------- SCR-06 設定 ----------

function SetupForm({
  initial,
  onStart,
}: {
  initial: SessionConfig | null;
  onStart: (c: SessionConfig) => Promise<void>;
}) {
  const { catalog, settings, version, saveSettings } = useApp();
  const svc = useSessionService();
  // 沿用上次開始練習的設定（存在設定裡，關掉 App 也記得；FR-HOME-002）
  const init = initial ?? settings.last_session;
  const [books, setBooks] = useState<WordbookSummary[]>([]);
  const [wbIds, setWbIds] = useState<string[]>(init?.wordbook_ids ?? settings.active_wordbook_ids);
  const [kinds, setKinds] = useState<Kind[]>(kindsFromConfig(init));
  const [plan, setPlan] = useState<ModePlan>(init?.plan === 'all_modes' ? 'all_modes' : 'mixed');
  const [count, setCount] = useState(init?.count ?? 10);
  const [order, setOrder] = useState<SessionConfig['order']>(initial?.order ?? settings.order); // 順序以設定為準（設定頁與這裡共用）;
  const [available, setAvailable] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    catalog.listWordbooks().then(setBooks);
  }, [catalog, version]);
  useEffect(() => {
    let alive = true;
    svc.availableCount(wbIds).then((n) => alive && setAvailable(n));
    return () => {
      alive = false;
    };
  }, [svc, wbIds]);

  const toggle = <T,>(list: T[], v: T, on: boolean) => (on ? [...list, v] : list.filter((x) => x !== v));
  const effPlan: ModePlan = kinds.length <= 1 ? 'single' : plan;

  // 選項一改就記住（不必等按「開始」）；單字數不合法時先不存
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const n = Number.isInteger(count) && count >= 1 && count <= 200 ? count : null;
    void saveSettings({
      order,
      last_session: {
        wordbook_ids: wbIds,
        ...configModes(kinds),
        plan: kinds.length <= 1 ? 'single' : plan,
        count: n ?? settings.last_session?.count ?? 10,
        order,
      },
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wbIds, kinds, plan, count, order]);
  const questions = Math.min(count, available ?? 0) * (effPlan === 'all_modes' ? kinds.length : 1);

  return (
    <form
      className="panel stack"
      aria-labelledby="setup-title"
      onSubmit={async (e) => {
        e.preventDefault();
        setErr('');
        setBusy(true);
        try {
          await onStart({ wordbook_ids: wbIds, ...configModes(kinds), plan: effPlan, count, order });
        } catch (er) {
          setErr(errorText(er));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 id="setup-title">開始練習</h2>
      <fieldset className="stack">
        <legend>字庫</legend>
        {books.map((b) => (
          <label key={b.id} className="check">
            <input
              type="checkbox"
              checked={wbIds.includes(b.id)}
              onChange={(e) => setWbIds(toggle(wbIds, b.id, e.target.checked))}
            />
            {b.name}（{b.entry_count} 字）
          </label>
        ))}
        <p className="muted small" aria-live="polite">
          可練習的單字：{available ?? '…'} 個（同一個字在多個字庫只算一次）
        </p>
      </fieldset>
      <fieldset className="stack">
        <legend>學習模式</legend>
        {KINDS.map((k) => (
          <label key={k.key} className="check">
            <input
              type="checkbox"
              checked={kinds.includes(k.key)}
              onChange={(e) => setKinds(toggle(kinds, k.key, e.target.checked))}
            />
            <span>
              <strong>{k.label}</strong> <span className="muted small">{k.desc}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {kinds.length > 1 && (
        <fieldset className="stack">
          <legend>多種模式怎麼安排</legend>
          <label className="check">
            <input type="radio" name="plan" checked={plan === 'mixed'} onChange={() => setPlan('mixed')} />
            混合：每個字輪流用其中一種模式
          </label>
          <label className="check">
            <input
              type="radio"
              name="plan"
              checked={plan === 'all_modes'}
              onChange={() => setPlan('all_modes')}
            />
            同一個字練所有選的模式（題目分散，不會連續出現）
          </label>
        </fieldset>
      )}
      <div className="grid2">
        <Field label="單字數">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={200}
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
          />
        </Field>
        <Field label="順序">
          <select value={order} onChange={(e) => setOrder(e.target.value as SessionConfig['order'])}>
            <option value="original">字庫原順序</option>
            <option value="random">隨機</option>
            <option value="easy_first">由易到難</option>
          </select>
        </Field>
      </div>
      {available !== null && count > available && available > 0 && (
        <Notice kind="info">
          只有 {available} 個單字可練，這一輪會用 {available} 個。
        </Notice>
      )}
      <p className="muted">這一輪共 {questions} 題。</p>
      {err && <Notice kind="error">{err}</Notice>}
      <button
        className="btn primary big"
        type="submit"
        disabled={busy || !wbIds.length || !kinds.length || !available}
      >
        開始
      </button>
    </form>
  );
}

// ---------- SCR-07／08 作答與回饋 ----------

interface ItemState {
  item: SessionItem;
  phase: 'answer' | 'feedback';
  result: SubmitResult | null;
}

function maskWord(text: string, word: string): string {
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(esc, 'gi'), '＿＿＿');
}

function Player({
  sessionId,
  onFinished,
  onPaused,
}: {
  sessionId: string;
  onFinished: (id: string) => void;
  onPaused: () => void;
}) {
  const { settings, bump } = useApp();
  const svc = useSessionService();
  const [session, setSession] = useState<Session | null>(null);
  const [st, setSt] = useState<ItemState | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  // 每題的作答狀態
  const [text, setText] = useState('');
  const [hints, setHints] = useState<HintEvent[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [plays, setPlays] = useState(0);
  const [slow, setSlow] = useState(false);
  const [audioFail, setAudioFail] = useState(false);
  const [lastStep, setLastStep] = useState(false);
  const shownAt = useRef(0);
  const revealAt = useRef<number | null>(null);
  const keyRef = useRef(newId());

  const resetItem = () => {
    setText('');
    setHints([]);
    setRevealed(false);
    setPlays(0);
    setSlow(false);
    setAudioFail(false);
    shownAt.current = performance.now();
    revealAt.current = null;
    keyRef.current = newId();
  };

  const load = useCallback(async () => {
    let s = await svc.getSession(sessionId);
    if (s.status === 'PAUSED') s = await svc.resume(sessionId);
    if (s.status === 'COMPLETED' || s.status === 'ABANDONED') return onFinished(sessionId);
    const cur = await svc.currentItem(sessionId);
    if (!cur) return onFinished(sessionId);
    const done = await svc.isItemDone(cur.item);
    const result = done ? await svc.lastResult(cur.item.id) : null;
    const last = await svc.isLastStep(sessionId);
    // 全部讀完才一次更新畫面，避免題號和題目短暫不一致
    setErr('');
    resetItem();
    setLastStep(last);
    setSession(s);
    setSt({ item: cur.item, phase: done ? 'feedback' : 'answer', result });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc, sessionId]);

  useEffect(() => {
    void Promise.resolve().then(load);
    return () => stopSpeaking();
  }, [load]);

  const item = st?.item;
  const play = useCallback(
    async (opts: { slowly?: boolean; counted?: boolean; word?: string } = {}) => {
      if (!item) return;
      try {
        if (opts.counted) {
          setPlays((p) => p + 1);
          if (opts.slowly) setSlow(true);
        }
        await speak(opts.word ?? item.word, { slow: opts.slowly });
        setAudioFail(false);
      } catch {
        if (item.mode === 'listening') setAudioFail(true);
      }
    },
    [item],
  );

  // 自動播放（iPhone 需要使用者先點過畫面才會出聲；失敗不影響作答）
  useEffect(() => {
    if (!item || st?.phase !== 'answer' || !settings.auto_play_audio) return;
    const t = setTimeout(() => {
      if (item.mode === 'listening') void play({ counted: true });
      else if (
        item.mode === 'en_to_zh' ||
        item.mode === 'flashcard' ||
        item.mode === 'spelling' || // 拼字：開頭自動念一次不算提示；主動按「聽發音」才算
        item.mode === 'tiles' ||
        (item.mode === 'mcq' && item.direction === 'en_zh')
      )
        speak(item.word).catch(() => undefined); // 看英文的題目：先唸一次（初學「四選一英選中＋發音」）
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);

  async function submit(input: Omit<SubmitInput, 'idempotency_key' | 'latency_ms'>) {
    if (!item || busy) return;
    setBusy(true);
    setErr('');
    const now = performance.now();
    const subjective = input.self_rating !== undefined;
    const latency =
      subjective && revealAt.current ? revealAt.current - shownAt.current : now - shownAt.current;
    try {
      const r = await svc.submitAttempt(sessionId, item.id, {
        idempotency_key: keyRef.current,
        latency_ms: latency,
        reveal_ms: subjective && revealAt.current ? now - revealAt.current : undefined,
        hint_events: hints,
        audio_play_count: plays,
        slow_audio: slow,
        ...input,
      });
      keyRef.current = newId();
      setLastStep(await svc.isLastStep(sessionId));
      setSt({ item, phase: 'feedback', result: r });
      bump();
      // 答錯時再唸一次正確發音；按「跳過」不唸
      if (item.mode !== 'listening' && r.correct === false && r.attempt.error_type !== 'skipped')
        speak(item.word).catch(() => undefined);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function next() {
    if (busy) return;
    setBusy(true);
    try {
      const s = await svc.advance(sessionId);
      if (s.status === 'COMPLETED') return onFinished(sessionId);
      await load();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function retry() {
    if (!item) return;
    setText('');
    setHints([]);
    shownAt.current = performance.now();
    keyRef.current = newId();
    setSt({ item, phase: 'answer', result: st?.result ?? null });
  }

  // 答題後自動前進（設定 > 0 毫秒，且不能再重試時）
  useEffect(() => {
    if (st?.phase !== 'feedback' || st.result?.can_retry || settings.feedback_dwell_ms <= 0) return;
    const t = setTimeout(() => void next(), settings.feedback_dwell_ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st?.phase, st?.item.id]);

  // 鍵盤：Enter 送出／下一題，數字鍵選選項或自評
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!st || e.isComposing) return;
      const target = e.target as HTMLElement;
      if (e.key === 'Enter' && st.phase === 'feedback' && target.tagName !== 'BUTTON') {
        e.preventDefault();
        if (st.result?.can_retry) retry();
        else void next();
        return;
      }
      if (st.phase !== 'answer' || target.tagName === 'INPUT') return;
      const n = Number(e.key);
      if (!Number.isInteger(n) || n < 1) return;
      if (st.item.choices && n <= st.item.choices.length) void submit({ answer: st.item.choices[n - 1]!.id });
      else if (revealed && n <= 3)
        void submit({ self_rating: (['remembered', 'fuzzy', 'unknown'] as const)[n - 1] });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  if (!session || !st || !item)
    return (
      <section className="panel">
        <p className="muted">載入中…</p>
        {err && <Notice kind="error">{err}</Notice>}
      </section>
    );

  const subjective = item.mode === 'en_to_zh' || item.mode === 'zh_to_en' || item.mode === 'flashcard';
  const canHint =
    (item.mode === 'spelling' || item.mode === 'zh_to_en' || item.mode === 'tiles') &&
    settings.hint_policy !== 'off';

  return (
    <div className="player">
      <div className="player-head">
        <span className="tag">{itemLabel(item)}</span>
        {item.phase === 'requeue' && <span className="tag phase-tag">錯題再練</span>}
        {item.phase === 'review' && <span className="tag phase-tag">輪末複習</span>}
        <span className="progress-text" aria-label={`第 ${session.cursor + 1} 題，共 ${session.total} 題`}>
          {session.cursor + 1} / {session.total}
        </span>
        <button
          className="btn small"
          onClick={async () => {
            stopSpeaking();
            await svc.pause(sessionId).catch(() => undefined);
            onPaused();
          }}
        >
          暫停
        </button>
      </div>
      <div className="bar" aria-hidden="true">
        <i style={{ width: `${(session.cursor / session.total) * 100}%` }} />
      </div>

      <section className="panel card" aria-live="polite">
        {/* 題幹 */}
        {item.mode === 'en_to_zh' ||
        item.mode === 'flashcard' ||
        (item.mode === 'mcq' && item.direction === 'en_zh') ? (
          <div className="prompt">
            <p className="q-label">
              {item.mode === 'mcq' ? '這個字是什麼意思？' : '這個字是什麼意思？想好再看答案'}
            </p>
            <p className="q-word en">{item.word}</p>
            <SpeakButton onClick={() => play()} />
          </div>
        ) : item.mode === 'listening' ? (
          <div className="prompt">
            <p className="q-label">聽發音，選出你聽到的單字</p>
            {audioFail ? (
              <Notice kind="warn">
                <p>發音目前無法播放。本題不計分，你可以重試或跳過。</p>
                <div className="row">
                  <button className="btn small" onClick={() => play({ counted: true })}>
                    重試
                  </button>
                  <button
                    className="btn small"
                    onClick={() => submit({ technical_skip: true })}
                    disabled={st.phase !== 'answer'}
                  >
                    跳過本題（不計分）
                  </button>
                </div>
              </Notice>
            ) : (
              <div className="row center-row">
                <button
                  className="btn primary big-audio"
                  onClick={() => play({ counted: true })}
                  aria-label="播放發音"
                >
                  ▶ 播放
                </button>
                <button className="btn" onClick={() => play({ counted: true, slowly: true })}>
                  慢速
                </button>
              </div>
            )}
            <p className="muted small">
              已播放 {plays} 次{slow && '（用過慢速）'}
            </p>
          </div>
        ) : (
          <div className="prompt">
            <p className="q-label">
              {item.mode === 'spelling'
                ? '拼出這個字'
                : item.mode === 'tiles'
                  ? '把字母排成這個字'
                  : item.mode === 'mcq'
                    ? '英文是哪一個？'
                    : '英文怎麼說？想好再看答案'}
            </p>
            <p className="q-word">
              <span className="tag">{POS_LABEL[item.part_of_speech]}</span> {item.meaning_zh}
            </p>
            {item.example_en && item.mode !== 'mcq' && (
              <p className="muted example">{maskWord(item.example_en, item.word)}</p>
            )}
          </div>
        )}

        {/* 作答區 */}
        {st.phase === 'answer' && (
          <>
            {canHint && (
              <HintBar
                word={item.word}
                hints={hints}
                policy={settings.hint_policy}
                onHint={(h) => setHints((x) => [...x, h])}
                kind={item.mode === 'spelling' ? 'spelling' : item.mode === 'tiles' ? 'tiles' : 'plain'}
                onSpeak={() => play()}
                elapsed={() => Math.round(performance.now() - shownAt.current)}
              />
            )}

            {item.choices && !(item.mode === 'listening' && audioFail) && (
              <div className="choices" role="group" aria-label="選項">
                {item.choices.map((c, i) => (
                  <button
                    key={c.id}
                    className={`btn choice ${item.direction === 'en_zh' ? '' : 'en'}`}
                    disabled={busy}
                    onClick={() => submit({ answer: c.id })}
                  >
                    <span className="kbd">{i + 1}</span> {c.text}
                  </button>
                ))}
              </div>
            )}

            {item.mode === 'tiles' && (
              <TilesBoard
                // 換題、重試、用首字母提示時重新開始（首字母提示會清掉已排的並鎖住第一格）
                key={`${item.id}:${st.result?.attempt.attempt_no ?? 0}:${hints.some((h) => h.type === 'first_letter')}`}
                seedKey={`${item.id}:${st.result?.attempt.attempt_no ?? 0}`}
                word={item.word}
                firstLetter={hints.some((h) => h.type === 'first_letter')}
                extra={settings.tiles_extra_letters}
                judge={settings.tiles_judge}
                busy={busy}
                onSubmit={(answer) => submit({ answer })}
              />
            )}

            {item.mode === 'spelling' && (
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (text.trim()) void submit({ answer: text });
                }}
              >
                <input
                  aria-label="輸入英文"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  autoCapitalize="off"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                />
                <button className="btn primary" type="submit" disabled={!text.trim() || busy}>
                  送出
                </button>
              </form>
            )}

            {subjective && !revealed && (
              <div className="row">
                <button
                  className="btn primary big"
                  onClick={() => {
                    revealAt.current = performance.now();
                    setRevealed(true);
                    if (item.mode !== 'en_to_zh') speak(item.word).catch(() => undefined);
                  }}
                >
                  {item.mode === 'flashcard' ? '翻面' : '顯示答案'}
                </button>
              </div>
            )}

            {subjective && revealed && (
              <>
                <AnswerCard item={item} showPhonetic={settings.show_phonetic} onSpeak={() => play()} />
                <p className="q-label">你記得嗎？</p>
                <div className="ratings" role="group" aria-label="自我評估">
                  {(['remembered', 'fuzzy', 'unknown'] as const).map((r, i) => (
                    <button
                      key={r}
                      className={`btn rating ${r}`}
                      disabled={busy}
                      onClick={() => submit({ self_rating: r })}
                    >
                      <span className="kbd">{i + 1}</span> {RATING_LABEL[r]}
                    </button>
                  ))}
                </div>
              </>
            )}

            <div className="row end">
              <button className="btn small ghost" disabled={busy} onClick={() => submit({ skipped: true })}>
                跳過
              </button>
            </div>
          </>
        )}

        {/* 回饋 */}
        {st.phase === 'feedback' && st.result && (
          <Feedback
            item={item}
            result={st.result}
            showPhonetic={settings.show_phonetic}
            onSpeak={() => play()}
          />
        )}
        {err && <Notice kind="error">{err}</Notice>}
      </section>

      {st.phase === 'feedback' && (
        <div className="row">
          {st.result?.can_retry && (
            <button className="btn" onClick={retry}>
              再試一次
            </button>
          )}
          <button className="btn primary big" onClick={next} disabled={busy} autoFocus>
            {lastStep ? '看結果' : '下一題'}
          </button>
        </div>
      )}
    </div>
  );
}

function SpeakButton({
  onClick,
  label = '播放發音',
  children = '🔊 發音',
}: {
  onClick: () => unknown;
  label?: string;
  children?: ReactNode;
}) {
  // 按下立刻顯示「播放中」，念完才恢復；連點時以最後一次為準
  const [playing, setPlaying] = useState(false);
  const seq = useRef(0);
  function handle() {
    const n = ++seq.current;
    setPlaying(true);
    void Promise.resolve(onClick()).finally(() => {
      if (seq.current === n) setPlaying(false);
    });
  }
  return (
    <button
      className={'btn small speak' + (playing ? ' playing' : '')}
      onClick={handle}
      aria-label={label}
      aria-busy={playing}
    >
      {playing ? '🔊 播放中…' : children}
    </button>
  );
}

/** 字母排列的方塊（ADR-009）：每題、每次重試依題目 id 決定打亂順序，可重現 */
const isLetter = (c: string) => /[A-Za-z]/.test(c);
function seedOf(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return h >>> 0;
}
export function tilesFor(word: string, extra: number, key: string): string[] {
  const rng = createRng(seedOf(key));
  const letters = [...word].filter(isLetter);
  const pool = [...letters];
  for (let i = 0; i < extra; i++) pool.push('abcdefghiklmnoprstuwy'[Math.floor(rng() * 21)]!);
  let out = shuffled(pool, rng);
  // 打亂後剛好是正解就再洗一次（只有一個字母的字例外）
  for (let n = 0; n < 5 && out.slice(0, letters.length).join('') === letters.join('') && pool.length > 1; n++)
    out = shuffled(pool, rng);
  return out;
}

function TilesBoard({
  word,
  seedKey,
  firstLetter,
  extra,
  judge,
  busy,
  onSubmit,
}: {
  word: string;
  /** 決定打亂順序（同一題同一次作答固定） */
  seedKey: string;
  /** 用了「第一個字母」提示：第一格固定填好 */
  firstLetter: boolean;
  extra: number;
  judge: 'auto' | 'submit';
  busy: boolean;
  onSubmit: (answer: string) => unknown;
}) {
  const chars = useMemo(() => [...word], [word]);
  const tiles = useMemo(() => tilesFor(word, extra, seedKey), [word, extra, seedKey]);
  const firstIdx = chars.findIndex(isLetter);
  // slots[i]：第 i 個字元放的是哪個方塊（-1 = 空）；非字母（空白、連字號）不用排
  const locked = firstLetter ? firstIdx : -1;
  const [slots, setSlots] = useState<number[]>(() =>
    chars.map((_, i) => (i === locked ? tiles.findIndex((ch) => ch === chars[i]) : -1)),
  );
  const sent = useRef(false);

  const used = new Set(slots.filter((t) => t >= 0));
  const open = chars.map((c, i) => (isLetter(c) && slots[i] === -1 ? i : -1)).filter((i) => i >= 0);
  const full = open.length === 0;
  const answer = chars.map((c, i) => (isLetter(c) ? (tiles[slots[i]!] ?? '') : c)).join('');

  function send() {
    if (!full || busy || sent.current) return;
    sent.current = true;
    void Promise.resolve(onSubmit(answer)).finally(() => (sent.current = false));
  }
  useEffect(() => {
    if (!full || judge !== 'auto') return;
    const t = setTimeout(send, 350); // 讓孩子看到最後一個字母放上去
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full, judge]);

  const place = (t: number) => {
    if (busy || full || used.has(t)) return;
    setSlots((s) => s.map((v, i) => (i === open[0] ? t : v)));
  };
  const remove = (i: number) => {
    if (busy || i === locked) return;
    setSlots((s) => s.map((v, k) => (k === i ? -1 : v)));
  };
  const clear = () => setSlots((s) => s.map((v, i) => (i === locked ? v : -1)));

  return (
    <div className="tiles-board">
      <div className="slots" role="group" aria-label="答案格">
        {chars.map((c, i) =>
          !isLetter(c) ? (
            c === ' ' ? (
              <span key={i} className="gap" aria-hidden="true" />
            ) : (
              <span key={i} className="fixed en">
                {c}
              </span>
            )
          ) : (
            <button
              key={i}
              type="button"
              className={
                'slot en' +
                (slots[i] === -1 ? ' empty' : '') +
                (i === open[0] ? ' next' : '') +
                (i === locked ? ' locked' : '')
              }
              onClick={() => remove(i)}
              aria-label={`第 ${i + 1} 格：${slots[i] === -1 ? '空' : tiles[slots[i]!]}`}
            >
              {slots[i] === -1 ? '' : tiles[slots[i]!]}
            </button>
          ),
        )}
      </div>
      <div className="tiles" role="group" aria-label="字母">
        {tiles.map((ch, t) => (
          <button
            key={t}
            type="button"
            className={'tile en' + (used.has(t) ? ' used' : '')}
            disabled={used.has(t) || busy}
            onClick={() => place(t)}
            aria-label={`字母 ${ch}`}
          >
            {ch}
          </button>
        ))}
      </div>
      <div className="row center-row">
        <button type="button" className="btn small" onClick={clear} disabled={busy}>
          清除
        </button>
        {judge === 'submit' && (
          <button type="button" className="btn primary" onClick={send} disabled={!full || busy}>
            送出
          </button>
        )}
      </div>
    </div>
  );
}

function HintBar({
  word,
  hints,
  policy,
  onHint,
  kind,
  onSpeak,
  elapsed,
}: {
  word: string;
  hints: HintEvent[];
  policy: 'ask' | 'allow' | 'off';
  onHint: (h: HintEvent) => void;
  /** spelling：聽發音、字數、首字母、部分字母；tiles：聽發音、首字母（填入第一格）；plain：字數、首字母 */
  kind: 'spelling' | 'tiles' | 'plain';
  onSpeak: () => unknown;
  elapsed: () => number;
}) {
  const has = (t: string) => hints.some((h) => h.type === t);
  const take = (type: 'length' | 'first_letter' | 'partial_reveal' | 'audio') =>
    onHint({ type, at_ms: elapsed() });
  const letters = word.replace(/[^A-Za-z]/g, '').length;
  // 聽發音可以一直按；提示只記一次
  const listen = () => {
    if (!has('audio')) take('audio');
    return onSpeak();
  };
  const audioOk = kind !== 'plain';
  const lengthOk = kind !== 'tiles';
  const partialOk = kind === 'spelling';
  const unused =
    (lengthOk && !has('length')) ||
    !has('first_letter') ||
    (audioOk && !has('audio')) ||
    (partialOk && !has('partial_reveal'));
  return (
    <div className="hints">
      <div className="row">
        {audioOk && (
          <SpeakButton onClick={listen} label="提示：聽發音">
            {has('audio') ? '🔊 再聽一次' : '提示：🔊 聽發音'}
          </SpeakButton>
        )}
        {lengthOk && !has('length') && (
          <button className="btn small" onClick={() => take('length')}>
            提示：字數
          </button>
        )}
        {!has('first_letter') && (
          <button className="btn small" onClick={() => take('first_letter')}>
            提示：第一個字母
          </button>
        )}
        {partialOk && !has('partial_reveal') && (
          <button className="btn small" onClick={() => take('partial_reveal')}>
            提示：顯示部分字母
          </button>
        )}
        {policy === 'ask' && unused && <span className="muted small hint-note">{HINT_NOTE}</span>}
      </div>
      {has('length') && (
        <p className="hint-text">
          共 {letters} 個字母{word.includes(' ') ? `（${word.split(' ').length} 個字）` : ''}
        </p>
      )}
      {has('first_letter') && kind !== 'tiles' && <p className="hint-text">第一個字母是「{word[0]}」</p>}
      {has('partial_reveal') && (
        <p className="hint-text">
          部分字母：<span className="en reveal">{partialReveal(word)}</span>
        </p>
      )}
    </div>
  );
}

function AnswerCard({
  item,
  showPhonetic,
  onSpeak,
}: {
  item: SessionItem;
  showPhonetic: boolean;
  onSpeak: () => unknown;
}) {
  return (
    <div className="answer">
      <p className="a-word">
        <span className="en">{item.word}</span>{' '}
        {showPhonetic && item.phonetic && <span className="muted">{item.phonetic}</span>}{' '}
        <SpeakButton onClick={onSpeak} />
      </p>
      <p>
        <span className="tag">{POS_LABEL[item.part_of_speech]}</span> {item.meaning_zh}
      </p>
      {item.example_en && (
        <p className="example">
          <span className="en">{item.example_en}</span>
          {item.example_zh && <span className="muted"> {item.example_zh}</span>}
        </p>
      )}
    </div>
  );
}

function DiffView({ ops }: { ops: DiffOp[] }) {
  return (
    <p className="diff en" aria-label="拼字差異">
      {ops.map((o, i) =>
        o.op === 'ok' ? (
          <span key={i}>{o.ch}</span>
        ) : o.op === 'missing' ? (
          <ins key={i} title="少了這個字母">
            {o.ch}
          </ins>
        ) : o.op === 'extra' ? (
          <del key={i} title="多了這個字母">
            {o.ch}
          </del>
        ) : (
          <mark key={i} title={o.op === 'swap' ? `順序寫成 ${o.got}` : `寫成 ${o.got}`}>
            {o.ch}
          </mark>
        ),
      )}
    </p>
  );
}

function TilesAnswer({ got, word }: { got: string; word: string }) {
  return (
    <p className="diff en" aria-label="排列結果">
      {[...got].map((ch, i) =>
        ch.toLowerCase() === (word[i] ?? '').toLowerCase() ? (
          <span key={i}>{ch}</span>
        ) : (
          <mark key={i} title={`應該是 ${word[i] ?? ''}`}>
            {ch}
          </mark>
        ),
      )}
    </p>
  );
}

function diffSummary(ops: DiffOp[]): string {
  const c = { missing: 0, extra: 0, replace: 0, swap: 0 };
  for (const o of ops) if (o.op !== 'ok') c[o.op]++;
  const parts = [];
  if (c.missing) parts.push(`少了 ${c.missing} 個字母`);
  if (c.extra) parts.push(`多了 ${c.extra} 個字母`);
  if (c.replace) parts.push(`${c.replace} 個字母寫錯`);
  if (c.swap) parts.push(`${c.swap} 處順序顛倒`);
  return parts.join('、');
}

function Feedback({
  item,
  result,
  showPhonetic,
  onSpeak,
}: {
  item: SessionItem;
  result: SubmitResult;
  showPhonetic: boolean;
  onSpeak: () => unknown;
}) {
  const a = result.attempt;
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), [a.id]);
  let title: string;
  let kind: 'ok' | 'error' | 'info';
  if (a.error_type === 'technical_skip') [title, kind] = ['已跳過（不計分）', 'info'];
  else if (a.error_type === 'skipped') [title, kind] = ['已跳過', 'info'];
  else if (a.self_rating)
    [title, kind] = [`已記錄：${RATING_LABEL[a.self_rating]}`, a.self_rating === 'unknown' ? 'info' : 'ok'];
  else if (result.correct) [title, kind] = [a.attempt_no > 1 ? '✓ 這次答對了' : '✓ 答對了', 'ok'];
  else [title, kind] = ['✕ 答錯了', 'error'];

  const picked = item.choices?.find((c) => c.id === a.answer_raw);
  return (
    <div className={`feedback ${kind}`}>
      <h2 className="fb-title" tabIndex={-1} ref={ref}>
        {title}
      </h2>
      {picked && !result.correct && <p>你選的是：{picked.text}</p>}
      {result.diff && !result.correct && (
        <>
          <p>
            你寫的是：<span className="en">{a.answer_raw.trim()}</span>（{diffSummary(result.diff)}）
          </p>
          <DiffView ops={result.diff} />
          <p className="muted small">底線是少寫的字母，刪除線是多寫的，標色是寫錯的。</p>
        </>
      )}
      {item.mode === 'tiles' && !result.correct && a.answer_raw && (
        <>
          <p>你排的是：</p>
          <TilesAnswer got={a.answer_raw} word={item.word} />
          <p className="muted small">標色的是放錯位置的字母。</p>
        </>
      )}
      {result.can_retry && <p>可以再試一次，或直接看答案。</p>}
      {!result.can_retry && <AnswerCard item={item} showPhonetic={showPhonetic} onSpeak={onSpeak} />}
      {!result.can_retry && (
        <div className="row">
          <FavoriteStar lexemeId={item.lexeme_id} word={item.word} />
        </div>
      )}
      {result.progress && result.progress.before !== result.progress.after && (
        <p className="muted small">
          {MODE_LABEL[result.progress.mode]}熟悉度：{Math.round(result.progress.before)} →{' '}
          {Math.round(result.progress.after)}
        </p>
      )}
    </div>
  );
}

// ---------- SCR-09 結果 ----------

function SummaryView({
  sessionId,
  onAgain,
  onBack,
}: {
  sessionId: string;
  onAgain: (c: SessionConfig) => Promise<void>;
  onBack: () => void;
}) {
  const svc = useSessionService();
  const [sum, setSum] = useState<SessionSummary | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    svc.summary(sessionId).then(setSum);
  }, [svc, sessionId]);
  if (!sum) return <p className="muted">載入中…</p>;
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  const rated = sum.self_ratings.remembered + sum.self_ratings.fuzzy + sum.self_ratings.unknown;
  return (
    <section className="panel stack" aria-labelledby="sum-title">
      <h2 id="sum-title">{sum.session.status === 'COMPLETED' ? '這一輪完成了' : '這一輪已結束'}</h2>
      <dl className="kv">
        <dt>題數</dt>
        <dd>
          {sum.answered_items} / {sum.items}
        </dd>
        {sum.first_try.total > 0 && (
          <>
            <dt>第一次就答對</dt>
            <dd>
              {sum.first_try.correct} / {sum.first_try.total}（
              {pct(sum.first_try.correct, sum.first_try.total)}）
            </dd>
          </>
        )}
        <dt>最後完成</dt>
        <dd>
          {sum.final_done} / {sum.answered_items}（{pct(sum.final_done, sum.answered_items)}）
        </dd>
        {rated > 0 && (
          <>
            <dt>自己評分</dt>
            <dd>
              記得 {sum.self_ratings.remembered}、模糊 {sum.self_ratings.fuzzy}、不會{' '}
              {sum.self_ratings.unknown}
            </dd>
          </>
        )}
        {sum.extra_answered > 0 && (
          <>
            <dt>錯題再練</dt>
            <dd>{sum.extra_answered} 題（不影響第一次答對的比例）</dd>
          </>
        )}
        {sum.hintable_items > 0 && (
          <>
            <dt>用了提示</dt>
            <dd>
              {sum.hint_items} / {sum.hintable_items} 題
            </dd>
          </>
        )}
        {sum.technical_skips > 0 && (
          <>
            <dt>發音無法播放而跳過</dt>
            <dd>{sum.technical_skips} 題（不計分）</dd>
          </>
        )}
      </dl>
      {sum.mode_changes.length > 0 && (
        <>
          <h3>熟悉度變化（平均）</h3>
          <ul className="plain">
            {sum.mode_changes.map((m) => (
              <li key={m.mode}>
                {MODE_LABEL[m.mode]}：{m.before} → {m.after}（{m.words} 個字）
              </li>
            ))}
          </ul>
        </>
      )}
      {sum.wrong.length > 0 && (
        <>
          <h3>第一次沒答對的字</h3>
          <ul className="plain">
            {sum.wrong.map((w, i) => (
              <li key={i}>
                <span className="en">{w.word}</span> {w.meaning_zh}{' '}
                <span className="muted small">（{MODE_LABEL[w.mode]}）</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {err && <Notice kind="error">{err}</Notice>}
      <div className="row">
        {sum.session.config.source === 'errors' || sum.session.config.source === 'favorites' ? (
          <a className="btn primary" href="#review">
            回複習中心
          </a>
        ) : sum.session.config.plan === 'smart' ? (
          <a className="btn primary" href="#home">
            回首頁看今日任務
          </a>
        ) : (
          <button
            className="btn primary"
            onClick={() =>
              onAgain(sanitizeConfig(sum.session.config)).catch((e) =>
                setErr(e instanceof DomainError ? e.message : errorText(e)),
              )
            }
          >
            用同樣設定再練一輪
          </button>
        )}
        <button className="btn" onClick={onBack}>
          回學習頁
        </button>
      </div>
    </section>
  );
}

import { useEffect, useState } from 'react';
import { useApp } from '../app/AppContext';
import { PRACTICE_MODES } from '../config/algorithm';
import { DEFAULT_SETTINGS, FOCUS_SESSION_MAX } from '../config/app';
import { LEVEL_LABEL } from '../domain/catalog';
import { LEVELS, type Level, type Mode } from '../domain/enums';
import type { FavoriteCollection } from '../domain/favorites';
import { FavoriteService } from '../services/favorites';
import { STAGE_LABEL } from '../services/progress';
import { ReviewService, type ErrorFilter, type ReviewWord } from '../services/review';
import { SessionService } from '../services/session';
import { effectiveTimeZone } from '../services/settings';
import { CollectionManager, FavoritePanel, FavoriteStar } from './Favorites';
import { MODE_LABEL, playSession } from './Learn';
import { primeTts } from '../lib/tts';
import { WordProgressPanel } from './Progress';
import { Dialog, Notice, errorText, fmtDateTime } from './kit';

// SCR-10 複習中心：錯題本（FR-ERR-001～003）、收藏與分類（FR-FAV-001／002）

type Filter = typeof DEFAULT_SETTINGS.error_filter;

export function ReviewPage() {
  const { settings, saveSettings } = useApp();
  const tab = settings.review_tab;
  const [counts, setCounts] = useState<{ open: number; fav: number } | null>(null);
  const [detail, setDetail] = useState<ReviewWord | null>(null);

  return (
    <>
      <div
        className="seg"
        role="tablist"
        aria-label="複習中心"
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          const next = tab === 'errors' ? 'favorites' : 'errors';
          saveSettings({ review_tab: next });
          document.getElementById(`tab-${next}`)?.focus();
        }}
      >
        <button
          role="tab"
          id="tab-errors"
          aria-controls="tabpanel"
          tabIndex={tab === 'errors' ? 0 : -1}
          aria-selected={tab === 'errors'}
          className={tab === 'errors' ? 'on' : undefined}
          onClick={() => saveSettings({ review_tab: 'errors' })}
        >
          錯題本{counts ? `（${counts.open}）` : ''}
        </button>
        <button
          role="tab"
          id="tab-favorites"
          aria-controls="tabpanel"
          tabIndex={tab === 'favorites' ? 0 : -1}
          aria-selected={tab === 'favorites'}
          className={tab === 'favorites' ? 'on' : undefined}
          onClick={() => saveSettings({ review_tab: 'favorites' })}
        >
          收藏{counts ? `（${counts.fav}）` : ''}
        </button>
      </div>
      <Counts onCounts={setCounts} />
      <div role="tabpanel" id="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'errors' ? <ErrorBook onOpen={setDetail} /> : <FavoriteList onOpen={setDetail} />}
      </div>
      {detail && <WordDetail w={detail} onClose={() => setDetail(null)} />}
    </>
  );
}

function Counts({ onCounts }: { onCounts: (c: { open: number; fav: number }) => void }) {
  const { db, clock, version } = useApp();
  useEffect(() => {
    const r = new ReviewService(db, clock);
    Promise.all([r.errorBook({ status: 'open' }), db.favorites.count()]).then(([e, fav]) =>
      onCounts({ open: e.open, fav }),
    );
  }, [db, clock, version, onCounts]);
  return null;
}

function usePractice(source: 'errors' | 'favorites') {
  const { db, clock, settings } = useApp();
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const start = async (ids: string[]) => {
    if (settings.auto_play_audio) primeTts(); // 必須在第一個 await 之前（iOS）
    setBusy(true);
    setErr('');
    try {
      const s = await new SessionService(db, clock, effectiveTimeZone(settings)).createFocusSession(
        ids,
        source,
        settings,
      );
      playSession(s.id);
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };
  return { start, err, busy };
}

function PracticeButton({ ids, practice }: { ids: string[]; practice: ReturnType<typeof usePractice> }) {
  if (!ids.length) return null;
  const n = Math.min(ids.length, FOCUS_SESSION_MAX);
  return (
    <>
      <button className="btn primary big" disabled={practice.busy} onClick={() => practice.start(ids)}>
        練習這些字（{n} 個{ids.length > n ? `，共 ${ids.length} 個` : ''}）
      </button>
      <p className="muted small">
        每個字依學習階段自動選題型；一次最多 {FOCUS_SESSION_MAX} 個字，從清單最上面開始。
      </p>
      {practice.err && <Notice kind="error">{practice.err}</Notice>}
    </>
  );
}

function ErrorBook({ onOpen }: { onOpen: (w: ReviewWord) => void }) {
  const { db, clock, settings, saveSettings, version } = useApp();
  const f: Filter = { ...DEFAULT_SETTINGS.error_filter, ...settings.error_filter };
  const [data, setData] = useState<{ items: ReviewWord[]; open: number; improved: number } | null>(null);
  const practice = usePractice('errors');
  const fJson = JSON.stringify(f);
  useEffect(() => {
    new ReviewService(db, clock).errorBook(JSON.parse(fJson) as ErrorFilter).then(setData);
  }, [db, clock, fJson, version]);
  const set = (patch: Partial<Filter>) => saveSettings({ error_filter: { ...f, ...patch } });
  const tz = effectiveTimeZone(settings);

  return (
    <section className="panel" aria-label="錯題本" data-testid="error-book">
      <p className="muted small">
        第一次就答錯（或自評「不會」）的字會進錯題本。答錯過的題型最近 3 次都沒用提示答對、而且 14
        天內沒再錯，就算「已改善」，紀錄仍保留。
      </p>
      {data && data.open + data.improved > 0 && (
        <div className="filters">
          <label>
            狀態
            <select value={f.status} onChange={(e) => set({ status: e.target.value as Filter['status'] })}>
              <option value="open">未改善{data ? `（${data.open}）` : ''}</option>
              <option value="improved">已改善{data ? `（${data.improved}）` : ''}</option>
              <option value="all">全部</option>
            </select>
          </label>
          <label>
            題型
            <select value={f.mode} onChange={(e) => set({ mode: e.target.value as Mode | 'all' })}>
              <option value="all">全部</option>
              {PRACTICE_MODES.map((m) => (
                <option key={m} value={m}>
                  {MODE_LABEL[m]}
                </option>
              ))}
            </select>
          </label>
          <label>
            程度
            <select value={f.level} onChange={(e) => set({ level: e.target.value as Level | 'all' })}>
              <option value="all">全部</option>
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {LEVEL_LABEL[l]}
                </option>
              ))}
            </select>
          </label>
          <label>
            最近答錯
            <select
              value={f.since_days ?? ''}
              onChange={(e) => set({ since_days: e.target.value ? Number(e.target.value) : null })}
            >
              <option value="">不限</option>
              <option value="7">7 天內</option>
              <option value="30">30 天內</option>
            </select>
          </label>
          <label>
            答錯次數
            <select value={f.min_count} onChange={(e) => set({ min_count: Number(e.target.value) })}>
              <option value="1">1 次以上</option>
              <option value="2">2 次以上</option>
              <option value="3">3 次以上</option>
            </select>
          </label>
        </div>
      )}
      {!data ? (
        <p className="muted">讀取中…</p>
      ) : data.items.length === 0 ? (
        <p className="empty-title">
          {data.open + data.improved === 0 ? '還沒有錯題，繼續保持！' : '沒有符合條件的字'}
        </p>
      ) : (
        <>
          <PracticeButton ids={data.items.map((w) => w.lexeme_id)} practice={practice} />
          <WordList
            items={data.items}
            onOpen={onOpen}
            extra={(w) => (
              <>
                答錯 {w.error!.error_count} 次・{w.error!.modes.map((m) => MODE_LABEL[m]).join('、')}・最近{' '}
                {fmtDateTime(w.error!.last_error_at, tz)}
                {w.error!.improved && <span className="tag ok">已改善</span>}
              </>
            )}
          />
        </>
      )}
    </section>
  );
}

function FavoriteList({ onOpen }: { onOpen: (w: ReviewWord) => void }) {
  const { db, clock, settings, saveSettings, version } = useApp();
  const [cols, setCols] = useState<(FavoriteCollection & { count: number })[]>([]);
  const [items, setItems] = useState<ReviewWord[] | null>(null);
  const [managing, setManaging] = useState(false);
  const practice = usePractice('favorites');
  const col = cols.some((c) => c.id === settings.favorite_collection) ? settings.favorite_collection : null;
  useEffect(() => {
    new FavoriteService(db, clock).collections().then(setCols);
  }, [db, clock, version]);
  useEffect(() => {
    new ReviewService(db, clock).favorites(col ?? undefined).then(setItems);
  }, [db, clock, col, version]);

  return (
    <section className="panel" aria-label="收藏" data-testid="favorites">
      <div className="chips" role="group" aria-label="收藏分類">
        <button
          className={col === null ? 'chip on' : 'chip'}
          aria-pressed={col === null}
          onClick={() => saveSettings({ favorite_collection: null })}
        >
          全部收藏
        </button>
        {cols.map((c) => (
          <button
            key={c.id}
            className={col === c.id ? 'chip on' : 'chip'}
            aria-pressed={col === c.id}
            onClick={() => saveSettings({ favorite_collection: c.id })}
          >
            {c.name}（{c.count}）
          </button>
        ))}
        <button className="chip" onClick={() => setManaging(true)}>
          管理分類
        </button>
      </div>
      {!items ? (
        <p className="muted">讀取中…</p>
      ) : items.length === 0 ? (
        <p className="empty-title">
          {col ? '這個分類還沒有字' : '還沒有收藏的字。在作答結果或單字頁按「☆ 收藏」就會出現在這裡。'}
        </p>
      ) : (
        <>
          <PracticeButton ids={items.map((w) => w.lexeme_id)} practice={practice} />
          <WordList items={items} onOpen={onOpen} star />
        </>
      )}
      {managing && <CollectionManager onClose={() => setManaging(false)} />}
    </section>
  );
}

function WordList({
  items,
  onOpen,
  extra,
  star,
}: {
  items: ReviewWord[];
  onOpen: (w: ReviewWord) => void;
  extra?: (w: ReviewWord) => React.ReactNode;
  star?: boolean;
}) {
  return (
    <ul className="list words">
      {items.map((w) => (
        <li key={w.lexeme_id} className="word-row">
          <button className="list-btn" onClick={() => onOpen(w)}>
            <span className="word en">{w.word}</span>
            <span className="list-main">
              {w.meaning_zh}
              <span className="tag">{STAGE_LABEL[w.stage]}</span>
              {w.levels.map((l) => (
                <span key={l} className="tag">
                  {LEVEL_LABEL[l]}
                </span>
              ))}
              {extra && <span className="muted small block">{extra(w)}</span>}
            </span>
          </button>
          {star && <FavoriteStar lexemeId={w.lexeme_id} word={w.word} />}
        </li>
      ))}
    </ul>
  );
}

function WordDetail({ w, onClose }: { w: ReviewWord; onClose: () => void }) {
  const { settings } = useApp();
  const tz = effectiveTimeZone(settings);
  return (
    <Dialog
      title={w.word}
      onClose={onClose}
      actions={
        <button className="btn" onClick={onClose}>
          關閉
        </button>
      }
    >
      <p>{w.meaning_zh}</p>
      {w.error && (
        <section className="stack" aria-label="錯題紀錄">
          <h3>錯題紀錄</h3>
          <dl className="kv">
            <dt>答錯次數</dt>
            <dd>
              {w.error.error_count} 次（
              {Object.entries(w.error.by_mode)
                .map(([m, n]) => `${MODE_LABEL[m as Mode]} ${n}`)
                .join('、')}
              ）
            </dd>
            <dt>第一次答錯</dt>
            <dd>{fmtDateTime(w.error.first_error_at, tz)}</dd>
            <dt>最近答錯</dt>
            <dd>{fmtDateTime(w.error.last_error_at, tz)}</dd>
            <dt>狀態</dt>
            <dd>{w.error.improved ? '已改善' : '未改善'}</dd>
          </dl>
        </section>
      )}
      <FavoritePanel lexemeId={w.lexeme_id} word={w.word} />
      <WordProgressPanel lexemeId={w.lexeme_id} />
    </Dialog>
  );
}

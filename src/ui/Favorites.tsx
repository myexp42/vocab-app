import { useEffect, useState } from 'react';
import { useApp } from '../app/AppContext';
import type { FavoriteCollection } from '../domain/favorites';
import { COLLECTION_NAME_MAX, FavoriteService } from '../services/favorites';
import { Dialog, Notice, errorText } from './kit';

// 收藏（FR-FAV-001／002、AC-014）的共用元件

/** 收藏按鈕（☆／★）；作答回饋、清單都可用 */
export function FavoriteStar({ lexemeId, word }: { lexemeId: string; word: string }) {
  const { db, clock, bump, version } = useApp();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    new FavoriteService(db, clock).isFavorite(lexemeId).then(setOn);
  }, [db, clock, lexemeId, version]);
  if (on === null) return null;
  return (
    <button
      type="button"
      className={`btn small star${on ? ' on' : ''}`}
      aria-pressed={on}
      aria-label={on ? `取消收藏 ${word}` : `收藏 ${word}`}
      onClick={async () => {
        await new FavoriteService(db, clock).setFavorite(lexemeId, !on);
        setOn(!on);
        bump();
      }}
    >
      {on ? '★ 已收藏' : '☆ 收藏'}
    </button>
  );
}

/** 單字詳細頁：收藏狀態＋所屬分類（可同時屬於多個分類） */
export function FavoritePanel({ lexemeId, word }: { lexemeId: string; word: string }) {
  const { db, clock, bump, version } = useApp();
  const [state, setState] = useState<{
    fav: boolean;
    cols: FavoriteCollection[];
    member: Set<string>;
  } | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    const svc = new FavoriteService(db, clock);
    Promise.all([svc.isFavorite(lexemeId), svc.collections(), svc.membership(lexemeId)]).then(
      ([fav, cols, member]) => setState({ fav, cols, member }),
    );
  }, [db, clock, lexemeId, version]);
  if (!state) return null;
  const svc = new FavoriteService(db, clock);
  const run = async (fn: () => Promise<unknown>) => {
    setErr('');
    try {
      await fn();
      bump();
    } catch (e) {
      setErr(errorText(e));
      bump();
    }
  };

  return (
    <section className="stack" aria-label="收藏" data-testid="favorite-panel">
      <h3>收藏</h3>
      <div className="row">
        <FavoriteStar lexemeId={lexemeId} word={word} />
      </div>
      {state.cols.length > 0 && (
        <fieldset className="checks">
          <legend>分類（可以選很多個）</legend>
          {state.cols.map((c) => (
            <label key={c.id}>
              <input
                type="checkbox"
                checked={state.member.has(c.id)}
                onChange={(e) => {
                  const on = e.target.checked;
                  // 先更新畫面（勾選立即生效），失敗時重新載入還原
                  const member = new Set(state.member);
                  if (on) member.add(c.id);
                  else member.delete(c.id);
                  setState({ ...state, member, fav: state.fav || on });
                  run(() => svc.setMembership(c.id, lexemeId, on));
                }}
              />{' '}
              {c.name}
            </label>
          ))}
        </fieldset>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const c = await svc.createCollection(name);
            await svc.setMembership(c.id, lexemeId, true);
            setName('');
          });
        }}
      >
        <input
          aria-label="新分類名稱"
          value={name}
          maxLength={COLLECTION_NAME_MAX}
          placeholder="新分類，例如：動物"
          onChange={(e) => setName(e.target.value)}
        />
        <button className="btn small" type="submit">
          新增分類並加入
        </button>
      </form>
      {err && <Notice kind="error">{err}</Notice>}
    </section>
  );
}

/** 收藏分類管理：新增、改名、排序、封存、刪除（刪除不取消收藏） */
export function CollectionManager({ onClose }: { onClose: () => void }) {
  const { db, clock, bump, version } = useApp();
  const [cols, setCols] = useState<(FavoriteCollection & { count: number })[]>([]);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<(FavoriteCollection & { count: number }) | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    new FavoriteService(db, clock).collections(true).then(setCols);
  }, [db, clock, version]);
  const svc = new FavoriteService(db, clock);
  const run = async (fn: () => Promise<unknown>) => {
    setErr('');
    try {
      await fn();
      bump();
      return true;
    } catch (e) {
      setErr(errorText(e));
      return false;
    }
  };

  if (deleting)
    return (
      <Dialog
        title={`刪除分類「${deleting.name}」？`}
        onClose={() => setDeleting(null)}
        actions={
          <>
            <button className="btn" onClick={() => setDeleting(null)}>
              取消
            </button>
            <button
              className="btn danger"
              onClick={() => run(() => svc.deleteCollection(deleting.id)).then(() => setDeleting(null))}
            >
              刪除分類
            </button>
          </>
        }
      >
        <p>
          只會刪除這個分類（目前 {deleting.count} 個字）。這些字<strong>仍然是收藏</strong>
          ，可以在「全部收藏」找到。
        </p>
      </Dialog>
    );

  return (
    <Dialog
      title="管理收藏分類"
      onClose={onClose}
      actions={
        <button className="btn" onClick={onClose}>
          完成
        </button>
      }
    >
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => svc.createCollection(name)).then((ok) => ok && setName(''));
        }}
      >
        <input
          aria-label="分類名稱"
          value={name}
          maxLength={COLLECTION_NAME_MAX}
          placeholder="例如：動物、常錯"
          onChange={(e) => setName(e.target.value)}
        />
        <button className="btn primary small" type="submit">
          新增
        </button>
      </form>
      {err && <Notice kind="error">{err}</Notice>}
      {cols.length === 0 ? (
        <p className="muted">還沒有分類。</p>
      ) : (
        <ul className="list collections">
          {cols.map((c, i) => (
            <li key={c.id} className={c.archived_at ? 'archived' : undefined}>
              {editing?.id === c.id ? (
                <form
                  className="row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    run(() => svc.renameCollection(c.id, editing.name)).then((ok) => ok && setEditing(null));
                  }}
                >
                  <input
                    aria-label={`「${c.name}」的新名稱`}
                    value={editing.name}
                    maxLength={COLLECTION_NAME_MAX}
                    onChange={(e) => setEditing({ id: c.id, name: e.target.value })}
                  />
                  <button className="btn small primary" type="submit">
                    儲存
                  </button>
                  <button className="btn small" type="button" onClick={() => setEditing(null)}>
                    取消
                  </button>
                </form>
              ) : (
                <>
                  <span className="list-main">
                    {c.name}（{c.count}）{c.archived_at && <span className="tag">已封存</span>}
                  </span>
                  <span className="row">
                    <button
                      className="btn small"
                      aria-label={`上移 ${c.name}`}
                      disabled={i === 0}
                      onClick={() => run(() => svc.moveCollection(c.id, -1))}
                    >
                      ↑
                    </button>
                    <button
                      className="btn small"
                      aria-label={`下移 ${c.name}`}
                      disabled={i === cols.length - 1}
                      onClick={() => run(() => svc.moveCollection(c.id, 1))}
                    >
                      ↓
                    </button>
                    <button className="btn small" onClick={() => setEditing({ id: c.id, name: c.name })}>
                      改名
                    </button>
                    <button
                      className="btn small"
                      onClick={() => run(() => svc.setArchived(c.id, !c.archived_at))}
                    >
                      {c.archived_at ? '取消封存' : '封存'}
                    </button>
                    <button className="btn small danger" onClick={() => setDeleting(c)}>
                      刪除
                    </button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">封存的分類不會出現在單字頁的分類選項，但內容保留；刪除分類不會取消收藏。</p>
    </Dialog>
  );
}

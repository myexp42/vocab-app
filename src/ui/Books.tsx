import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../app/AppContext';
import { WordProgressPanel } from './Progress';
import { FavoritePanel } from './Favorites';
import { LEVEL_LABEL, POS, POS_LABEL, type PartOfSpeech, type Sense } from '../domain/catalog';
import { DomainError } from '../domain/enums';
import type { DuplicateInfo, WordView, WordbookSummary } from '../services/catalog';
import { SEED_LABEL, SEED_NOTE } from '../db/seed';
import { ImportWizard } from './Import';
import { Dialog, Field, Notice, errorText } from './kit';

const PAGE = 50;

export function BooksPage() {
  const { catalog, version, bump, settings, saveSettings } = useApp();
  const [books, setBooks] = useState<WordbookSummary[]>([]);
  const [showArchived, setShowArchived] = useState(settings.show_archived_books);
  const [open, setOpen] = useState<string | null>(null);
  // null = 不在匯入；'' = 從列表進入（匯入時再選字庫）；其他 = 從某個自訂字庫進入，預設匯入到它
  const [importing, setImporting] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    catalog.listWordbooks(showArchived).then(setBooks);
  }, [catalog, version, showArchived]);

  if (importing !== null)
    return (
      <ImportWizard
        defaultTarget={importing || undefined}
        onDone={(wbId) => {
          setImporting(null);
          bump();
          if (wbId) setOpen(wbId);
        }}
      />
    );
  const current = books.find((b) => b.id === open);
  if (current)
    return (
      <BookDetail book={current} onBack={() => setOpen(null)} onImport={() => setImporting(current.id)} />
    );

  return (
    <>
      <section className="panel">
        <div className="row between">
          <h2>字庫</h2>
          <button className="btn" onClick={() => setImporting('')}>
            匯入 Excel
          </button>
        </div>
        <ul className="list" aria-label="字庫列表">
          {books.map((b) => (
            <li key={b.id}>
              <button className="list-btn" onClick={() => setOpen(b.id)}>
                <span className="list-main">
                  {b.name}
                  {b.archived_at && <span className="tag">已封存</span>}
                </span>
                <span className="tag">{b.type === 'builtin' ? '內建' : LEVEL_LABEL[b.level]}</span>
                <span className="muted">{b.entry_count} 字</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="muted small">
          內建字庫為{SEED_LABEL}，唯讀（可以修改單字的中文，原本的內容會保留）。{SEED_NOTE}
        </p>
        <label className="check">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => {
              setShowArchived(e.target.checked);
              void saveSettings({ show_archived_books: e.target.checked });
            }}
          />
          顯示已封存的字庫
        </label>
      </section>
      <section className="panel">
        <h2>新增自訂字庫</h2>
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault();
            setErr('');
            try {
              const wb = await catalog.createWordbook(newName);
              setNewName('');
              bump();
              setOpen(wb.id);
            } catch (er) {
              setErr(errorText(er));
            }
          }}
        >
          <input
            aria-label="字庫名稱"
            placeholder="例如：第三課單字"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button className="btn primary" type="submit">
            建立
          </button>
        </form>
        {err && <Notice kind="error">{err}</Notice>}
      </section>
    </>
  );
}

function BookDetail({
  book,
  onBack,
  onImport,
}: {
  book: WordbookSummary;
  onBack: () => void;
  onImport: () => void;
}) {
  const { catalog, version, bump } = useApp();
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [data, setData] = useState<{ total: number; items: WordView[] }>({ total: 0, items: [] });
  const [adding, setAdding] = useState(false);
  const [detail, setDetail] = useState<WordView | null>(null);
  const [manage, setManage] = useState<'rename' | 'delete' | null>(null);
  const [name, setName] = useState(book.name);
  const [err, setErr] = useState('');
  const editable = !book.readonly;

  const load = useCallback(
    () => catalog.listEntries(book.id, { q, limit }).then(setData),
    [catalog, book.id, q, limit],
  );
  useEffect(() => {
    load();
  }, [load, version]);

  return (
    <>
      <button className="btn small" onClick={onBack}>
        ← 字庫列表
      </button>
      <section className="panel">
        <div className="row between">
          <h2>{book.name}</h2>
          <span className="tag">{book.readonly ? '內建・唯讀' : '自訂'}</span>
        </div>
        <input
          type="search"
          aria-label="搜尋英文或中文"
          placeholder="搜尋英文或中文"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setLimit(PAGE);
          }}
        />
        <p className="muted small" aria-live="polite">
          {q ? `找到 ${data.total} 個` : `共 ${data.total} 個`}單字
        </p>
        {editable && (
          <div className="row">
            <button className="btn primary" onClick={() => setAdding(true)}>
              新增單字
            </button>
            <button className="btn" onClick={onImport}>
              匯入 Excel 到這個字庫
            </button>
            <button className="btn" onClick={() => setManage('rename')}>
              改名
            </button>
            <button
              className="btn"
              onClick={async () => {
                await catalog.setWordbookArchived(book.id, !book.archived_at);
                bump();
                onBack();
              }}
            >
              {book.archived_at ? '取消封存' : '封存'}
            </button>
            <button className="btn danger" onClick={() => setManage('delete')}>
              刪除字庫
            </button>
          </div>
        )}
        {err && <Notice kind="error">{err}</Notice>}
        {data.total === 0 ? (
          <p className="muted">{q ? '找不到符合的單字。' : '這個字庫還沒有單字。'}</p>
        ) : (
          <ul className="list words">
            {data.items.map((v) => (
              <li key={v.entry.id}>
                <button className="list-btn" onClick={() => setDetail(v)}>
                  <span className="word en">{v.lexeme.display_word}</span>
                  <span className="list-main muted">
                    {v.senses.map((s) => `${POS_LABEL[s.part_of_speech]} ${s.meaning_zh}`).join('；') ||
                      '（沒有有效字義）'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {data.total > data.items.length && (
          <button className="btn" onClick={() => setLimit((l) => l + PAGE)}>
            顯示更多（還有 {data.total - data.items.length} 個）
          </button>
        )}
      </section>

      {adding && <AddWordDialog wordbookId={book.id} onClose={() => setAdding(false)} />}
      {detail && <WordDialog view={detail} editable={editable} onClose={() => setDetail(null)} />}
      {manage === 'rename' && (
        <Dialog
          title="字庫改名"
          onClose={() => setManage(null)}
          actions={
            <button
              className="btn primary"
              onClick={async () => {
                try {
                  await catalog.renameWordbook(book.id, name);
                  setManage(null);
                  bump();
                } catch (e) {
                  setErr(errorText(e));
                  setManage(null);
                }
              }}
            >
              儲存
            </button>
          }
        >
          <Field label="名稱">
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        </Dialog>
      )}
      {manage === 'delete' && (
        <Dialog
          title={`刪除「${book.name}」？`}
          onClose={() => setManage(null)}
          actions={
            <>
              <button className="btn" onClick={() => setManage(null)}>
                取消
              </button>
              <button
                className="btn danger"
                onClick={async () => {
                  await catalog.deleteWordbook(book.id);
                  setManage(null);
                  bump();
                  onBack();
                }}
              >
                刪除字庫
              </button>
            </>
          }
        >
          <p>
            只會刪除這個字庫和它的單字清單。單字本身、字義與學習紀錄會保留，其他字庫裡的同一個字不受影響。
          </p>
        </Dialog>
      )}
    </>
  );
}

function PosSelect({ value, onChange }: { value: PartOfSpeech | ''; onChange: (v: PartOfSpeech) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as PartOfSpeech)} required>
      <option value="" disabled>
        請選擇
      </option>
      {POS.map((p) => (
        <option key={p} value={p}>
          {POS_LABEL[p]}（{p}）
        </option>
      ))}
    </select>
  );
}

function AddWordDialog({ wordbookId, onClose }: { wordbookId: string; onClose: () => void }) {
  const { catalog, bump } = useApp();
  const [f, setF] = useState({
    word: '',
    meaning_zh: '',
    pos: '' as PartOfSpeech | '',
    phonetic: '',
    example_en: '',
    example_zh: '',
    tags: '',
  });
  const [dup, setDup] = useState<DuplicateInfo | null>(null);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState('');

  const input = () => ({
    wordbook_id: wordbookId,
    word: f.word,
    meaning_zh: f.meaning_zh,
    part_of_speech: f.pos as PartOfSpeech,
    phonetic: f.phonetic,
    example_en: f.example_en,
    example_zh: f.example_zh,
    tags: f.tags,
  });

  async function save(choice?: 'new_sense' | 'link_only') {
    setErr('');
    try {
      await catalog.addWord(input(), choice);
      setSaved(`已加入「${f.word.trim()}」`);
      setF({
        word: '',
        meaning_zh: '',
        pos: f.pos,
        phonetic: '',
        example_en: '',
        example_zh: '',
        tags: f.tags,
      });
      setDup(null);
      bump();
    } catch (e) {
      if (e instanceof DomainError && e.code === 'DUPLICATE_LEXEME')
        setDup(await catalog.duplicateInfo(f.word, wordbookId));
      else setErr(errorText(e));
    }
  }

  if (dup)
    return (
      <Dialog
        title={`「${dup.lexeme.display_word}」已經存在`}
        onClose={() => setDup(null)}
        actions={
          <>
            <button className="btn" onClick={() => setDup(null)}>
              取消
            </button>
            {!dup.in_wordbook && (
              <button className="btn" onClick={() => save('link_only')}>
                只加入這個字庫
              </button>
            )}
            <button className="btn primary" onClick={() => save('new_sense')}>
              新增字義「{f.meaning_zh.trim()}」
            </button>
          </>
        }
      >
        <p>目前的字義：</p>
        <ul className="plain">
          {dup.senses.map((s) => (
            <li key={s.id}>
              {POS_LABEL[s.part_of_speech]} {s.meaning_zh}
            </li>
          ))}
        </ul>
        <p className="muted small">
          同一個英文字在所有字庫共用學習進度。{dup.in_wordbook ? '這個字已經在本字庫中。' : ''}
        </p>
      </Dialog>
    );

  return (
    <Dialog
      title="新增單字"
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            完成
          </button>
          <button className="btn primary" onClick={() => save()}>
            加入
          </button>
        </>
      }
    >
      <div className="stack">
        <Field label="英文單字 *">
          <input
            value={f.word}
            onChange={(e) => setF({ ...f, word: e.target.value })}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </Field>
        <div className="grid2">
          <Field label="中文解釋 *">
            <input value={f.meaning_zh} onChange={(e) => setF({ ...f, meaning_zh: e.target.value })} />
          </Field>
          <Field label="詞性 *">
            <PosSelect value={f.pos} onChange={(pos) => setF({ ...f, pos })} />
          </Field>
        </div>
        <Field label="音標" hint="選填；請填字典上的音標，不確定可留空">
          <input value={f.phonetic} onChange={(e) => setF({ ...f, phonetic: e.target.value })} />
        </Field>
        <Field label="英文例句">
          <input value={f.example_en} onChange={(e) => setF({ ...f, example_en: e.target.value })} />
        </Field>
        <Field label="例句翻譯">
          <input value={f.example_zh} onChange={(e) => setF({ ...f, example_zh: e.target.value })} />
        </Field>
        <Field label="標籤" hint="用逗號分隔，例如：第三課, 動物">
          <input value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} />
        </Field>
        {err && <Notice kind="error">{err}</Notice>}
        {saved && <Notice kind="ok">{saved}</Notice>}
      </div>
    </Dialog>
  );
}

function WordDialog({ view, editable, onClose }: { view: WordView; editable: boolean; onClose: () => void }) {
  const { catalog, bump } = useApp();
  const [senses, setSenses] = useState(view.senses);
  const [edit, setEdit] = useState<Sense | null>(null);
  const [m, setM] = useState('');
  const [pos, setPos] = useState<PartOfSpeech | ''>('');
  const [confirmDel, setConfirmDel] = useState(false);
  const [err, setErr] = useState('');

  const reload = async () => {
    setSenses(await catalog.activeSenses(view.lexeme.id));
    bump();
  };

  return (
    <Dialog
      title={view.lexeme.display_word}
      onClose={onClose}
      actions={
        <>
          {editable && (
            <button className="btn danger" onClick={() => setConfirmDel(true)}>
              從字庫刪除
            </button>
          )}
          <button className="btn primary" onClick={onClose}>
            關閉
          </button>
        </>
      }
    >
      {view.lexeme.phonetic && <p className="muted">{view.lexeme.phonetic}</p>}
      {view.entry.tags.length > 0 && (
        <p>
          {view.entry.tags.map((t) => (
            <span className="tag" key={t}>
              {t}
            </span>
          ))}
        </p>
      )}
      <ol className="senses">
        {senses.map((s) => (
          <li key={s.id}>
            <p>
              <span className="tag">{POS_LABEL[s.part_of_speech]}</span> {s.meaning_zh}
              {s.overrides_sense_id && <span className="tag">已修改</span>}
            </p>
            {s.examples.map((ex) => (
              <p key={ex.id} className="example">
                <span className="en">{ex.text_en}</span>
                {ex.text_zh && <span className="muted"> {ex.text_zh}</span>}
              </p>
            ))}
            <div className="row">
              <button
                className="btn small"
                onClick={() => {
                  setEdit(s);
                  setM(s.meaning_zh);
                  setPos(s.part_of_speech);
                }}
              >
                編輯字義
              </button>
              {s.overrides_sense_id && (
                <button
                  className="btn small"
                  onClick={async () => {
                    await catalog.revertOverride(s.id);
                    await reload();
                  }}
                >
                  還原內建字義
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
      <FavoritePanel lexemeId={view.lexeme.id} word={view.lexeme.display_word} />
      <WordProgressPanel lexemeId={view.lexeme.id} />
      <p className="muted small">
        同一個英文字在所有字庫共用學習進度。內建字義不會被改動，編輯時會另存一份你的版本。
      </p>
      {edit && (
        <div className="stack panel inset">
          <Field label="中文解釋">
            <input value={m} onChange={(e) => setM(e.target.value)} />
          </Field>
          <Field label="詞性">
            <PosSelect value={pos} onChange={setPos} />
          </Field>
          <div className="row">
            <button className="btn" onClick={() => setEdit(null)}>
              取消
            </button>
            <button
              className="btn primary"
              onClick={async () => {
                try {
                  await catalog.updateSense(edit.id, { meaning_zh: m, part_of_speech: pos as PartOfSpeech });
                  setEdit(null);
                  await reload();
                } catch (e) {
                  setErr(errorText(e));
                }
              }}
            >
              儲存字義
            </button>
          </div>
        </div>
      )}
      {err && <Notice kind="error">{err}</Notice>}
      {confirmDel && (
        <Notice kind="warn">
          <p>確定從這個字庫刪除「{view.lexeme.display_word}」？如果其他字庫也有這個字，只會從本字庫移除。</p>
          <div className="row">
            <button className="btn" onClick={() => setConfirmDel(false)}>
              取消
            </button>
            <button
              className="btn danger"
              onClick={async () => {
                await catalog.deleteWord(view.entry.id);
                bump();
                onClose();
              }}
            >
              確定刪除
            </button>
          </div>
        </Notice>
      )}
    </Dialog>
  );
}

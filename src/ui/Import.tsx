import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../app/AppContext';
import type { DuplicateStrategy } from '../domain/catalog';
import type { WordbookSummary } from '../services/catalog';
import {
  FIELD_LABEL,
  IMPORT_FIELDS,
  REQUIRED_FIELDS,
  autoMap,
  commitImport,
  existingKeys,
  issuesCsv,
  mappingProblems,
  readWorkbook,
  validateRows,
  type ColumnMapping,
  type CommitResult,
  type Preview,
  type SheetInfo,
} from '../services/import';
import { copyText, deliverFile } from '../lib/share';
import { Notice, errorText } from './kit';

// SCR-05 匯入精靈：上傳 → 欄位對應 → 預覽 → 確認 → 結果

type Step = 'file' | 'map' | 'preview' | 'result';
const STEP_LABEL: Record<Step, string> = {
  file: '選擇檔案',
  map: '欄位對應',
  preview: '檢查與確認',
  result: '結果',
};
const STATUS_LABEL = { ok: '可匯入', warning: '注意', error: '錯誤' } as const;
const RESULT_LABEL = {
  inserted: '已新增',
  linked: '已加入字庫',
  skipped: '略過',
  invalid: '未匯入（錯誤）',
  filled: '已補齊',
} as const;

export function ImportWizard({
  onDone,
  defaultTarget,
}: {
  onDone: (wordbookId?: string) => void;
  /** 從某個自訂字庫進入時，預設匯入到該字庫 */
  defaultTarget?: string;
}) {
  const { db, clock, catalog, settings, saveSettings } = useApp();
  const [step, setStep] = useState<Step>('file');
  const [filename, setFilename] = useState('');
  const [sheets, setSheets] = useState<SheetInfo[]>([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [filter, setFilter] = useState<'all' | 'error' | 'warning'>('all');
  const [books, setBooks] = useState<WordbookSummary[]>([]);
  const [target, setTarget] = useState<string>(defaultTarget ?? '__new__');
  const [newName, setNewName] = useState('');
  // 重複處理方式與「只匯入有效列」沿用上次的選擇
  const [strategy, setStrategyState] = useState<DuplicateStrategy>(settings.import_duplicate_strategy);
  const [onlyValid, setOnlyValidState] = useState(settings.import_only_valid);
  const setStrategy = (v: DuplicateStrategy) => {
    setStrategyState(v);
    void saveSettings({ import_duplicate_strategy: v });
  };
  const setOnlyValid = (v: boolean) => {
    setOnlyValidState(v);
    void saveSettings({ import_only_valid: v });
  };
  const [result, setResult] = useState<CommitResult | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [csvText, setCsvText] = useState<string | null>(null);

  useEffect(() => {
    catalog.listWordbooks().then((b) => setBooks(b.filter((x) => !x.readonly)));
  }, [catalog]);

  const sheet = sheets[sheetIdx];
  const problems = mapping ? mappingProblems(mapping) : [];
  const shown = useMemo(
    () => (preview ? preview.rows.filter((r) => filter === 'all' || r.status === filter) : []),
    [preview, filter],
  );

  async function onFile(f: File) {
    setErr('');
    setBusy(true);
    try {
      const s = await readWorkbook(f);
      if (!s.length || s.every((x) => x.rows.length === 0)) throw new Error('檔案裡沒有資料');
      setFilename(f.name);
      setSheets(s);
      const idx = Math.max(
        0,
        s.findIndex((x) => x.rows.length > 0),
      );
      setSheetIdx(idx);
      setMapping(autoMap(s[idx]!.headers));
      setNewName(f.name.replace(/\.xlsx$/i, ''));
      if (!defaultTarget) setTarget('__new__');
      setStep('map');
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function toPreview() {
    if (!sheet || !mapping) return;
    setErr('');
    try {
      setPreview(validateRows(sheet, mapping, await existingKeys(db), filename));
      setStep('preview');
    } catch (e) {
      setErr(errorText(e));
    }
  }

  async function doCommit() {
    if (!preview) return;
    setErr('');
    setBusy(true);
    try {
      let wbId = target;
      if (target === '__new__') wbId = (await catalog.createWordbook(newName || filename)).id;
      setResult(
        await commitImport(db, clock, preview, {
          wordbook_id: wbId,
          duplicate_strategy: strategy,
          only_valid: onlyValid,
        }),
      );
      setTarget(wbId);
      setStep('result');
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function downloadIssues() {
    if (!preview) return;
    const csv = issuesCsv(preview);
    const r = await deliverFile(csv, 'import-errors.csv', 'text/csv');
    if (r === 'download_attempted') setCsvText(csv); // 若無法存檔，提供複製
  }

  const steps: Step[] = ['file', 'map', 'preview', 'result'];

  return (
    <>
      <button className="btn small" onClick={() => onDone()}>
        ← 返回字庫
      </button>
      <section className="panel" aria-labelledby="imp-title">
        <h2 id="imp-title">匯入 Excel</h2>
        <ol className="steps" aria-label="匯入步驟">
          {steps.map((s, i) => (
            <li key={s} aria-current={s === step ? 'step' : undefined}>
              {i + 1}. {STEP_LABEL[s]}
            </li>
          ))}
        </ol>

        {step === 'file' && (
          <div className="stack">
            <p>
              請準備 .xlsx
              檔，第一列是欄名。必填：英文單字（word）、中文解釋（meaning_zh）、詞性（part_of_speech）；選填：音標、英文例句、例句翻譯、程度、標籤。
            </p>
            <label className="btn primary file-btn">
              {busy ? '讀取中…' : '選擇 .xlsx 檔案'}
              <input
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void onFile(f);
                }}
              />
            </label>
          </div>
        )}

        {step === 'map' && sheet && mapping && (
          <div className="stack">
            <p className="muted">檔案：{filename}</p>
            {sheets.length > 1 && (
              <label className="field">
                <span className="field-label">工作表</span>
                <select
                  value={sheetIdx}
                  onChange={(e) => {
                    const i = Number(e.target.value);
                    setSheetIdx(i);
                    setMapping(autoMap(sheets[i]!.headers));
                  }}
                >
                  {sheets.map((s, i) => (
                    <option key={s.name} value={i}>
                      {s.name}（{s.rows.length} 列）
                    </option>
                  ))}
                </select>
              </label>
            )}
            <table className="map-table">
              <thead>
                <tr>
                  <th scope="col">系統欄位</th>
                  <th scope="col">對應到檔案的欄</th>
                </tr>
              </thead>
              <tbody>
                {IMPORT_FIELDS.map((f) => (
                  <tr key={f}>
                    <th scope="row">
                      {FIELD_LABEL[f]}
                      {REQUIRED_FIELDS.includes(f) && ' *'}
                    </th>
                    <td>
                      <select
                        aria-label={`${FIELD_LABEL[f]}對應欄位`}
                        value={mapping[f]}
                        onChange={(e) => setMapping({ ...mapping, [f]: Number(e.target.value) })}
                      >
                        <option value={-1}>（不匯入）</option>
                        {sheet.headers.map((h, i) => (
                          <option key={i} value={i}>
                            {h || `第 ${i + 1} 欄（無標題）`}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {problems.length > 0 && (
              <Notice kind="warn">
                {problems.map((p) => (
                  <div key={p}>{p}</div>
                ))}
              </Notice>
            )}
            <div className="row">
              <button className="btn" onClick={() => setStep('file')}>
                重新選檔
              </button>
              <button className="btn primary" disabled={problems.length > 0} onClick={toPreview}>
                下一步：檢查資料
              </button>
            </div>
          </div>
        )}

        {step === 'preview' && preview && (
          <div className="stack">
            <p>
              共 {preview.counts.total} 列：可匯入 {preview.counts.ok}、注意 {preview.counts.warning}、錯誤{' '}
              {preview.counts.error}
              {preview.counts.duplicates > 0 && `（其中重複 ${preview.counts.duplicates}）`}
            </p>
            <div className="row" role="group" aria-label="篩選">
              {(['all', 'error', 'warning'] as const).map((k) => (
                <button
                  key={k}
                  className={`btn small ${filter === k ? 'on' : ''}`}
                  aria-pressed={filter === k}
                  onClick={() => setFilter(k)}
                >
                  {{ all: '全部', error: '只看錯誤', warning: '只看注意' }[k]}
                </button>
              ))}
              {preview.counts.error + preview.counts.warning > 0 && (
                <button className="btn small" onClick={downloadIssues}>
                  下載錯誤清單（CSV）
                </button>
              )}
            </div>
            {csvText && (
              <Notice kind="info">
                <p>如果檔案沒有存下來，可以複製錯誤清單：</p>
                <button className="btn small" onClick={() => copyText(csvText)}>
                  複製錯誤清單
                </button>
              </Notice>
            )}
            <div className="scroll">
              <table className="preview stack-table">
                <thead>
                  <tr>
                    <th>列</th>
                    <th>狀態</th>
                    <th>英文</th>
                    <th>中文</th>
                    <th>詞性</th>
                    <th>說明</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.slice(0, 300).map((r) => (
                    <tr key={r.row_no} className={r.status}>
                      <td data-l="列">{r.row_no}</td>
                      <td data-l="狀態">
                        {r.status === 'error' ? '✕ ' : r.status === 'warning' ? '! ' : '✓ '}
                        {STATUS_LABEL[r.status]}
                      </td>
                      <td data-l="英文">{r.data.word}</td>
                      <td data-l="中文">{r.data.meaning_zh}</td>
                      <td data-l="詞性">{r.data.part_of_speech ?? ''}</td>
                      <td data-l="說明">
                        {r.issues.length === 0
                          ? null
                          : r.issues.map((i, k) => (
                              <div key={k}>
                                {FIELD_LABEL[i.field as keyof typeof FIELD_LABEL] ?? i.field}：{i.message}
                                {i.suggestion && <span className="muted">（{i.suggestion}）</span>}
                              </div>
                            ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {shown.length > 300 && <p className="muted small">只顯示前 300 列；完整清單請下載 CSV。</p>}

            <fieldset className="stack">
              <legend>匯入到</legend>
              <select aria-label="匯入到哪個字庫" value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="__new__">建立新字庫</option>
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              {target === '__new__' && (
                <input aria-label="新字庫名稱" value={newName} onChange={(e) => setNewName(e.target.value)} />
              )}
            </fieldset>
            <fieldset className="stack">
              <legend>英文已經存在時</legend>
              {(
                [
                  ['skip', '略過（不改任何既有內容）'],
                  ['new_sense', '中文不同就新增為另一個字義'],
                  ['fill', '只補空白欄位（例如沒有音標、例句時補上），不覆蓋'],
                ] as const
              ).map(([v, label]) => (
                <label key={v} className="check">
                  <input type="radio" name="dup" checked={strategy === v} onChange={() => setStrategy(v)} />
                  {label}
                </label>
              ))}
            </fieldset>
            {preview.counts.error > 0 && (
              <label className="check">
                <input type="checkbox" checked={onlyValid} onChange={(e) => setOnlyValid(e.target.checked)} />
                只匯入有效列（{preview.counts.error} 列錯誤不匯入）
              </label>
            )}
            <div className="row">
              <button className="btn" onClick={() => setStep('map')}>
                上一步
              </button>
              <button
                className="btn primary"
                disabled={
                  busy ||
                  (preview.counts.error > 0 && !onlyValid) ||
                  preview.counts.total === preview.counts.error
                }
                onClick={doCommit}
              >
                確認匯入
              </button>
            </div>
          </div>
        )}

        {step === 'result' && result && (
          <div className="stack">
            <Notice kind="ok">匯入完成：{result.job.filename}</Notice>
            <dl className="kv">
              <dt>新增單字</dt>
              <dd>{result.job.totals.inserted_lexemes}</dd>
              <dt>新增字義</dt>
              <dd>{result.job.totals.inserted_senses}</dd>
              <dt>加入字庫</dt>
              <dd>{result.job.totals.linked}</dd>
              <dt>略過</dt>
              <dd>{result.job.totals.skipped}</dd>
              <dt>錯誤未匯入</dt>
              <dd>{result.job.totals.invalid}</dd>
            </dl>
            <details>
              <summary>逐列結果</summary>
              <ul className="plain small">
                {result.rows.map((r) => (
                  <li key={r.id}>
                    第 {r.row_no} 列：{RESULT_LABEL[r.status]}
                  </li>
                ))}
              </ul>
            </details>
            <button className="btn primary" onClick={() => onDone(target)}>
              查看字庫
            </button>
          </div>
        )}
        {err && <Notice kind="error">{err}</Notice>}
      </section>
    </>
  );
}

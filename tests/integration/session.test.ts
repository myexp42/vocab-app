import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { freshDb, stepClock } from './helpers';
import { applySeed } from '../../src/db/seed';
import { SCHEMA_VERSION, VocabDb } from '../../src/db/schema';
import { ALGORITHM_VERSION } from '../../src/config/algorithm';
import { CatalogService } from '../../src/services/catalog';
import { SessionService } from '../../src/services/session';
import type { SessionConfig } from '../../src/domain/learning';
import { buildBackup, parseBackup, restoreBackup } from '../../src/services/backup';
import { sha256Hex, stableStringify } from '../../src/lib/stableJson';

let db: VocabDb;
let clock: ReturnType<typeof stepClock>;
let svc: SessionService;
const TZ = 'Asia/Taipei';
const cfg = (p: Partial<SessionConfig> = {}): SessionConfig => ({
  wordbook_ids: ['builtin-elementary'],
  modes: ['mcq'],
  plan: 'single',
  count: 5,
  order: 'original',
  ...p,
});
let k = 0;
const key = () => `k${k++}`;

beforeEach(async () => {
  db = freshDb();
  clock = stepClock('2026-12-09T15:00:00Z'); // 台北 23:00
  svc = new SessionService(db, clock, TZ);
  await applySeed(db, clock);
});

describe('建立 Session（SES-01、D-09／10）', () => {
  it('四選一：4 個不重複選項、含正解；題目快照固定', async () => {
    const s = await svc.createSession(cfg(), 42);
    const items = await svc.items(s.id);
    expect(items).toHaveLength(5);
    expect(items.map((i) => i.word)).toEqual(['apple', 'cat', 'dog', 'book', 'happy']);
    for (const it of items) {
      expect(it.choices).toHaveLength(4);
      expect(new Set(it.choices!.map((c) => c.text)).size).toBe(4);
      expect(it.choices!.some((c) => c.id === it.lexeme_id)).toBe(true);
    }
  });

  it('同一 seed 產生完全相同的題序與選項（AC-006、13.3）', async () => {
    const c = cfg({ order: 'random', modes: ['mcq', 'listening'], plan: 'mixed', count: 8 });
    const a = await svc.items((await svc.createSession(c, 7)).id);
    const db2 = freshDb();
    await applySeed(db2, clock);
    const b = await new SessionService(db2, clock, TZ).items(
      (await new SessionService(db2, clock, TZ).createSession(c, 7)).id,
    );
    const strip = (xs: typeof a) =>
      xs.map((x) => [x.word, x.mode, x.direction, x.choices?.map((c) => c.text)]);
    expect(strip(b)).toEqual(strip(a));
  });

  it('同詞多模式：每字每模式一題，同一個字不會相鄰', async () => {
    const items = await svc.items(
      (await svc.createSession(cfg({ modes: ['spelling', 'listening'], plan: 'all_modes', count: 3 }), 1)).id,
    );
    expect(items).toHaveLength(6);
    for (let i = 1; i < items.length; i++) expect(items[i]!.lexeme_id).not.toBe(items[i - 1]!.lexeme_id);
  });

  it('沒有字可練 → INSUFFICIENT_ITEMS', async () => {
    const wb = await new CatalogService(db, clock).createWordbook('空');
    await expect(svc.createSession(cfg({ wordbook_ids: [wb.id] }))).rejects.toMatchObject({
      code: 'INSUFFICIENT_ITEMS',
    });
  });

  it('多義詞題目綁定字義（AC-013）：bank 的兩個字義', async () => {
    const items = await svc.items(
      (await svc.createSession(cfg({ wordbook_ids: ['builtin-junior'], modes: ['spelling'], count: 10 }), 3))
        .id,
    );
    const bank = items.find((i) => i.word === 'bank')!;
    expect(bank.meaning_zh).toBe('銀行');
    expect(bank.part_of_speech).toBe('noun');
    expect(bank.example_en).toContain('bank');
  });
});

describe('作答與評分（SES-02、ALG-02／03）', () => {
  it('四選一答對：quality 5，熟悉度 0 → 30，紀錄完整', async () => {
    const s = await svc.createSession(cfg(), 1);
    const { item } = (await svc.currentItem(s.id))!;
    const r = await svc.submitAttempt(s.id, item.id, {
      idempotency_key: key(),
      answer: item.lexeme_id,
      latency_ms: 1200,
    });
    expect(r).toMatchObject({
      correct: true,
      can_retry: false,
      progress: { mode: 'mcq', before: 0, after: 30 },
    });
    expect(r.attempt).toMatchObject({
      attempt_no: 1,
      quality: 5,
      evidence_factor: 1,
      latency_ms: 1200,
      algorithm_version: ALGORITHM_VERSION,
      local_day: '2026-12-09',
    });
  });

  it('AC-005 重送同一提交只建立一筆', async () => {
    const s = await svc.createSession(cfg(), 1);
    const { item } = (await svc.currentItem(s.id))!;
    const input = { idempotency_key: 'same', answer: item.lexeme_id, latency_ms: 10 };
    const [a, b] = await Promise.all([
      svc.submitAttempt(s.id, item.id, input),
      svc.submitAttempt(s.id, item.id, input),
    ]);
    expect(await db.attempts.count()).toBe(1);
    expect([a.duplicate, b.duplicate].sort()).toEqual([false, true]);
    expect(a.attempt.id).toBe(b.attempt.id);
    expect((await svc.progressOf(item.lexeme_id, 'mcq'))!.attempts).toBe(1);
  });

  it('AC-002（首錯部分）四選一答錯：記錄首次錯誤、不能再答、可前進', async () => {
    const s = await svc.createSession(cfg(), 1);
    const { item } = (await svc.currentItem(s.id))!;
    const wrong = item.choices!.find((c) => c.id !== item.lexeme_id)!.id;
    const r = await svc.submitAttempt(s.id, item.id, {
      idempotency_key: key(),
      answer: wrong,
      latency_ms: 10,
    });
    expect(r).toMatchObject({ correct: false, can_retry: false });
    expect(r.attempt).toMatchObject({ quality: 2, error_type: 'wrong_choice', score_after: 1 }); // 0 + 0.3×30 − 8 = 1
    await expect(
      svc.submitAttempt(s.id, item.id, { idempotency_key: key(), answer: item.lexeme_id, latency_ms: 10 }),
    ).rejects.toMatchObject({
      code: 'SESSION_STATE_CONFLICT',
    });
    expect((await svc.advance(s.id)).cursor).toBe(1);
  });

  it('AC-003／AC-010 拼字：「 aPle 」判錯並顯示差異；提示後重試答對，首錯仍保留、增幅較小', async () => {
    const s = await svc.createSession(cfg({ modes: ['spelling'] }), 1);
    const { item } = (await svc.currentItem(s.id))!;
    expect(item.word).toBe('apple');
    const r1 = await svc.submitAttempt(s.id, item.id, {
      idempotency_key: key(),
      answer: ' aPle ',
      latency_ms: 3000,
    });
    expect(r1).toMatchObject({ correct: false, can_retry: true });
    expect(r1.attempt.answer_raw).toBe(' aPle '); // 保存原始輸入
    expect(r1.diff!.filter((d) => d.op === 'missing')).toEqual([{ op: 'missing', ch: 'p' }]);
    const r2 = await svc.submitAttempt(s.id, item.id, {
      idempotency_key: key(),
      answer: 'Apple',
      hint_events: [{ type: 'first_letter', at_ms: 500 }],
      latency_ms: 2000,
    });
    expect(r2.attempt).toMatchObject({ attempt_no: 2, is_correct: true, quality: 3 });
    expect(r2.attempt.evidence_factor).toBeCloseTo(0.75 * 0.7, 4);
    const all = await db.attempts.where('session_item_id').equals(item.id).sortBy('attempt_no');
    expect(all.map((a) => a.is_correct)).toEqual([false, true]);
    // 第三次不允許
    await expect(
      svc.submitAttempt(s.id, item.id, { idempotency_key: key(), answer: 'apple', latency_ms: 1 }),
    ).rejects.toThrow();
  });

  it('已拿掉的模式（英翻中、中翻英、單字卡）不能建立新的一輪（ADR-004）', async () => {
    for (const m of ['en_to_zh', 'zh_to_en', 'flashcard'] as const)
      await expect(svc.createSession(cfg({ modes: [m] }))).rejects.toThrow('沒有開放');
  });

  it('四選一可只出中選英；兩個方向都選時在混合安排中各自成為題型', async () => {
    const only = await svc.items(
      (await svc.createSession(cfg({ mcq_directions: ['zh_en'], count: 5 }), 4)).id,
    );
    expect(only.every((i) => i.direction === 'zh_en')).toBe(true);
    expect(only[0]!.choices!.map((c) => c.text)).toContain('apple');
    const both = await svc.items(
      (await svc.createSession(cfg({ mcq_directions: ['en_zh', 'zh_en'], plan: 'all_modes', count: 3 }), 4))
        .id,
    );
    expect(both).toHaveLength(6);
    for (const w of ['apple', 'cat', 'dog'])
      expect(
        both
          .filter((i) => i.word === w)
          .map((i) => i.direction)
          .sort(),
      ).toEqual(['en_zh', 'zh_en']);
  });

  it('AC-004（服務層）聽力技術跳過：熟悉度不變、不計入備份題數', async () => {
    const s = await svc.createSession(cfg({ modes: ['listening'] }), 1);
    const { item } = (await svc.currentItem(s.id))!;
    const r = await svc.submitAttempt(s.id, item.id, {
      idempotency_key: key(),
      technical_skip: true,
      latency_ms: 0,
    });
    expect(r.attempt).toMatchObject({ quality: null, error_type: 'technical_skip' });
    expect(r.progress).toBeNull();
    expect(await svc.progressOf(item.lexeme_id, 'listening')).toBeUndefined();
    expect((await db.meta.get('attempts_since_backup'))?.value ?? 0).toBe(0);
  });

  it('跳過：quality 0、error_type skipped', async () => {
    const s = await svc.createSession(cfg({ modes: ['spelling'] }), 1);
    const { item } = (await svc.currentItem(s.id))!;
    const r = await svc.submitAttempt(s.id, item.id, {
      idempotency_key: key(),
      skipped: true,
      latency_ms: 5,
    });
    expect(r.attempt).toMatchObject({ quality: 0, error_type: 'skipped', is_correct: false });
    expect(r.can_retry).toBe(false);
  });

  it('有作答紀錄的自訂詞條只會從字庫移除，不刪核心', async () => {
    const cat = new CatalogService(db, clock);
    const wb = await cat.createWordbook('A');
    for (const [w, m] of [
      ['owl', '貓頭鷹'],
      ['fox', '狐狸'],
      ['bee', '蜜蜂'],
      ['ant', '螞蟻'],
    ] as const)
      await cat.addWord({ wordbook_id: wb.id, word: w, meaning_zh: m, part_of_speech: 'noun' });
    const s = await svc.createSession(cfg({ wordbook_ids: [wb.id], modes: ['mcq'], count: 1 }), 1);
    const { item } = (await svc.currentItem(s.id))!;
    await svc.submitAttempt(s.id, item.id, { idempotency_key: key(), answer: item.lexeme_id, latency_ms: 1 });
    const entry = (await cat.listEntries(wb.id)).items.find((v) => v.lexeme.id === item.lexeme_id)!.entry;
    expect(await cat.deleteWord(entry.id)).toBe('unlinked');
    expect(await db.lexemes.get(item.lexeme_id)).toBeDefined();
  });
});

describe('暫停與續學（FLOW-003／004、AC-006）', () => {
  it('暫停中不能作答；跨日恢復後題序不變、session 日期不變、作答記新日期', async () => {
    const s = await svc.createSession(cfg({ order: 'random', count: 6 }), 99);
    const before = (await svc.items(s.id)).map((i) => [i.word, i.choices]);
    let cur = (await svc.currentItem(s.id))!;
    await svc.submitAttempt(s.id, cur.item.id, {
      idempotency_key: key(),
      answer: cur.item.lexeme_id,
      latency_ms: 1,
    });
    await svc.advance(s.id);
    await svc.pause(s.id);
    cur = (await svc.currentItem(s.id))!;
    await expect(
      svc.submitAttempt(s.id, cur.item.id, {
        idempotency_key: key(),
        answer: cur.item.lexeme_id,
        latency_ms: 1,
      }),
    ).rejects.toMatchObject({
      code: 'SESSION_STATE_CONFLICT',
    });
    expect((await svc.findResumable())?.id).toBe(s.id);

    clock.advance(2 * 3600_000); // 台北跨到 12/10
    const svc2 = new SessionService(db, clock, TZ); // 模擬重新開 App
    await svc2.resume(s.id);
    expect((await svc2.items(s.id)).map((i) => [i.word, i.choices])).toEqual(before);
    const s2 = await svc2.getSession(s.id);
    expect(s2).toMatchObject({ cursor: 1, local_day: '2026-12-09', status: 'ACTIVE' });
    cur = (await svc2.currentItem(s.id))!;
    const r = await svc2.submitAttempt(s.id, cur.item.id, {
      idempotency_key: key(),
      answer: cur.item.lexeme_id,
      latency_ms: 1,
    });
    expect(r.attempt.local_day).toBe('2026-12-10');
  });

  it('未作答不能前進；全部答完 → COMPLETED；結束本輪保留紀錄', async () => {
    const s = await svc.createSession(cfg({ count: 2 }), 1);
    await expect(svc.advance(s.id)).rejects.toMatchObject({ code: 'SESSION_STATE_CONFLICT' });
    for (let i = 0; i < 2; i++) {
      const { item } = (await svc.currentItem(s.id))!;
      await svc.submitAttempt(s.id, item.id, {
        idempotency_key: key(),
        answer: item.lexeme_id,
        latency_ms: 1,
      });
      await svc.advance(s.id);
    }
    expect((await svc.getSession(s.id)).status).toBe('COMPLETED');
    expect(await svc.findResumable()).toBeNull();

    const s3 = await svc.createSession(cfg({ count: 2 }), 2);
    const { item } = (await svc.currentItem(s3.id))!;
    await svc.submitAttempt(s3.id, item.id, {
      idempotency_key: key(),
      answer: item.lexeme_id,
      latency_ms: 1,
    });
    await svc.abandon(s3.id);
    expect((await svc.getSession(s3.id)).status).toBe('ABANDONED');
    expect(await db.attempts.where('session_id').equals(s3.id).count()).toBe(1);
  });
});

describe('摘要（12 章口徑）', () => {
  it('首次正確率、最終完成、提示、熟悉度變化', async () => {
    const s = await svc.createSession(cfg({ modes: ['spelling'], count: 2 }), 1);
    let { item } = (await svc.currentItem(s.id))!;
    await svc.submitAttempt(s.id, item.id, { idempotency_key: key(), answer: 'aple', latency_ms: 1 });
    await svc.submitAttempt(s.id, item.id, {
      idempotency_key: key(),
      answer: 'apple',
      hint_events: [{ type: 'length', at_ms: 1 }],
      latency_ms: 1,
    });
    await svc.advance(s.id);
    ({ item } = (await svc.currentItem(s.id))!);
    await svc.submitAttempt(s.id, item.id, { idempotency_key: key(), answer: item.word, latency_ms: 1 });
    await svc.advance(s.id);
    const sum = await svc.summary(s.id);
    expect(sum).toMatchObject({
      items: 2,
      first_try: { correct: 1, total: 2 },
      final_done: 2,
      hint_items: 1,
      hintable_items: 2,
    });
    expect(sum.wrong.map((w) => w.word)).toEqual(['apple']);
    expect(sum.mode_changes[0]).toMatchObject({ mode: 'spelling', words: 2, before: 0 });
  });
});

describe('schema 遷移與備份（DATA-05、SET-005）', () => {
  it('v1 資料庫升級到最新版：既有資料保留，新表可用', async () => {
    const name = `mig-${Date.now()}`;
    const v1 = new Dexie(name);
    v1.version(1).stores({
      settings: 'key',
      meta: 'key',
      wordbooks: 'id, type, sort_order',
      lexemes: 'id, &normalized_key',
      senses: 'id, lexeme_id, overrides_sense_id',
      examples: 'id, sense_id',
      entries: 'id, wordbook_id, lexeme_id, &[wordbook_id+lexeme_id], *tags',
      import_jobs: 'id, created_at',
      import_rows: 'id, job_id',
      snapshots: 'id, created_at',
    });
    await v1.table('wordbooks').add({
      id: 'w1',
      type: 'custom',
      level: 'custom',
      name: '舊字庫',
      version: 1,
      readonly: false,
      sort_order: 9,
      created_at: 'x',
      archived_at: null,
    });
    v1.close();
    const v2 = new VocabDb(name);
    await v2.open();
    expect(v2.verno).toBe(SCHEMA_VERSION);
    expect(await v2.overall_progress.count()).toBe(0);
    expect((await v2.wordbooks.get('w1'))?.name).toBe('舊字庫');
    expect(await v2.attempts.count()).toBe(0);
  });

  it('備份含作答紀錄；M1（schema 1）的備份檔仍可還原', async () => {
    const s = await svc.createSession(cfg(), 1);
    const { item } = (await svc.currentItem(s.id))!;
    await svc.submitAttempt(s.id, item.id, { idempotency_key: key(), answer: item.lexeme_id, latency_ms: 1 });
    const b = await buildBackup(db, clock, 'test');
    expect(b.tables.attempts).toHaveLength(1);
    expect(b.tables.mode_progress).toHaveLength(1);

    // 模擬 M1 產生的舊備份：沒有新表、schema_version 1
    const old = { ...b, schema_version: 1, tables: { ...b.tables } } as Record<string, unknown> & {
      tables: Record<string, unknown>;
    };
    for (const t of ['sessions', 'session_items', 'attempts', 'mode_progress']) delete old.tables[t];
    delete old.checksum;
    old.checksum = await sha256Hex(
      stableStringify({
        format: old.format,
        schema_version: 1,
        app_version: old.app_version,
        created_at: old.created_at,
        tables: old.tables,
      }),
    );
    const { backup } = await parseBackup(JSON.stringify(old));
    const target = freshDb();
    await applySeed(target, clock);
    await restoreBackup(target, clock, backup, 'test');
    expect(await target.attempts.count()).toBe(0);
    expect(await target.wordbooks.count()).toBe(3);
  });
});

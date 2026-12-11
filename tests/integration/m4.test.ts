import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { freshDb, stepClock } from './helpers';
import { applySeed } from '../../src/db/seed';
import { SCHEMA_VERSION, type VocabDb } from '../../src/db/schema';
import { DEFAULT_SETTINGS, FOCUS_SESSION_MAX, type Settings } from '../../src/config/app';
import { SessionService } from '../../src/services/session';
import { ProgressService } from '../../src/services/progress';
import { FavoriteService } from '../../src/services/favorites';
import { ReviewService } from '../../src/services/review';
import { CatalogService } from '../../src/services/catalog';
import { buildBackup, parseBackup, restoreBackup } from '../../src/services/backup';
import type { SessionConfig, SessionItem } from '../../src/domain/learning';
import { setTtsProvider, speak, webSpeechProvider } from '../../src/lib/tts';

const TZ = 'Asia/Taipei';
const DAY = 86_400_000;
let db: VocabDb;
let clock: ReturnType<typeof stepClock>;
let svc: SessionService;
let fav: FavoriteService;
let review: ReviewService;
let k = 0;
const key = () => `m4-${k++}`;
const cfg = (p: Partial<SessionConfig> = {}): SessionConfig => ({
  wordbook_ids: ['builtin-elementary'],
  modes: ['mcq'],
  mcq_directions: ['en_zh'],
  plan: 'single',
  count: 5,
  order: 'original',
  ...p,
});
const settings = (p: Partial<Settings> = {}): Settings => ({
  ...DEFAULT_SETTINGS,
  active_wordbook_ids: ['builtin-elementary'],
  order: 'original',
  ...p,
});

beforeEach(async () => {
  db = freshDb();
  clock = stepClock('2026-12-09T02:00:00Z');
  svc = new SessionService(db, clock, TZ);
  fav = new FavoriteService(db, clock);
  review = new ReviewService(db, clock);
  await applySeed(db, clock);
});

const right = (it: SessionItem) => (it.mode === 'spelling' ? it.word : it.lexeme_id);
const wrong = (it: SessionItem) =>
  it.mode === 'spelling' ? 'zzzz' : it.choices!.find((c) => c.id !== it.lexeme_id)!.id;

async function playAll(id: string, bad: (it: SessionItem) => boolean = () => false) {
  for (let n = 0; n < 300; n++) {
    const cur = await svc.currentItem(id);
    if (!cur) break;
    await svc.submitAttempt(id, cur.item.id, {
      idempotency_key: key(),
      answer:
        bad(cur.item) && cur.item.phase !== 'review' && cur.item.phase !== 'requeue'
          ? wrong(cur.item)
          : right(cur.item),
      latency_ms: 1,
    });
    clock.advance(1000);
    if ((await svc.advance(id)).status === 'COMPLETED') break;
  }
}
const lexId = async (word: string) => (await db.lexemes.where('normalized_key').equals(word).first())!.id;

describe('收藏與分類（FR-FAV-001／002、AC-014）', () => {
  it('同一個字只有一個收藏狀態，可屬於多個分類', async () => {
    const apple = await lexId('apple');
    await fav.setFavorite(apple, true);
    await fav.setFavorite(apple, true);
    expect(await db.favorites.count()).toBe(1);
    const a = await fav.createCollection('水果');
    const b = await fav.createCollection('常錯');
    await fav.setMembership(a.id, apple, true);
    await fav.setMembership(b.id, apple, true);
    expect(await fav.membership(apple)).toEqual(new Set([a.id, b.id]));
    expect((await fav.collections()).map((c) => [c.name, c.count])).toEqual([
      ['水果', 1],
      ['常錯', 1],
    ]);
  });

  it('加入分類會自動收藏；取消收藏會移出所有分類', async () => {
    const cat = await lexId('cat');
    const c = await fav.createCollection('動物');
    await fav.setMembership(c.id, cat, true);
    expect(await fav.isFavorite(cat)).toBe(true);
    await fav.setFavorite(cat, false);
    expect(await fav.membership(cat)).toEqual(new Set());
    expect((await fav.collections())[0]!.count).toBe(0);
  });

  it('AC-014：刪除分類只刪分類與關聯，收藏仍在', async () => {
    const dog = await lexId('dog');
    const c = await fav.createCollection('動物');
    await fav.setMembership(c.id, dog, true);
    await fav.deleteCollection(c.id);
    expect(await db.favorite_collections.count()).toBe(0);
    expect(await db.favorite_memberships.count()).toBe(0);
    expect(await fav.isFavorite(dog)).toBe(true);
    expect((await review.favorites()).map((w) => w.word)).toEqual(['dog']);
  });

  it('分類：名稱必填、不可重複、改名、排序、封存', async () => {
    await expect(fav.createCollection('  ')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const a = await fav.createCollection('A');
    const b = await fav.createCollection('B');
    await expect(fav.createCollection('a')).rejects.toThrow('同名');
    await fav.renameCollection(a.id, 'Alpha');
    await expect(fav.renameCollection(b.id, 'alpha')).rejects.toThrow('同名');
    await fav.moveCollection(b.id, -1);
    expect((await fav.collections()).map((c) => c.name)).toEqual(['B', 'Alpha']);
    await fav.setArchived(b.id, true);
    expect((await fav.collections()).map((c) => c.name)).toEqual(['Alpha']);
    expect((await fav.collections(true)).map((c) => c.name)).toEqual(['B', 'Alpha']);
  });

  it('收藏清單：新到舊、可只看某分類', async () => {
    const [apple, cat] = [await lexId('apple'), await lexId('cat')];
    await fav.setFavorite(apple, true);
    clock.advance(1000);
    await fav.setFavorite(cat, true);
    const c = await fav.createCollection('動物');
    await fav.setMembership(c.id, cat, true);
    expect((await review.favorites()).map((w) => w.word)).toEqual(['cat', 'apple']);
    expect((await review.favorites(c.id)).map((w) => w.word)).toEqual(['cat']);
  });

  it('收藏的字在今日複習優先分數 +5（7.7）', async () => {
    const s = await svc.createSession(cfg({ count: 2 }), 1);
    await playAll(s.id);
    clock.advance(2 * DAY);
    const prog = new ProgressService(db, clock, TZ);
    const before = await prog.todayPlan(settings({ daily_new: 0 }));
    expect(before.reviews).toHaveLength(2);
    // 兩個字條件相同 → 收藏第二個，它就排到前面
    await fav.setFavorite(before.reviews[1]!, true);
    const after = await prog.todayPlan(settings({ daily_new: 0 }));
    expect(after.reviews[0]).toBe(before.reviews[1]);
  });
});

describe('錯題本（FR-ERR-001～003）', () => {
  it('首次答錯的字進錯題本；可依題型、程度、次數、時間、狀態篩選', async () => {
    const s = await svc.createSession(cfg({ count: 4 }), 1);
    await playAll(s.id, (it) => it.word === 'apple' || it.word === 'cat');
    let r = await review.errorBook();
    expect(r.items.map((w) => w.word).sort()).toEqual(['apple', 'cat']);
    expect(r.items[0]!.error!.modes).toEqual(['mcq']);
    expect(r.items[0]!.levels).toEqual(['elementary']);
    expect((await review.errorBook({ mode: 'spelling' })).items).toEqual([]);
    expect((await review.errorBook({ level: 'senior_high' })).items).toEqual([]);
    expect((await review.errorBook({ min_count: 2 })).items).toEqual([]);
    clock.advance(10 * DAY);
    expect((await review.errorBook({ since_days: 7 })).items).toEqual([]);
    expect((await review.errorBook({ since_days: 30 })).items).toHaveLength(2);
    r = await review.errorBook({ status: 'improved' });
    expect(r).toMatchObject({ items: [], open: 2, improved: 0 });
  });

  it('連續 3 次無提示答對、14 天沒錯 → 已改善（仍保留紀錄）', async () => {
    const apple = await lexId('apple');
    const s = await svc.createSession(cfg({ count: 1 }), 1);
    await playAll(s.id, () => true);
    for (let i = 0; i < 3; i++) {
      clock.advance(5 * DAY);
      const p = await svc.createSession(cfg({ count: 1 }), i + 10); // 原始順序第一個字 = apple
      expect((await svc.items(p.id))[0]!.lexeme_id).toBe(apple);
      expect((await review.errorBook({ status: 'all' })).improved).toBe(0);
      await playAll(p.id);
    }
    const r = await review.errorBook({ status: 'all' });
    expect(r.items[0]).toMatchObject({ word: 'apple' });
    expect(r.items[0]!.error).toMatchObject({ improved: true, error_count: 1 });
    expect(r).toMatchObject({ open: 0, improved: 1 });
  });

  it('只練錯題／收藏：智慧混合、最多 30 個字、可從結果回到複習中心', async () => {
    const s = await svc.createSession(cfg({ count: 5 }), 1);
    await playAll(s.id, () => true);
    const ids = (await review.errorBook()).items.map((w) => w.lexeme_id);
    const f = await svc.createFocusSession(ids, 'errors', settings(), 7);
    expect(f.config).toMatchObject({ plan: 'smart', source: 'errors', count: 5 });
    expect((await svc.items(f.id)).map((i) => i.lexeme_id)).toEqual(ids);
    const many = (await db.lexemes.toArray()).map((l) => l.id);
    expect(many.length).toBeGreaterThan(FOCUS_SESSION_MAX);
    const g = await svc.createFocusSession(many, 'favorites', settings(), 8);
    expect(g.config.count).toBe(FOCUS_SESSION_MAX);
    await expect(svc.createFocusSession([], 'errors', settings())).rejects.toMatchObject({
      code: 'INSUFFICIENT_ITEMS',
    });
  });
});

describe('資料與相容', () => {
  it('schema v4：備份含收藏，還原後一致；舊版（schema 3）備份仍可還原', async () => {
    expect(SCHEMA_VERSION).toBe(4);
    const apple = await lexId('apple');
    const c = await fav.createCollection('水果');
    await fav.setMembership(c.id, apple, true);
    const b = await buildBackup(db, clock, 'test');
    expect(b.tables.favorites).toHaveLength(1);
    expect(b.tables.favorite_memberships).toHaveLength(1);
    await fav.deleteCollection(c.id);
    await fav.setFavorite(apple, false);
    const { backup } = await parseBackup(JSON.stringify(b));
    await restoreBackup(db, clock, backup, 'test');
    expect(await fav.membership(apple)).toEqual(new Set([c.id]));
  });

  it('自訂字刪除核心時一併移除收藏', async () => {
    const cat = new CatalogService(db, clock);
    const wb = await cat.createWordbook('我的');
    await cat.addWord({ wordbook_id: wb.id, word: 'zebra', part_of_speech: 'noun', meaning_zh: '斑馬' });
    const z = await lexId('zebra');
    await fav.setFavorite(z, true);
    const entry = (await db.entries.where('lexeme_id').equals(z).first())!;
    expect(await cat.deleteWord(entry.id)).toBe('deleted');
    expect(await db.favorites.count()).toBe(0);
  });

  it('發音 adapter 可抽換；非預期錯誤統一轉成 AUDIO_UNAVAILABLE', async () => {
    const said: string[] = [];
    setTtsProvider({
      name: 'fake',
      available: async () => true,
      speak: async (t) => void said.push(t),
      stop: () => {},
    });
    await speak('apple');
    expect(said).toEqual(['apple']);
    setTtsProvider({
      name: 'broken',
      available: async () => true,
      speak: async () => {
        throw new Error('boom');
      },
      stop: () => {},
    });
    await expect(speak('apple')).rejects.toMatchObject({ code: 'AUDIO_UNAVAILABLE' });
    setTtsProvider(webSpeechProvider);
  });
});

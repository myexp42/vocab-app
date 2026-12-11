import type { VocabDb } from '../db/schema';
import { DomainError } from '../domain/enums';
import type { FavoriteCollection } from '../domain/favorites';
import { toUtcIso, type Clock } from '../lib/clock';
import { newId } from '../lib/id';

// 5.4 收藏（FR-FAV-001／002、AC-014）

export const COLLECTION_NAME_MAX = 30;

export class FavoriteService {
  constructor(
    private db: VocabDb,
    private clock: Clock,
  ) {}

  private now() {
    return toUtcIso(this.clock.now());
  }

  // ---------- 收藏狀態 ----------

  async isFavorite(lexemeId: string): Promise<boolean> {
    return !!(await this.db.favorites.get(lexemeId));
  }

  async favoriteIds(): Promise<Set<string>> {
    return new Set((await this.db.favorites.toArray()).map((f) => f.lexeme_id));
  }

  /** 收藏／取消收藏。取消時一併移除這個字的分類關聯（沒有收藏就不屬於任何分類） */
  async setFavorite(lexemeId: string, on: boolean): Promise<void> {
    if (!(await this.db.lexemes.get(lexemeId)))
      throw new DomainError('VALIDATION_ERROR', '找不到這個單字', 'lexeme_id');
    await this.db.transaction('rw', this.db.favorites, this.db.favorite_memberships, async () => {
      if (on) {
        if (!(await this.db.favorites.get(lexemeId)))
          await this.db.favorites.put({ lexeme_id: lexemeId, created_at: this.now() });
      } else {
        await this.db.favorites.delete(lexemeId);
        await this.db.favorite_memberships.where('lexeme_id').equals(lexemeId).delete();
      }
    });
  }

  /** 收藏的字（新到舊）；指定分類時只列該分類 */
  async list(collectionId?: string): Promise<{ lexeme_id: string; created_at: string }[]> {
    const favs = await this.db.favorites.toArray();
    let ids: Set<string> | null = null;
    if (collectionId)
      ids = new Set(
        (await this.db.favorite_memberships.where('collection_id').equals(collectionId).toArray()).map(
          (m) => m.lexeme_id,
        ),
      );
    return favs
      .filter((f) => !ids || ids.has(f.lexeme_id))
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.lexeme_id.localeCompare(b.lexeme_id));
  }

  // ---------- 分類 ----------

  async collections(includeArchived = false): Promise<(FavoriteCollection & { count: number })[]> {
    const all = (await this.db.favorite_collections.orderBy('sort_order').toArray()).filter(
      (c) => includeArchived || !c.archived_at,
    );
    const out = [];
    for (const c of all)
      out.push({
        ...c,
        count: await this.db.favorite_memberships.where('collection_id').equals(c.id).count(),
      });
    return out;
  }

  private async checkName(name: string, exceptId?: string): Promise<string> {
    const n = name.trim().replace(/\s+/g, ' ');
    if (!n) throw new DomainError('VALIDATION_ERROR', '請輸入分類名稱', 'name');
    if (n.length > COLLECTION_NAME_MAX)
      throw new DomainError('VALIDATION_ERROR', `分類名稱請在 ${COLLECTION_NAME_MAX} 字以內`, 'name');
    const dup = (await this.db.favorite_collections.toArray()).some(
      (c) => c.id !== exceptId && c.name.toLowerCase() === n.toLowerCase(),
    );
    if (dup) throw new DomainError('VALIDATION_ERROR', '已經有同名的分類', 'name');
    return n;
  }

  private async get(id: string): Promise<FavoriteCollection> {
    const c = await this.db.favorite_collections.get(id);
    if (!c) throw new DomainError('VALIDATION_ERROR', '找不到這個分類', 'collection_id');
    return c;
  }

  async createCollection(name: string): Promise<FavoriteCollection> {
    const n = await this.checkName(name);
    const last = await this.db.favorite_collections.orderBy('sort_order').last();
    const now = this.now();
    const c: FavoriteCollection = {
      id: newId(),
      name: n,
      sort_order: (last?.sort_order ?? 0) + 1,
      archived_at: null,
      created_at: now,
      updated_at: now,
    };
    await this.db.favorite_collections.add(c);
    return c;
  }

  async renameCollection(id: string, name: string): Promise<void> {
    await this.get(id);
    const n = await this.checkName(name, id);
    await this.db.favorite_collections.update(id, { name: n, updated_at: this.now() });
  }

  /** 排序：和上一個／下一個（未封存的）分類交換位置 */
  async moveCollection(id: string, dir: -1 | 1): Promise<void> {
    await this.db.transaction('rw', this.db.favorite_collections, async () => {
      const list = await this.db.favorite_collections.orderBy('sort_order').toArray();
      const i = list.findIndex((c) => c.id === id);
      if (i < 0) throw new DomainError('VALIDATION_ERROR', '找不到這個分類', 'collection_id');
      const j = i + dir;
      if (j < 0 || j >= list.length) return;
      const a = list[i]!;
      const b = list[j]!;
      const now = this.now();
      await this.db.favorite_collections.update(a.id, { sort_order: b.sort_order, updated_at: now });
      await this.db.favorite_collections.update(b.id, { sort_order: a.sort_order, updated_at: now });
    });
  }

  async setArchived(id: string, archived: boolean): Promise<void> {
    await this.get(id);
    await this.db.favorite_collections.update(id, {
      archived_at: archived ? this.now() : null,
      updated_at: this.now(),
    });
  }

  /** AC-014：刪除分類只刪分類與關聯，不取消詞條收藏 */
  async deleteCollection(id: string): Promise<void> {
    await this.get(id);
    await this.db.transaction('rw', this.db.favorite_collections, this.db.favorite_memberships, async () => {
      await this.db.favorite_memberships.where('collection_id').equals(id).delete();
      await this.db.favorite_collections.delete(id);
    });
  }

  // ---------- 分類成員 ----------

  async membership(lexemeId: string): Promise<Set<string>> {
    return new Set(
      (await this.db.favorite_memberships.where('lexeme_id').equals(lexemeId).toArray()).map(
        (m) => m.collection_id,
      ),
    );
  }

  /** 加入分類時自動收藏；移出分類不影響收藏 */
  async setMembership(collectionId: string, lexemeId: string, on: boolean): Promise<void> {
    await this.get(collectionId);
    if (!(await this.db.lexemes.get(lexemeId)))
      throw new DomainError('VALIDATION_ERROR', '找不到這個單字', 'lexeme_id');
    await this.db.transaction('rw', this.db.favorites, this.db.favorite_memberships, async () => {
      if (on) {
        if (!(await this.db.favorites.get(lexemeId)))
          await this.db.favorites.put({ lexeme_id: lexemeId, created_at: this.now() });
        await this.db.favorite_memberships.put({
          collection_id: collectionId,
          lexeme_id: lexemeId,
          created_at: this.now(),
        });
      } else await this.db.favorite_memberships.delete([collectionId, lexemeId]);
    });
  }
}

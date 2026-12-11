import { errorSummary, type ErrorSummary } from '../algorithms/errorbook';
import type { VocabDb } from '../db/schema';
import type { Level, Mode, Stage } from '../domain/enums';
import type { Attempt } from '../domain/learning';
import type { Clock } from '../lib/clock';
import { CatalogService } from './catalog';
import { FavoriteService } from './favorites';

// SCR-10 複習中心：錯題本（FR-ERR-001～003）與收藏清單

const DAY_MS = 86_400_000;

export interface ReviewWord {
  lexeme_id: string;
  word: string;
  meaning_zh: string;
  levels: Level[];
  stage: Stage;
  favorite: boolean;
  error: ErrorSummary | null;
  favorited_at: string | null;
}

export type ErrorStatus = 'open' | 'improved' | 'all';

export interface ErrorFilter {
  mode?: Mode | 'all';
  level?: Level | 'all';
  /** 最近幾天內答錯過；null = 不限 */
  since_days?: number | null;
  /** 至少答錯幾次 */
  min_count?: number;
  status?: ErrorStatus;
}

export class ReviewService {
  private catalog: CatalogService;
  private fav: FavoriteService;

  constructor(
    private db: VocabDb,
    private clock: Clock,
  ) {
    this.catalog = new CatalogService(db, clock);
    this.fav = new FavoriteService(db, clock);
  }

  private async describe(
    lexemeId: string,
    favs: Map<string, string>,
    error: ErrorSummary | null,
  ): Promise<ReviewWord | null> {
    const lx = await this.db.lexemes.get(lexemeId);
    if (!lx) return null;
    const sense = (await this.catalog.activeSenses(lexemeId))[0];
    const levels = new Set<Level>();
    for (const e of await this.db.entries.where('lexeme_id').equals(lexemeId).toArray()) {
      const wb = await this.db.wordbooks.get(e.wordbook_id);
      if (wb) levels.add(wb.level);
    }
    const op = await this.db.overall_progress.get(lexemeId);
    return {
      lexeme_id: lexemeId,
      word: lx.display_word,
      meaning_zh: sense?.meaning_zh ?? '',
      levels: [...levels],
      stage: op?.manual_stage ?? op?.auto_stage ?? 'NEW',
      favorite: favs.has(lexemeId),
      error,
      favorited_at: favs.get(lexemeId) ?? null,
    };
  }

  private async favMap(): Promise<Map<string, string>> {
    return new Map((await this.db.favorites.toArray()).map((f) => [f.lexeme_id, f.created_at]));
  }

  /** 全部有錯誤紀錄的詞條摘要（未篩選） */
  async errorSummaries(): Promise<ErrorSummary[]> {
    const byLex = new Map<string, Attempt[]>();
    await this.db.attempts.each((a) => {
      byLex.set(a.lexeme_id, [...(byLex.get(a.lexeme_id) ?? []), a]);
    });
    const repeats = new Set<string>();
    await this.db.session_items.each((it) => {
      if ((it.phase ?? 'main') !== 'main') repeats.add(it.id);
    });
    const now = this.clock.now();
    const out: ErrorSummary[] = [];
    for (const [id, list] of byLex) {
      const s = errorSummary(id, list, now, repeats);
      if (s) out.push(s);
    }
    return out;
  }

  /** FR-ERR-003：依題型、程度、最近答錯時間、答錯次數、改善狀態篩選；最近答錯的在前 */
  async errorBook(f: ErrorFilter = {}): Promise<{ items: ReviewWord[]; open: number; improved: number }> {
    const all = await this.errorSummaries();
    const now = this.clock.now();
    const favs = await this.favMap();
    let open = 0;
    let improved = 0;
    const items: ReviewWord[] = [];
    for (const s of all.sort(
      (a, b) => b.last_error_at.localeCompare(a.last_error_at) || a.lexeme_id.localeCompare(b.lexeme_id),
    )) {
      const w = await this.describe(s.lexeme_id, favs, s);
      if (!w) continue;
      if (s.improved) improved++;
      else open++;
      const status = f.status ?? 'open';
      if (status === 'open' && s.improved) continue;
      if (status === 'improved' && !s.improved) continue;
      if (f.mode && f.mode !== 'all' && !s.modes.includes(f.mode)) continue;
      if (f.level && f.level !== 'all' && !w.levels.includes(f.level)) continue;
      if (f.since_days && Date.parse(s.last_error_at) < now - f.since_days * DAY_MS) continue;
      if (f.min_count && s.error_count < f.min_count) continue;
      items.push(w);
    }
    return { items, open, improved };
  }

  /** 收藏的字（新到舊）；可只看某個分類 */
  async favorites(collectionId?: string): Promise<ReviewWord[]> {
    const favs = await this.favMap();
    const errors = new Map((await this.errorSummaries()).map((s) => [s.lexeme_id, s]));
    const out: ReviewWord[] = [];
    for (const f of await this.fav.list(collectionId)) {
      const w = await this.describe(f.lexeme_id, favs, errors.get(f.lexeme_id) ?? null);
      if (w) out.push(w);
    }
    return out;
  }
}

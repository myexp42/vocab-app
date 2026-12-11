import {
  listeningDistractors,
  mcqDistractors,
  balancedSlots,
  type Candidate,
} from '../algorithms/distractors';
import { pickSmartKind, type SmartModeState } from '../algorithms/mastery';
import { arrange, nextSchedule, requeueGap, requeuePosition, type RequeueKind } from '../algorithms/schedule';
import { evidenceFactor, qualityOf, updateModeScore, type Outcome } from '../algorithms/scoring';
import { isSpellingCorrect, normalizeAnswer, similarity, spellingDiff } from '../algorithms/spelling';
import {
  ENABLED_MODES,
  PRACTICE_MODES,
  ALGORITHM_VERSION,
  MAX_ATTEMPTS_PER_ITEM,
  REQUEUE,
  RETRY_MODES,
  SCHEDULE,
  SPELLING_SEVERE_SIMILARITY,
} from '../config/algorithm';
import { FOCUS_SESSION_MAX, type Settings } from '../config/app';
import type { Example, Sense, WordbookEntry } from '../domain/catalog';
import { DomainError, MODES, isSubjective, type ErrorType, type Mode } from '../domain/enums';
import type {
  McqDirection,
  ItemPhase,
  SessionSource,
  Attempt,
  ModeProgress,
  Session,
  SessionConfig,
  SessionItem,
  SubmitInput,
  SubmitResult,
} from '../domain/learning';
import { localDay, toUtcIso, type Clock } from '../lib/clock';
import { newId } from '../lib/id';
import { createRng, newSeed, shuffled, type Rng } from '../lib/random';
import { getMeta, setMeta, type VocabDb } from '../db/schema';
import { CatalogService } from './catalog';
import { ProgressService, type TodayPlan } from './progress';

// SessionService（10.1）＋ AssessmentService 的判題部分：建立、作答（冪等）、前進、暫停、恢復、摘要。

export const MAX_SESSION_WORDS = 200;
const CHOICE_MODES: readonly Mode[] = ['mcq', 'listening'];

interface Picked {
  lexeme_id: string;
  word: string;
  key: string;
  phonetic: string | null;
  sense: Sense;
  example_en: string | null;
  example_zh: string | null;
  difficulty: number | null;
}

export interface SessionSummary {
  session: Session;
  items: number;
  answered_items: number;
  first_try: { correct: number; total: number }; // 客觀題首次作答（排除技術跳過）
  final_done: number; // 最後達到正確／記得／模糊
  self_ratings: { remembered: number; fuzzy: number; unknown: number };
  hint_items: number;
  hintable_items: number;
  technical_skips: number;
  mode_changes: { mode: Mode; before: number; after: number; words: number }[];
  wrong: { word: string; meaning_zh: string; mode: Mode }[];
  /** 錯題重練（輪中重現＋輪末錯題）已作答的題數 */
  extra_answered: number;
}

type PlanEntry = { w: Picked; mode: Mode; dir: McqDirection | null };

export class SessionService {
  private catalog: CatalogService;
  private progress: ProgressService;

  constructor(
    private db: VocabDb,
    private clock: Clock,
    private timeZone: string,
  ) {
    this.catalog = new CatalogService(db, clock);
    this.progress = new ProgressService(db, clock, timeZone);
  }

  private now() {
    return toUtcIso(this.clock.now());
  }
  private today() {
    return localDay(this.clock.now(), this.timeZone);
  }

  // ---------- 選字 ----------

  /** 依字庫順序收集詞條（同一詞條只出現一次），並決定本輪綁定的字義 */
  async collect(wordbookIds: string[]): Promise<Picked[]> {
    // 批次讀取（NFR-001）：字庫條目 → 詞條 → 字義 → 例句，各一次查詢
    const entries: WordbookEntry[] = [];
    for (const wbId of wordbookIds)
      entries.push(...(await this.db.entries.where('wordbook_id').equals(wbId).sortBy('order_index')));
    const ids = [...new Set(entries.map((e) => e.lexeme_id))];
    const lexemes = new Map((await this.db.lexemes.bulkGet(ids)).filter((l) => !!l).map((l) => [l!.id, l!]));
    const senses = await this.db.senses.where('lexeme_id').anyOf(ids).toArray();
    const examples = await this.db.examples
      .where('sense_id')
      .anyOf(senses.map((x) => x.id))
      .toArray();
    const exBySense = new Map<string, Example[]>();
    for (const ex of examples) exBySense.set(ex.sense_id, [...(exBySense.get(ex.sense_id) ?? []), ex]);
    const byLex = new Map<string, Sense[]>();
    for (const x of senses) byLex.set(x.lexeme_id, [...(byLex.get(x.lexeme_id) ?? []), x]);

    const out: Picked[] = [];
    const seen = new Set<string>();
    for (const e of entries) {
      if (seen.has(e.lexeme_id)) continue;
      const lx = lexemes.get(e.lexeme_id);
      if (!lx) continue;
      const active = activeOf(byLex.get(lx.id) ?? []);
      if (!active.length) continue;
      // 字庫指定的字義（若被覆寫則用覆寫版），否則用主要字義
      const bound =
        active.find((x) => x.id === e.sense_id || x.overrides_sense_id === e.sense_id) ?? active[0]!;
      const ex = exBySense.get(bound.id)?.[0];
      seen.add(lx.id);
      out.push({
        lexeme_id: lx.id,
        word: lx.display_word,
        key: lx.normalized_key,
        phonetic: lx.phonetic,
        sense: bound,
        example_en: ex?.text_en ?? null,
        example_zh: ex?.text_zh ?? null,
        difficulty: e.difficulty,
      });
    }
    return out;
  }

  async availableCount(wordbookIds: string[]): Promise<number> {
    return (await this.collect(wordbookIds)).length;
  }

  /** 由易到難：字庫 difficulty（無資料視為 3）＋過去首次答錯率 × 2（7.7） */
  private async easyFirst(list: Picked[]): Promise<Picked[]> {
    const keyed = [];
    for (const [i, p] of list.entries()) {
      const firsts = (await this.db.attempts.where('lexeme_id').equals(p.lexeme_id).toArray()).filter(
        (a) => a.attempt_no === 1 && a.is_correct !== null,
      );
      const errRate = firsts.length ? firsts.filter((a) => !a.is_correct).length / firsts.length : 0;
      keyed.push({ p, i, k: (p.difficulty ?? 3) + errRate * 2 });
    }
    keyed.sort((a, b) => a.k - b.k || a.i - b.i);
    return keyed.map((x) => x.p);
  }

  // ---------- 建立 ----------

  validateConfig(c: SessionConfig): void {
    if (!c.wordbook_ids.length) throw new DomainError('VALIDATION_ERROR', '請至少選一個字庫', 'wordbook_ids');
    if (!c.modes.length) throw new DomainError('VALIDATION_ERROR', '請至少選一種學習模式', 'modes');
    if (c.modes.some((m) => !MODES.includes(m)))
      throw new DomainError('VALIDATION_ERROR', '學習模式不正確', 'modes');
    if (c.modes.some((m) => !PRACTICE_MODES.includes(m)))
      throw new DomainError('VALIDATION_ERROR', '選擇的學習模式目前沒有開放', 'modes');
    if (c.mcq_directions?.some((d) => d !== 'en_zh' && d !== 'zh_en'))
      throw new DomainError('VALIDATION_ERROR', '四選一方向不正確', 'mcq_directions');
    if (!Number.isInteger(c.count) || c.count < 1 || c.count > MAX_SESSION_WORDS)
      throw new DomainError('VALIDATION_ERROR', `單字數需為 1～${MAX_SESSION_WORDS}`, 'count');
    if (!['single', 'mixed', 'all_modes', 'smart'].includes(c.plan))
      throw new DomainError('VALIDATION_ERROR', '模式安排不正確', 'plan');
    if (c.plan === 'single' && variants(c).length !== 1)
      throw new DomainError('VALIDATION_ERROR', '單一模式只能選一種', 'modes');
  }

  async createSession(config: SessionConfig, seed: number = newSeed()): Promise<Session> {
    const c: SessionConfig = { ...config, modes: [...new Set(config.modes)] };
    if (c.modes.includes('mcq'))
      c.mcq_directions = [...new Set(c.mcq_directions?.length ? c.mcq_directions : BOTH_DIRECTIONS)];
    else delete c.mcq_directions;
    if (variants(c).length === 1) c.plan = 'single';
    else if (c.plan === 'single') c.plan = 'mixed'; // 四選一兩個方向都選時，至少是兩種題型
    this.validateConfig(c);
    const rng = createRng(seed);

    let words = await this.collect(c.wordbook_ids);
    if (!words.length)
      throw new DomainError('INSUFFICIENT_ITEMS', '選擇的字庫沒有可以練習的單字', 'wordbook_ids');
    if (c.order === 'random') words = shuffled(words, rng);
    else if (c.order === 'easy_first') words = await this.easyFirst(words);
    words = words.slice(0, c.count);

    // 題目安排（D-10）：四選一的兩個方向視為兩種可選的題型
    const modeOrder = shuffled(variants(c), rng);
    const plan: PlanEntry[] = [];
    if (c.plan === 'single') words.forEach((w) => plan.push({ w, ...modeOrder[0]! }));
    else if (c.plan === 'mixed')
      words.forEach((w, i) => plan.push({ w, ...modeOrder[i % modeOrder.length]! }));
    else for (const v of modeOrder) for (const w of words) plan.push({ w, ...v }); // 同一個字的不同題型分散在各回合
    return this.build(c, plan, seed, rng);
  }

  /**
   * M3 今日任務（智慧混合）：先算今日佇列（到期複習＋新字），每個字依學習階段挑一種題型。
   * 同一個字一天只出一種題型，其他題型分散到之後的複習日（6.9）。
   */
  async createTodaySession(settings: Settings, seed: number = newSeed()): Promise<Session> {
    const plan = await this.progress.todayPlan(settings);
    if (!plan.reviews.length && !plan.news.length)
      throw new DomainError('INSUFFICIENT_ITEMS', todayEmptyText(plan), 'today');
    const all = await this.collect(plan.book_ids);
    const picked = new Map(all.map((p) => [p.lexeme_id, p]));
    const pick = (ids: string[]) => ids.map((id) => picked.get(id)).filter((p): p is Picked => !!p);
    const ordered = arrange(
      pick(plan.reviews),
      pick(plan.news),
      settings.arrangement,
      settings.mix_review,
      settings.mix_new,
    );
    if (!ordered.length) throw new DomainError('INSUFFICIENT_ITEMS', todayEmptyText(plan), 'today');

    const entries = await this.smartEntries(ordered);
    return this.build(
      smartConfig(plan.book_ids, entries, settings, 'today'),
      entries,
      seed,
      createRng(seed),
      all,
    );
  }

  /**
   * M4 複習中心：只練錯題或收藏的字（6.8「可只練錯題或收藏」），題型一樣依學習階段挑（智慧混合）。
   * 依傳入順序取前 FOCUS_SESSION_MAX 個字。
   */
  async createFocusSession(
    lexemeIds: string[],
    source: 'errors' | 'favorites',
    settings: Settings,
    seed: number = newSeed(),
  ): Promise<Session> {
    const ids = [...new Set(lexemeIds)].slice(0, FOCUS_SESSION_MAX);
    const books = new Set<string>();
    for (const id of ids)
      for (const e of await this.db.entries.where('lexeme_id').equals(id).toArray()) books.add(e.wordbook_id);
    const all = await this.collect([...books]);
    const picked = new Map(all.map((p) => [p.lexeme_id, p]));
    const words = ids.map((id) => picked.get(id)).filter((p): p is Picked => !!p);
    if (!words.length) throw new DomainError('INSUFFICIENT_ITEMS', '沒有可以練習的字', 'lexeme_ids');
    const entries = await this.smartEntries(words);
    return this.build(
      smartConfig([...books], entries, settings, source),
      entries,
      seed,
      createRng(seed),
      all,
    );
  }

  /** 6.9 智慧混合：每個字依（手動優先的）學習階段挑一種題型 */
  private async smartEntries(words: Picked[]): Promise<PlanEntry[]> {
    const today = this.today();
    const now = this.clock.now();
    const entries: PlanEntry[] = [];
    for (const w of words) {
      const op = await this.db.overall_progress.get(w.lexeme_id);
      const mps = await this.db.mode_progress.where('lexeme_id').equals(w.lexeme_id).toArray();
      const states: SmartModeState[] = mps
        .filter((m) => ENABLED_MODES.includes(m.mode) && m.attempts > 0)
        .map((m) => ({
          mode: m.mode,
          score: m.score,
          attempts: m.attempts,
          due: !!m.due_at && Date.parse(m.due_at) <= now,
          practiced_today:
            !!m.last_attempt_at && localDay(Date.parse(m.last_attempt_at), this.timeZone) === today,
        }));
      const stage = states.length
        ? (op?.manual_stage ?? op?.auto_stage ?? 'NEW')
        : (op?.manual_stage ?? 'NEW');
      const kind = pickSmartKind(stage, states);
      entries.push({ w, mode: kind.mode, dir: kind.dir });
    }
    return entries;
  }

  /** 建立題目快照並存檔（一般練習與今日任務共用） */
  private async build(
    c: SessionConfig,
    plan: PlanEntry[],
    seed: number,
    rng: Rng,
    collected?: Picked[],
  ): Promise<Session> {
    // 干擾選項來源：所選字庫的全部單字（已讀過就沿用）；不足時擴大到整個資料庫
    let pool = (collected ?? (await this.collect(c.wordbook_ids))).map(toCandidate);
    const needChoices = plan.some((p) => CHOICE_MODES.includes(p.mode));
    if (needChoices && pool.length < 8) {
      const all = await this.db.lexemes.toArray();
      const extra: Candidate[] = [];
      for (const lx of all) {
        if (pool.some((p) => p.lexeme_id === lx.id)) continue;
        const s = (await this.catalog.activeSenses(lx.id))[0];
        if (s)
          extra.push({
            lexeme_id: lx.id,
            word: lx.display_word,
            key: lx.normalized_key,
            meaning: s.meaning_zh,
            pos: s.part_of_speech,
          });
      }
      pool = [...pool, ...extra];
    }

    const slots = balancedSlots(plan.filter((p) => CHOICE_MODES.includes(p.mode)).length, rng);
    let slotIdx = 0;
    const id = newId();
    const now = this.now();
    const items: SessionItem[] = plan.map(({ w, mode, dir }, position) => {
      const item: SessionItem = {
        id: newId(),
        session_id: id,
        position,
        lexeme_id: w.lexeme_id,
        sense_id: w.sense.id,
        mode,
        direction: null,
        word: w.word,
        meaning_zh: w.sense.meaning_zh,
        part_of_speech: w.sense.part_of_speech,
        phonetic: w.phonetic,
        example_en: w.example_en,
        example_zh: w.example_zh,
        choices: null,
        requeue_of: null,
        phase: 'main',
      };
      if (CHOICE_MODES.includes(mode)) {
        const target = toCandidate(w);
        const direction = mode === 'mcq' ? dir : null;
        const field = direction === 'en_zh' ? 'meaning' : 'word';
        const ds =
          mode === 'listening'
            ? listeningDistractors(target, pool, rng)
            : mcqDistractors(target, pool, field, rng);
        if (ds.length < 3)
          throw new DomainError(
            'INSUFFICIENT_ITEMS',
            '四選一和聽力至少需要 4 個不同意思的單字，請多選一些字庫或換其他模式',
            'modes',
          );
        const opts = shuffled(ds, rng).map((d) => ({ id: d.lexeme_id, text: d[field] }));
        opts.splice(slots[slotIdx++]!, 0, { id: target.lexeme_id, text: target[field] });
        item.direction = direction;
        item.choices = opts;
      }
      return item;
    });

    const session: Session = {
      id,
      status: 'ACTIVE',
      config: c,
      seed,
      cursor: 0,
      total: items.length,
      local_day: this.today(),
      started_at: now,
      updated_at: now,
      ended_at: null,
    };
    await this.db.transaction('rw', this.db.sessions, this.db.session_items, async () => {
      await this.db.sessions.add(session);
      await this.db.session_items.bulkAdd(items);
    });
    return session;
  }

  // ---------- 讀取 ----------

  async getSession(id: string): Promise<Session> {
    const s = await this.db.sessions.get(id);
    if (!s) throw new DomainError('VALIDATION_ERROR', '找不到這一輪學習', 'session_id');
    return s;
  }

  async items(sessionId: string): Promise<SessionItem[]> {
    return this.db.session_items.where('session_id').equals(sessionId).sortBy('position');
  }

  async currentItem(sessionId: string): Promise<{ item: SessionItem; attempts: Attempt[] } | null> {
    const s = await this.getSession(sessionId);
    const item = await this.db.session_items
      .where('[session_id+position]')
      .equals([sessionId, s.cursor])
      .first();
    if (!item) return null;
    const attempts = (await this.db.attempts.where('session_item_id').equals(item.id).toArray()).sort(
      (a, b) => a.attempt_no - b.attempt_no,
    );
    return { item, attempts };
  }

  /** 首頁／學習頁的「繼續」：最近一輪未完成的 */
  async findResumable(): Promise<Session | null> {
    const list = await this.db.sessions.where('status').anyOf('ACTIVE', 'PAUSED').toArray();
    list.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return list[0] ?? null;
  }

  async progressOf(lexemeId: string, mode: Mode): Promise<ModeProgress | undefined> {
    return this.db.mode_progress.get(`${lexemeId}|${mode}`);
  }

  // ---------- 作答 ----------

  private itemDone(item: SessionItem, attempts: Attempt[]): boolean {
    const last = attempts.at(-1);
    if (!last) return false;
    if (last.is_correct !== false) return true; // 正確、主觀自評、技術跳過
    if (last.error_type === 'skipped') return true;
    return !(RETRY_MODES.includes(item.mode) && last.attempt_no < MAX_ATTEMPTS_PER_ITEM);
  }

  async submitAttempt(sessionId: string, itemId: string, input: SubmitInput): Promise<SubmitResult> {
    if (!input.idempotency_key)
      throw new DomainError('VALIDATION_ERROR', '缺少 idempotency_key', 'idempotency_key');
    const dup = await this.db.attempts.where('idempotency_key').equals(input.idempotency_key).first();
    if (dup) return this.resultOf(dup, true);

    return this.db.transaction(
      'rw',
      [
        this.db.sessions,
        this.db.session_items,
        this.db.attempts,
        this.db.mode_progress,
        this.db.overall_progress,
        this.db.meta,
      ],
      async () => {
        const again = await this.db.attempts.where('idempotency_key').equals(input.idempotency_key).first();
        if (again) return this.resultOf(again, true);
        const s = await this.getSession(sessionId);
        if (s.status !== 'ACTIVE')
          throw new DomainError('SESSION_STATE_CONFLICT', '這一輪目前不是進行中，不能作答', 'status');
        const item = await this.db.session_items.get(itemId);
        if (!item || item.session_id !== sessionId)
          throw new DomainError('VALIDATION_ERROR', '題目不屬於這一輪', 'session_item_id');
        if (item.position !== s.cursor)
          throw new DomainError('SESSION_STATE_CONFLICT', '只能回答目前這一題', 'position');
        const prev = (await this.db.attempts.where('session_item_id').equals(item.id).toArray()).sort(
          (a, b) => a.attempt_no - b.attempt_no,
        );
        if (this.itemDone(item, prev))
          throw new DomainError('SESSION_STATE_CONFLICT', '這一題已經作答完成', 'session_item_id');

        const attempt_no = prev.length + 1;
        const hints = input.hint_events ?? [];
        const audio_play_count = input.audio_play_count ?? 0;
        const slow_audio = !!input.slow_audio;
        let outcome: Outcome;
        let is_correct: boolean | null = null;
        let error_type: ErrorType | null = null;
        let answer_raw = input.answer ?? '';
        let answer_normalized: string | null = null;

        if (input.technical_skip) {
          if (item.mode !== 'listening')
            throw new DomainError('VALIDATION_ERROR', '只有聽力題可以技術跳過', 'technical_skip');
          outcome = { kind: 'technical_skip' };
          error_type = 'technical_skip';
          answer_raw = '';
        } else if (input.skipped) {
          outcome = { kind: 'skipped' };
          error_type = 'skipped';
          is_correct = isSubjective(item.mode) ? null : false;
          answer_raw = '';
        } else if (isSubjective(item.mode)) {
          if (!input.self_rating)
            throw new DomainError('VALIDATION_ERROR', '請選擇記得、模糊或不會', 'self_rating');
          outcome = { kind: 'subjective', rating: input.self_rating };
          answer_raw = input.self_rating;
          if (input.self_rating === 'unknown') error_type = 'unknown';
        } else if (item.mode === 'spelling' || item.mode === 'tiles') {
          // 字母排列：answer 是排好的字串，判題與拼字相同（錯誤類型也記為拼字錯誤）
          if (!input.answer?.trim())
            throw new DomainError(
              'VALIDATION_ERROR',
              item.mode === 'tiles' ? '請排好字母' : '請輸入英文',
              'answer',
            );
          answer_normalized = normalizeAnswer(input.answer);
          is_correct = isSpellingCorrect(input.answer, item.word);
          outcome = {
            kind: 'objective',
            correct: is_correct,
            severe: !is_correct && similarity(input.answer, item.word) < SPELLING_SEVERE_SIMILARITY,
          };
          if (!is_correct) error_type = 'spelling';
        } else {
          if (!input.answer || !item.choices?.some((c) => c.id === input.answer))
            throw new DomainError('VALIDATION_ERROR', '請選一個選項', 'answer');
          answer_normalized = input.answer;
          is_correct = input.answer === item.lexeme_id;
          outcome = { kind: 'objective', correct: is_correct };
          if (!is_correct) error_type = 'wrong_choice';
        }

        const ev = { hints, attempt_no, slow_audio, audio_play_count };
        const quality = qualityOf(outcome, ev);
        const ef = evidenceFactor(ev);
        const firstTryIncorrect = attempt_no === 1 && (is_correct === false || outcome.kind === 'skipped');

        // 模式熟悉度（technical_skip 不更新）
        const pid = `${item.lexeme_id}|${item.mode}`;
        const old = await this.db.mode_progress.get(pid);
        const nowMs = this.clock.now();
        const isMain = (item.phase ?? 'main') === 'main' && item.requeue_of === null;
        // 到期複習：主佇列的首次作答，且作答前這個模式已到期（7.5 精熟／降級條件用）
        const due_review =
          quality !== null && isMain && attempt_no === 1 && !!old?.due_at && Date.parse(old.due_at) <= nowMs;
        let score_before: number | null = null;
        let score_after: number | null = null;
        if (quality !== null) {
          // 7.6 間隔排程：只用主佇列的首次作答（重試、錯題重現只更新熟悉度，不把到期日往後推）
          const sched =
            isMain && attempt_no === 1
              ? nextSchedule(
                  { interval_days: old?.interval_days ?? null, ease: old?.ease ?? SCHEDULE.ease_default },
                  quality,
                  nowMs,
                )
              : null;
          score_before = old?.score ?? 0;
          score_after = updateModeScore(score_before, quality, ef, firstTryIncorrect);
          const cleanSuccess = attempt_no === 1 && hints.length === 0 && quality === 5;
          const mp: ModeProgress = {
            id: pid,
            lexeme_id: item.lexeme_id,
            mode: item.mode,
            score: score_after,
            attempts: (old?.attempts ?? 0) + 1,
            correct_streak: cleanSuccess
              ? (old?.correct_streak ?? 0) + 1
              : quality <= 2
                ? 0
                : (old?.correct_streak ?? 0),
            last_attempt_at: this.now(),
            due_at: sched ? toUtcIso(sched.due_at_ms) : (old?.due_at ?? null),
            interval_days: sched ? sched.interval_days : (old?.interval_days ?? null),
            ease: sched ? sched.ease : (old?.ease ?? SCHEDULE.ease_default),
          };
          await this.db.mode_progress.put(mp);
          const since = (await getMeta<number>(this.db, 'attempts_since_backup')) ?? 0;
          await setMeta(this.db, 'attempts_since_backup', since + 1);
        }

        const attempt: Attempt = {
          id: newId(),
          idempotency_key: input.idempotency_key,
          session_id: sessionId,
          session_item_id: item.id,
          lexeme_id: item.lexeme_id,
          mode: item.mode,
          attempt_no,
          answer_raw,
          answer_normalized,
          is_correct,
          self_rating:
            input.self_rating && isSubjective(item.mode) && !input.skipped ? input.self_rating : null,
          quality,
          evidence_factor: ef,
          hint_events: hints,
          audio_play_count,
          slow_audio,
          latency_ms: Math.max(0, Math.round(input.latency_ms)),
          reveal_ms: input.reveal_ms === undefined ? null : Math.max(0, Math.round(input.reveal_ms)),
          error_type,
          score_before,
          score_after,
          algorithm_version: ALGORITHM_VERSION,
          answered_at: this.now(),
          local_day: this.today(),
          ...(due_review ? { due_review: true } : {}),
        };
        await this.db.attempts.add(attempt);
        if (quality !== null) await this.progress.recomputeLexeme(item.lexeme_id);
        await this.db.sessions.update(sessionId, { updated_at: this.now() });
        return this.resultOf(attempt, false, item);
      },
    );
  }

  /** 重新開啟時還原回饋畫面：該題最後一次作答的結果 */
  async lastResult(itemId: string): Promise<SubmitResult | null> {
    const list = (await this.db.attempts.where('session_item_id').equals(itemId).toArray()).sort(
      (x, y) => x.attempt_no - y.attempt_no,
    );
    const last = list.at(-1);
    return last ? this.resultOf(last, false) : null;
  }

  /** 這一題是否已作答完成（不能再答） */
  async isItemDone(item: SessionItem): Promise<boolean> {
    const list = (await this.db.attempts.where('session_item_id').equals(item.id).toArray()).sort(
      (x, y) => x.attempt_no - y.attempt_no,
    );
    return this.itemDone(item, list);
  }

  private async resultOf(a: Attempt, duplicate: boolean, item?: SessionItem): Promise<SubmitResult> {
    const it = item ?? (await this.db.session_items.get(a.session_item_id))!;
    const can_retry =
      a.is_correct === false &&
      a.error_type !== 'skipped' &&
      RETRY_MODES.includes(it.mode) &&
      a.attempt_no < MAX_ATTEMPTS_PER_ITEM;
    return {
      attempt: a,
      correct: a.is_correct,
      diff: it.mode === 'spelling' && a.answer_raw ? spellingDiff(a.answer_raw, it.word) : null,
      can_retry,
      progress:
        a.score_before === null || a.score_after === null
          ? null
          : { mode: a.mode, before: a.score_before, after: a.score_after },
      duplicate,
    };
  }

  // ---------- 前進／暫停／結束 ----------

  async advance(sessionId: string): Promise<Session> {
    return this.db.transaction('rw', this.db.sessions, this.db.session_items, this.db.attempts, async () => {
      const s = await this.getSession(sessionId);
      if (s.status !== 'ACTIVE')
        throw new DomainError('SESSION_STATE_CONFLICT', '這一輪目前不是進行中', 'status');
      const item = await this.db.session_items
        .where('[session_id+position]')
        .equals([sessionId, s.cursor])
        .first();
      const attempts = item
        ? (await this.db.attempts.where('session_item_id').equals(item.id).toArray()).sort(
            (a, b) => a.attempt_no - b.attempt_no,
          )
        : [];
      if (item && attempts.length === 0)
        throw new DomainError('SESSION_STATE_CONFLICT', '這一題還沒作答', 'position');

      let total = s.total;
      // 7.8 輪中錯題重現
      if (item && (item.phase ?? 'main') === 'main') {
        const kind = requeueKind(attempts);
        if (kind) {
          const all = await this.items(sessionId);
          const already = all.filter((x) => x.phase === 'requeue' && x.lexeme_id === item.lexeme_id).length;
          if (already < REQUEUE.max_in_round) {
            const rng = createRng((s.seed ^ Math.imul(s.cursor + 1, 2654435761)) >>> 0);
            const gap = requeueGap(kind, rng);
            const p = requeuePosition(
              all.map((x) => x.lexeme_id),
              s.cursor,
              gap,
              item.lexeme_id,
            );
            if (p !== null) {
              await this.db.session_items
                .where('session_id')
                .equals(sessionId)
                .filter((x) => x.position >= p)
                .modify((x) => {
                  x.position += 1;
                });
              await this.db.session_items.add(copyItem(item, p, 'requeue', rng));
              total++;
            }
          }
        }
      }

      const cursor = s.cursor + 1;
      const patch: Partial<Session> = { cursor, total, updated_at: this.now() };
      // 7.8 主佇列（含輪中重現）結束 → 建立輪末錯題（只建立一次）
      if (cursor >= total && !s.review_built) {
        const review = await this.reviewItems(sessionId, total, s.seed);
        if (review.length) await this.db.session_items.bulkAdd(review);
        total += review.length;
        patch.total = total;
        patch.review_built = true;
      }
      if (cursor >= total) Object.assign(patch, { status: 'COMPLETED' as const, ended_at: this.now() });
      await this.db.sessions.update(sessionId, patch);
      return { ...s, ...patch };
    });
  }

  /** 首次答錯（或跳過、自評不會）的字，每個字一題；題序打散且盡量不與前一題同字 */
  private async reviewItems(sessionId: string, start: number, seed: number): Promise<SessionItem[]> {
    const all = await this.items(sessionId);
    const src: SessionItem[] = [];
    const seen = new Set<string>();
    for (const it of all) {
      if ((it.phase ?? 'main') !== 'main' || seen.has(it.lexeme_id)) continue;
      const list = (await this.db.attempts.where('session_item_id').equals(it.id).toArray()).sort(
        (a, b) => a.attempt_no - b.attempt_no,
      );
      if (!firstTryMissed(list)) continue;
      seen.add(it.lexeme_id);
      src.push(it);
    }
    if (!src.length) return [];
    const rng = createRng((seed ^ 0x5bd1e995) >>> 0);
    const order = shuffled(src, rng);
    const lastLexeme = all.at(-1)?.lexeme_id;
    if (order.length > 1 && order[0]!.lexeme_id === lastLexeme) order.push(order.shift()!);
    return order.map((it, i) => copyItem(it, start + i, 'review', rng));
  }

  /** 按下這一題的「下一題」後是否就結束（用來顯示「看結果」） */
  async isLastStep(sessionId: string): Promise<boolean> {
    const s = await this.getSession(sessionId);
    if (s.cursor + 1 < s.total) return false;
    if (s.review_built) return true;
    const all = await this.items(sessionId);
    for (const it of all) {
      if ((it.phase ?? 'main') !== 'main') continue;
      const list = (await this.db.attempts.where('session_item_id').equals(it.id).toArray()).sort(
        (a, b) => a.attempt_no - b.attempt_no,
      );
      if (firstTryMissed(list)) return false;
    }
    return true;
  }

  /** 今日任務預覽（首頁用） */
  todayPlan(settings: Settings): Promise<TodayPlan> {
    return this.progress.todayPlan(settings);
  }

  private async setStatus(
    sessionId: string,
    from: Session['status'][],
    to: Session['status'],
  ): Promise<Session> {
    const s = await this.getSession(sessionId);
    if (!from.includes(s.status))
      throw new DomainError('SESSION_STATE_CONFLICT', `目前狀態（${s.status}）不能執行這個動作`, 'status');
    const patch: Partial<Session> = {
      status: to,
      updated_at: this.now(),
      ...(to === 'ABANDONED' ? { ended_at: this.now() } : {}),
    };
    await this.db.sessions.update(sessionId, patch);
    return { ...s, ...patch };
  }

  pause(id: string) {
    return this.setStatus(id, ['ACTIVE'], 'PAUSED');
  }
  resume(id: string) {
    return this.setStatus(id, ['PAUSED', 'ACTIVE'], 'ACTIVE');
  }
  /** 結束本輪：已完成的作答紀錄全部保留（4.4） */
  abandon(id: string) {
    return this.setStatus(id, ['ACTIVE', 'PAUSED'], 'ABANDONED');
  }

  // ---------- 摘要（12 章口徑）----------

  async summary(sessionId: string): Promise<SessionSummary> {
    const session = await this.getSession(sessionId);
    const all = await this.items(sessionId);
    const items = all.filter((it) => (it.phase ?? 'main') === 'main');
    const attempts = await this.db.attempts.where('session_id').equals(sessionId).toArray();
    const byItem = new Map<string, Attempt[]>();
    for (const a of attempts) byItem.set(a.session_item_id, [...(byItem.get(a.session_item_id) ?? []), a]);
    for (const list of byItem.values()) list.sort((a, b) => a.attempt_no - b.attempt_no);
    // 每一題主佇列題目最後一次出現（含重現）的作答，用來算「最後完成」（7.8：重現答對不消除首次錯誤）
    const latest = new Map<string, Attempt[]>();
    for (const it of all) {
      const list = byItem.get(it.id);
      if (list?.length) latest.set(it.requeue_of ?? it.id, list);
    }

    const sum: SessionSummary = {
      session,
      items: items.length,
      answered_items: items.filter((it) => byItem.has(it.id)).length,
      first_try: { correct: 0, total: 0 },
      final_done: 0,
      self_ratings: { remembered: 0, fuzzy: 0, unknown: 0 },
      hint_items: 0,
      hintable_items: 0,
      technical_skips: 0,
      mode_changes: [],
      wrong: [],
      extra_answered: all.filter((it) => (it.phase ?? 'main') !== 'main' && byItem.has(it.id)).length,
    };
    const changes = new Map<string, { mode: Mode; before: number; after: number }>();
    for (const it of items) {
      const list = byItem.get(it.id);
      if (it.mode === 'spelling' || it.mode === 'zh_to_en' || it.mode === 'tiles') sum.hintable_items++;
      if (!list?.length) continue;
      const first = list[0]!;
      const last = latest.get(it.id)!.at(-1)!;
      if (first.error_type === 'technical_skip') sum.technical_skips++;
      else if (!isSubjective(it.mode)) {
        sum.first_try.total++;
        if (first.is_correct) sum.first_try.correct++;
      }
      if (last.is_correct === true || last.self_rating === 'remembered' || last.self_rating === 'fuzzy')
        sum.final_done++;
      for (const a of list) if (a.self_rating) sum.self_ratings[a.self_rating]++;
      if (list.some((a) => a.hint_events.length)) sum.hint_items++;
      if (first.is_correct === false || first.self_rating === 'unknown')
        sum.wrong.push({ word: it.word, meaning_zh: it.meaning_zh, mode: it.mode });
    }
    const pos = new Map(all.map((it) => [it.id, it.position]));
    const inOrder = [...attempts].sort(
      (x, y) =>
        (pos.get(x.session_item_id) ?? 0) - (pos.get(y.session_item_id) ?? 0) || x.attempt_no - y.attempt_no,
    );
    for (const a of inOrder) {
      if (a.score_before === null || a.score_after === null) continue;
      const k = `${a.lexeme_id}|${a.mode}`;
      const c = changes.get(k);
      if (c) c.after = a.score_after;
      else changes.set(k, { mode: a.mode, before: a.score_before, after: a.score_after });
    }
    const perMode = new Map<Mode, { before: number; after: number; words: number }>();
    for (const c of changes.values()) {
      const m = perMode.get(c.mode) ?? { before: 0, after: 0, words: 0 };
      m.before += c.before;
      m.after += c.after;
      m.words++;
      perMode.set(c.mode, m);
    }
    sum.mode_changes = [...perMode.entries()].map(([mode, m]) => ({
      mode,
      before: Math.round(m.before / m.words),
      after: Math.round(m.after / m.words),
      words: m.words,
    }));
    return sum;
  }
}

function toCandidate(w: Picked): Candidate {
  return {
    lexeme_id: w.lexeme_id,
    word: w.word,
    key: w.key,
    meaning: w.sense.meaning_zh,
    pos: w.sense.part_of_speech,
  };
}

const BOTH_DIRECTIONS: McqDirection[] = ['en_zh', 'zh_en'];

/** 與 CatalogService.activeSenses 相同規則：排除封存與被覆寫的字義，主要字義在前 */
function activeOf(all: Sense[]): Sense[] {
  const overridden = new Set(
    all.filter((x) => x.overrides_sense_id && !x.archived_at).map((x) => x.overrides_sense_id),
  );
  return all
    .filter((x) => !x.archived_at && !overridden.has(x.id))
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.ord - b.ord);
}

/** 首次作答沒過：答錯、跳過或自評不會（技術跳過不算） */
function firstTryMissed(list: Attempt[]): boolean {
  const first = list[0];
  if (!first || first.error_type === 'technical_skip') return false;
  return first.is_correct === false || first.self_rating === 'unknown';
}

/** 7.8：首次答錯 → 隔 3–7 題；重試後答對或自評模糊 → 隔 5–9 題；其他不重現 */
function requeueKind(list: Attempt[]): RequeueKind | null {
  const first = list[0];
  if (!first || first.error_type === 'technical_skip') return null;
  if (firstTryMissed(list)) return list.at(-1)?.is_correct === true ? 'retry' : 'wrong';
  if (first.self_rating === 'fuzzy') return 'retry';
  return null;
}

/** 重現題：同一個字、同一種題型、同一組選項（順序重新打散），保存實際位置 */
function copyItem(src: SessionItem, position: number, phase: ItemPhase, rng: Rng): SessionItem {
  return {
    ...src,
    id: newId(),
    position,
    requeue_of: src.requeue_of ?? src.id,
    phase,
    choices: src.choices ? shuffled(src.choices, rng) : null,
  };
}

function smartConfig(
  bookIds: string[],
  entries: PlanEntry[],
  settings: Settings,
  source: SessionSource,
): SessionConfig {
  const c: SessionConfig = {
    wordbook_ids: bookIds,
    modes: [...new Set(entries.map((e) => e.mode))],
    plan: 'smart',
    count: entries.length,
    order: settings.order,
    source,
  };
  if (c.modes.includes('mcq'))
    c.mcq_directions = [...new Set(entries.filter((e) => e.mode === 'mcq').map((e) => e.dir!))];
  return c;
}

function todayEmptyText(plan: TodayPlan): string {
  if (!plan.book_ids.length) return '還沒選要學的字庫，請到「設定」勾選字庫。';
  return plan.notes.length ? `今天沒有要做的任務。${plan.notes.join('')}` : '今天沒有要做的任務。';
}

/** 設定中的題型：一般模式各一種；四選一依所選方向拆成英選中、中選英 */
export function variants(c: SessionConfig): { mode: Mode; dir: McqDirection | null }[] {
  const out: { mode: Mode; dir: McqDirection | null }[] = [];
  for (const m of c.modes) {
    if (m !== 'mcq') out.push({ mode: m, dir: null });
    else
      for (const d of c.mcq_directions?.length ? c.mcq_directions : BOTH_DIRECTIONS)
        out.push({ mode: 'mcq', dir: d });
  }
  return out;
}

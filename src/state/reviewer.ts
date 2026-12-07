// Background game-review jobs. Reviews keep running while you navigate and
// results are cached in IndexedDB.
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { getEval, putEval } from '../lib/review/evalCache';
import type { Color } from 'chess.js';
import { EnginePool, defaultPoolSize } from '../lib/engine/manager';
import { isMobile } from '../lib/platform';
import { loadOpeningBook } from '../lib/chess/openings';
import { analysePositions, buildReview, keyMoves, suspiciousPositions } from '../lib/review/review';
import type { GameReview, PositionEval } from '../lib/review/types';
import { moveLesson } from '../lib/review/lessons';
import { getGame, getReview, saveReview, savePuzzles, type Puzzle } from '../lib/storage/db';

export interface ReviewJob {
  gameId: string;
  status: 'running' | 'done' | 'error';
  done: number;
  total: number;
  error?: string;
  /** Partial evaluations as they arrive, for a live graph. */
  partial: (PositionEval | undefined)[];
  depth: number;
}

interface ReviewerStore {
  jobs: Record<string, ReviewJob>;
  start: (gameId: string, opts?: { mode?: 'quick' | 'deep'; force?: boolean }) => Promise<GameReview | null>;
  cancel: (gameId: string) => void;
}

/**
 * Every game gets a quick review: a fast pass over every move, then a deeper
 * look at its key moments (brilliant, great, mistakes, misses, blunders and
 * the position after each), so those are as reliable as a slow review. A deep
 * analysis of a whole game happens only when you ask for one.
 */
const QUICK = { depth: 12, multipv: 2, maxTimeMs: 1500 };
/**
 * The deeper look at the key moments: two lines (all the verdicts use), three at the positions
 * before your key moves (where the coach shows you other ideas). Tuned on games with a deep review
 * as the answer key: as many verdicts right as the old check (depth 16, three lines everywhere,
 * 40 positions) in about half the time.
 */
const CHECK = { depth: 15, multipv: 2, maxTimeMs: 3000 };
const CHECK_MINE = 3;
const DEEP = { depth: 20, multipv: 3, maxTimeMs: 12000 };
/** At most this many positions get the deeper look. */
const MAX_CHECK = 30;
/** How much of the progress bar the first pass fills (the deeper look fills the rest). */
const FIRST_SHARE = 0.8;

/** How long the last few quick reviews took on this device, for Settings. */
export const useReviewTimes = create<{ recent: { ms: number; plies: number }[]; add: (ms: number, plies: number) => void }>()(
  persist(
    (set, get) => ({
      recent: [],
      add: (ms, plies) => set({ recent: [...get().recent, { ms, plies }].slice(-12) }),
    }),
    { name: 'ninjacoach.reviewTimes' },
  ),
);

/** Seconds a quick review of a 40-move game takes lately (the middle of the last few), or null. */
export function typicalReviewSeconds(recent: { ms: number; plies: number }[]): number | null {
  const per = recent.filter((r) => r.plies >= 10).map((r) => r.ms / r.plies);
  if (per.length < 2) return null;
  per.sort((a, b) => a - b);
  return Math.round((per[Math.floor(per.length / 2)] * 80) / 1000);
}

const controllers = new Map<string, AbortController>();
let pool: EnginePool | null = null;
let poolUsers = 0;
let poolTimer: ReturnType<typeof setTimeout> | undefined;

function acquirePool() {
  clearTimeout(poolTimer);
  pool ??= new EnginePool(defaultPoolSize(), isMobile ? 16 : 32);
  poolUsers++;
  return pool;
}

function releasePool() {
  poolUsers--;
  if (poolUsers <= 0) {
    poolUsers = 0;
    // Keep the engines warm for a minute in case another review follows.
    poolTimer = setTimeout(() => {
      pool?.terminate();
      pool = null;
    }, 60000);
  }
}

/** Turns the user's mistakes into practice positions. */
export function puzzlesFrom(review: GameReview, gameId: string, color: Color | undefined): Puzzle[] {
  const out: Puzzle[] = [];
  for (const m of review.moves) {
    if (color && m.color !== color) continue;
    if (!['blunder', 'mistake', 'miss'].includes(m.classification)) continue;
    const pos = review.positions[m.ply];
    const best = pos.lines[0];
    if (!best || !best.pv.length) continue;
    // Only positions with a clear answer make good puzzles.
    const second = pos.lines[1];
    const sign = m.color === 'w' ? 1 : -1;
    const toCp = (s: typeof best.score) => (s.type === 'mate' ? (s.value > 0 ? 10000 : -10000) : s.value) * sign;
    if (second && toCp(best.score) - toCp(second.score) < 80) continue;
    out.push({
      id: `${gameId}:${m.ply}`,
      gameId,
      ply: m.ply,
      fen: m.fenBefore,
      color: m.color,
      solution: best.pv.slice(0, 7),
      solutionSan: best.san.slice(0, 7),
      playedSan: m.san,
      prev: m.ply > 0 ? review.moves[m.ply - 1]?.uci : undefined,
      classification: m.classification,
      comment: m.comment,
      lesson: (() => {
        const l = moveLesson(review, m.ply);
        return l ? { icon: l.info.icon, title: l.info.title, rule: l.info.rule } : undefined;
      })(),
      createdAt: Date.now(),
      box: 0,
      due: Date.now(),
      attempts: 0,
      solved: 0,
    });
  }
  return out;
}

export const useReviewer = create<ReviewerStore>()((set, get) => ({
  jobs: {},
  start: async (gameId, opts = {}) => {
    const existing = get().jobs[gameId];
    if (existing?.status === 'running') return null;
    if (!opts.force) {
      const cached = await getReview(gameId);
      if (cached) return cached;
    }
    const game = await getGame(gameId);
    if (!game) throw new Error('Game not found');
    const mode = opts.mode ?? 'quick';
    const plan = mode === 'deep' ? DEEP : QUICK;
    const depth = plan.depth;
    const total = game.moves.length + 1;
    const ctrl = new AbortController();
    controllers.set(gameId, ctrl);
    const update = (patch: Partial<ReviewJob>) => set((s) => ({ jobs: { ...s.jobs, [gameId]: { ...s.jobs[gameId], ...patch } } }));
    set((s) => ({
      jobs: { ...s.jobs, [gameId]: { gameId, status: 'running', done: 0, total, partial: new Array(total), depth } },
    }));
    const p = acquirePool();
    const started = Date.now();
    // The progress bar: the first pass fills most of it, the deeper look the rest.
    const share = mode === 'quick' ? FIRST_SHARE : 1;
    try {
      const book = await loadOpeningBook();
      const input = { startFen: game.startFen, moves: game.moves };
      let positions = await analysePositions(input, {
        engines: p.engines,
        engineAt: (k: number) => p.at(k),
        ...plan,
        // The quick review puts contradicting positions into its deeper look instead of a pass of their own.
        consistency: mode === 'deep',
        cache: { get: getEval, put: putEval },
        signal: ctrl.signal,
        onProgress: (done, tot) => update({ done: Math.round(done * share), total: tot }),
        onPosition: (i, pos) => {
          const cur = get().jobs[gameId];
          if (!cur) return;
          const partial = [...cur.partial];
          partial[i] = pos;
          update({ partial });
        },
      });
      const outcome = { result: game.result, termination: game.termination };
      if (mode === 'quick') {
        // The deeper look at the moments that matter.
        const draft = buildReview(input, positions, { depth, book, userColor: game.userColor, outcome });
        const plies = keyMoves(draft, positions, MAX_CHECK);
        const mine = new Set(plies.filter((ply) => draft.moves[ply]?.color === game.userColor));
        const key = [...new Set([...plies.flatMap((ply) => [ply, ply + 1]), ...suspiciousPositions(game.moves, positions)])].sort((a, b) => a - b);
        if (key.length) {
          let checked = 0;
          positions = await analysePositions(input, {
            engines: p.engines,
            engineAt: (k: number) => p.at(k),
            ...CHECK,
            multipvAt: (i) => (mine.has(i) ? CHECK_MINE : CHECK.multipv),
            only: key,
            prior: positions,
            cache: { get: getEval, put: putEval },
            signal: ctrl.signal,
            onPosition: () => {
              checked++;
              update({ done: Math.round(total * (FIRST_SHARE + ((1 - FIRST_SHARE) * checked) / key.length)) });
            },
          });
        }
      }
      const review = { ...buildReview(input, positions, { depth, book, userColor: game.userColor, outcome }), mode };
      await saveReview(gameId, review);
      if (mode === 'quick') useReviewTimes.getState().add(Date.now() - started, game.moves.length);
      if (game.userColor) await savePuzzles(puzzlesFrom(review, gameId, game.userColor));
      update({ status: 'done', done: total, partial: [] });
      return review;
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === 'AbortError';
      if (aborted) {
        set((s) => {
          const jobs = { ...s.jobs };
          delete jobs[gameId];
          return { jobs };
        });
      } else update({ status: 'error', error: e instanceof Error ? e.message : String(e) });
      return null;
    } finally {
      controllers.delete(gameId);
      releasePool();
    }
  },
  cancel: (gameId) => controllers.get(gameId)?.abort(),
}));

// The coach's vocabulary. Two rules:
//  1. Say something concrete when there is something concrete to say: "you're
//     a rook up", "mate in 3", not "you're completely winning".
//  2. Don't say it the same way twice in a row: each idea has several wordings,
//     and a Phrases book hands them out without repeats (within one game's
//     notes), or `vary` picks one by position for one-off text.
import { Chess, type Color, type PieceSymbol } from 'chess.js';
import { PIECE_NAME, PIECE_VALUE } from '../chess/utils';
import type { Score } from '../engine/uci';
import { expectedFor } from '../review/winprob';

/** FNV-1a: a small, stable hash for choosing wordings. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // Mix the bits, so seeds that differ by one letter still pick differently.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Hands out wordings for each idea without repeating one until all have been used. */
export class Phrases {
  private used = new Map<string, Set<number>>();
  constructor(private seed = '') {}
  pick(key: string, options: readonly string[]): string {
    if (options.length <= 1) return options[0] ?? '';
    let used = this.used.get(key);
    if (!used || used.size >= options.length) used = new Set();
    let i = hash(`${this.seed}|${key}|${used.size}`) % options.length;
    while (used.has(i)) i = (i + 1) % options.length;
    used.add(i);
    this.used.set(key, used);
    return options[i];
  }
}

/** A wording chosen by position, for text that isn't part of a script (the same position always reads the same). */
export function vary(seed: string, options: readonly string[]): string {
  return options[hash(seed) % options.length] ?? '';
}

/** A Phrases book, or a one-off pick seeded by `seed`. */
export type Picker = (key: string, options: readonly string[]) => string;
export const pickerFor = (p: Phrases | undefined, seed: string): Picker => (p ? (k, o) => p.pick(k, o) : (k, o) => vary(`${seed}|${k}`, o));

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

// ---------------------------------------------------------------- material

export interface Material {
  /** Your material minus theirs, in pawns. */
  delta: number;
  /** "a rook", "two pawns", "the exchange", "" when level. */
  what: string;
}

/** What one side has extra, in words: "a rook", "the exchange", "a knight and a pawn". */
export function materialWords(extra: Partial<Record<PieceSymbol, number>>, delta: number): string {
  const abs = Math.abs(delta);
  if (!abs) return '';
  const order: PieceSymbol[] = ['q', 'r', 'b', 'n', 'p'];
  const plus = order.filter((t) => (extra[t] ?? 0) > 0);
  const minus = order.filter((t) => (extra[t] ?? 0) < 0);
  const top = plus[0];
  // Swaps of one piece for another: the exchange, a queen for a rook.
  if (top === 'r' && minus.length === 1 && (minus[0] === 'b' || minus[0] === 'n') && abs <= 3) return 'the exchange';
  if (top === 'q' && minus[0] && minus[0] !== 'p') return `a queen for a ${PIECE_NAME[minus[0]]}`;
  if (!minus.length && plus.length === 1) {
    const n = extra[top]!;
    if (top === 'p') return n === 1 ? 'a pawn' : `${NUM[n] ?? n} pawns`;
    return n === 1 ? `a ${PIECE_NAME[top]}` : `${NUM[n] ?? n} ${PIECE_NAME[top]}s`;
  }
  if (!minus.length && plus.length === 2 && plus[1] === 'p' && (extra.p ?? 0) <= 2 && extra[top] === 1)
    return `a ${PIECE_NAME[top]} and ${extra.p === 1 ? 'a pawn' : 'two pawns'}`;
  // Anything messier: say how much it's worth.
  if (abs >= 9) return "a queen's worth of material";
  if (abs >= 5) return "a rook's worth of material";
  if (abs >= 3) return 'a piece';
  return abs >= 2 ? 'two pawns' : 'a pawn';
}

/** How material stands on the board, from your side. */
export function materialOf(fen: string, you: Color): Material {
  const c = new Chess(fen);
  const extra: Partial<Record<PieceSymbol, number>> = {};
  let delta = 0;
  for (const row of c.board())
    for (const p of row) {
      if (!p || p.type === 'k') continue;
      const s = p.color === you ? 1 : -1;
      extra[p.type] = (extra[p.type] ?? 0) + s;
      delta += s * PIECE_VALUE[p.type];
    }
  if (delta === 0) return { delta, what: '' };
  const mine = delta > 0 ? extra : Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, -v!]));
  return { delta, what: materialWords(mine, delta) };
}

// ---------------------------------------------------------------- where you stand

export type Band = 'mateFor' | 'crushing' | 'winning' | 'better' | 'edge' | 'equal' | 'worse-edge' | 'worse' | 'losing' | 'lost' | 'mateAgainst';

export function bandOf(ep: number, score?: Score, you?: Color): Band {
  if (score?.type === 'mate' && you) {
    const forYou = you === 'w' ? score.value > 0 : score.value < 0;
    return forYou ? 'mateFor' : 'mateAgainst';
  }
  if (ep >= 0.97) return 'crushing';
  if (ep >= 0.85) return 'winning';
  if (ep >= 0.68) return 'better';
  if (ep >= 0.57) return 'edge';
  if (ep > 0.43) return 'equal';
  if (ep > 0.32) return 'worse-edge';
  if (ep > 0.15) return 'worse';
  if (ep > 0.03) return 'losing';
  return 'lost';
}

/** -5 (mated) .. 5 (mating), for comparing bands. */
export const bandRank = (b: Band) =>
  ({ mateAgainst: -5, lost: -4, losing: -3, worse: -2, 'worse-edge': -1, equal: 0, edge: 1, better: 2, winning: 3, crushing: 4, mateFor: 5 })[b];

/** Whole sentences for each band, when there's nothing more concrete to say. */
const BAND_SENTENCE: Record<Exclude<Band, 'mateFor' | 'mateAgainst'>, readonly string[]> = {
  crushing: ["It's all but won.", "You're miles ahead.", "You're in total control.", 'The win is there for the taking.', 'This is a won game.'],
  winning: ["You're winning.", 'This should be a win.', "You're well ahead.", 'The game is yours to lose.', "You're firmly on top."],
  better: ["You're clearly better.", 'You have the upper hand.', "You're well placed.", 'You have a real advantage.', "You're the one pressing."],
  edge: ['You have a small edge.', "You're a touch better.", 'It leans your way, slightly.', "You're slightly ahead."],
  equal: ["It's level.", 'The game is balanced.', 'Neither side is ahead.', "It's an even game.", "There's nothing in it."],
  'worse-edge': ['They have a small edge.', "You're a touch worse.", 'It leans their way, slightly.', "They're slightly ahead."],
  worse: ["They're clearly better.", "You're under pressure.", 'They have the upper hand.', "You're on the back foot.", 'You have a real problem.'],
  losing: ["You're losing.", "You're in serious trouble.", "They're well ahead.", "It's slipping away from you."],
  lost: ["It's lost.", "There's no way back now.", "They're miles ahead.", "It's beyond saving."],
};

/** The same, as a clause after "but"/"and": "you have the upper hand". */
const BAND_CLAUSE: Record<Exclude<Band, 'mateFor' | 'mateAgainst'>, readonly string[]> = {
  crushing: ["you're miles ahead", "you're in total control", 'the win is close'],
  winning: ["you're winning", "you're well ahead", 'it should be a win'],
  better: ['you have the upper hand', "you're clearly better", "you're the one pressing"],
  edge: ['you have a small edge', "you're a touch better", 'it leans your way'],
  equal: ["it's level", 'the game is balanced', "there's nothing in it"],
  'worse-edge': ['they have a small edge', "you're a touch worse", 'it leans their way'],
  worse: ['they have the upper hand', "you're under pressure", "they're clearly better"],
  losing: ["you're losing", "you're in serious trouble", "they're well ahead"],
  lost: ["it's lost", "there's no way back", "they're miles ahead"],
};

export const bandSentence = (b: Exclude<Band, 'mateFor' | 'mateAgainst'>, pick: Picker) => pick(`band:${b}`, BAND_SENTENCE[b]);
export const bandClause = (b: Exclude<Band, 'mateFor' | 'mateAgainst'>, pick: Picker) => pick(`clause:${b}`, BAND_CLAUSE[b]);

function mateSentence(score: Score, you: Color, pick: Picker): string {
  const n = Math.abs(score.value);
  const forYou = you === 'w' ? score.value > 0 : score.value < 0;
  if (forYou)
    return n <= 1
      ? pick('mate1', ["There's mate in one.", 'Mate is one move away.'])
      : pick('mateN', [`There's a forced mate in ${n}.`, `You can force mate in ${n}.`, `Mate in ${n} is on the board.`]);
  return n <= 1
    ? pick('mated1', ['They threaten mate in one.', 'Mate is one move away, for them.'])
    : pick('matedN', [`They have a forced mate in ${n}.`, `They can force mate in ${n}.`]);
}

/**
 * Where you stand in a position, in one or two short sentences: the material
 * first ("You're a rook up."), and the engine's verdict only when it adds
 * something ("Material is level, but you have the upper hand.").
 */
export function whereYouStand(fen: string, you: Color, score: Score | undefined, pick: Picker): string {
  if (score?.type === 'mate') return mateSentence(score, you, pick);
  const ep = score ? expectedFor(score, you) : null;
  const mat = materialOf(fen, you);
  const band = ep === null ? null : (bandOf(ep) as Exclude<Band, 'mateFor' | 'mateAgainst'>);
  const r = band ? bandRank(band) : 0;
  if (!mat.what)
    return band
      ? r === 0
        ? pick('level', ['Material is level, and so is the game.', "It's level.", 'Material is even and the game is balanced.'])
        : `${pick('matLevel', ['Material is level, but', 'Material is even, but', 'No one is ahead on material, but'])} ${bandClause(band, pick)}.`
      : 'Material is level.';
  const up = mat.delta > 0;
  const matText = `You're ${mat.what} ${up ? 'up' : 'down'}`;
  if (!band) return `${matText}.`;
  // The engine agrees with the count: the count says it all.
  if ((up && r >= 2) || (!up && r <= -2)) return `${matText}.`;
  if ((up && r >= 0) || (!up && r <= 0))
    return `${matText}, ${r === 0 ? pick('butLevel', ['but the game is still balanced', "but it's level", 'but they have play for it']) : `and ${bandClause(band, pick)}`}.`;
  return `${matText}, ${pick('but', ['but', 'yet'])} ${bandClause(band, pick)}.`;
}

// ---------------------------------------------------------------- what a move changed

/**
 * What a move did to the game, from `before` (best play) to `after` (what you
 * played), in a short sentence. Empty when nothing worth saying changed.
 */
export function swing(epBefore: number, epAfter: number, pick: Picker, sameBand = true): string {
  const a = bandRank(bandOf(epBefore));
  const b = bandRank(bandOf(epAfter));
  if (a === b) {
    if (!sameBand || epBefore - epAfter < 0.08) return '';
    if (a >= 2) return pick('keepLead', ['You still lead, just by less.', 'You keep the lead, but it shrinks.', 'Still ahead, but less so.']);
    if (a <= -2) return pick('worseWorse', ['A hard position gets harder.', 'It makes defending tougher.', 'Things get a bit worse.']);
    return pick('smallLoss', ['It costs you a little.', 'A small step back.', 'It gives a little away.']);
  }
  if (b > a) return '';
  if (a >= 3 && b <= -2)
    return pick('throwAway', ['That throws away a winning game.', 'A won game turns lost.', 'From winning to losing in one move.']);
  if (a >= 1 && b <= -1)
    return pick('flip', [
      'It swings the game their way.',
      'Your edge becomes theirs.',
      'That turns the tables.',
      'You were better before it, and worse after.',
    ]);
  if (a >= 1 && b === 0)
    return pick('toLevel', [
      'Your advantage is gone.',
      'That lets them back to level.',
      'The edge you had disappears.',
      'It throws away your lead.',
      "You're no longer ahead.",
    ]);
  if (a >= 2 && b >= 1)
    return pick('lessLead', ['You stay better, but the lead shrinks.', 'You give back part of your advantage.', 'Much of your edge goes.']);
  if (a === 0 && b <= -3) return pick('levelToLost', ['From level to losing in one move.', 'A balanced game turns bad.']);
  if (a === 0)
    return pick('levelToWorse', [
      'That hands them the edge.',
      'Now they are the ones pressing.',
      'From level, you slip behind.',
      'It gives them the better game.',
      'The balance tips their way.',
    ]);
  return pick('worseToLost', ['A bad position gets worse.', 'That makes a hard job much harder.', 'It makes saving the game harder.']);
}

// ---------------------------------------------------------------- how a line ends

/** The end of a line in words, from material and mate (and the engine only when material says nothing). */
export function lineEnd(
  o: { mate: 'for' | 'against' | 'forcedFor' | 'forcedAgainst' | null; delta: number; what: string; ep: number | null },
  pick: Picker,
): string {
  if (o.mate === 'for') return pick('endMate', ["It's checkmate.", 'And it ends in mate.', 'It finishes with checkmate.']);
  if (o.mate === 'against')
    return pick('endMated', ['It ends with you getting mated.', 'And they mate you.', 'It finishes in checkmate, against you.']);
  if (o.mate === 'forcedFor') return pick('endForced', ['Mate follows.', 'It leads to a forced mate.', "From there, mate can't be stopped."]);
  if (o.mate === 'forcedAgainst') return pick('endForcedAgainst', ['They have a forced mate from there.', 'It leads to mate, against you.']);
  if (o.delta >= 1)
    return cap(pick('endWin', [`you win ${o.what}`, `you come out ${o.what} up`, `that nets you ${o.what}`, `you pick up ${o.what}`])) + '.';
  if (o.delta <= -1)
    return cap(pick('endLose', [`you lose ${o.what}`, `it costs you ${o.what}`, `you end up ${o.what} down`, `you drop ${o.what}`])) + '.';
  if (o.ep === null) return pick('endLevelMat', ['Material stays even.', 'Nothing is won or lost.']);
  const band = bandOf(o.ep) as Exclude<Band, 'mateFor' | 'mateAgainst'>;
  return bandSentence(band, pick);
}

export const sentence = (s: string) => (s ? cap(s.trim()).replace(/([^.!?])$/, '$1.') : '');
export { cap, lower };

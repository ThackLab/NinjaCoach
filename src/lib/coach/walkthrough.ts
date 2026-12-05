// The coach's walkthrough of a game: a script of steps, each with what the
// coach says and what the board does (go to a position, play a move with its
// badge, play a line move by move). The walkthrough screen plays it from
// start to finish on its own, the voice saying each line as the board moves.
import { Chess, type Color } from 'chess.js';
import { playUci } from '../chess/utils';
import { bestIdeaSentence } from '../review/explain';
import { evalScore } from '../review/classify';
import { expectedFor } from '../review/winprob';
import type { Classification, GameReview, ReviewedMove } from '../review/types';
import type { GameRecord } from '../storage/db';
import { gist } from './gist';

export type Step =
  /** Show the position before `ply` (moves played quickly up to it from where the board is). */
  | { kind: 'goto'; ply: number; say?: string; moment?: number }
  /** Play `uci` from the current position, marked with its class. */
  | { kind: 'play'; uci: string; cls?: Classification; say?: string }
  /** Play a line from the position before `ply`, one move at a time, with an arrow for its first move. */
  | { kind: 'line'; ply: number; ucis: string[]; tone: 'good' | 'bad'; say?: string }
  /** Just talk. */
  | { kind: 'say'; say: string };

export interface Script {
  steps: Step[];
  /** The plies of the moments, in order, for the progress dots and skipping. */
  moments: { ply: number; cls: Classification }[];
}

const PIECE: Record<string, string> = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight' };
const CLASS_WORD: Partial<Record<Classification, string>> = {
  brilliant: 'brilliant',
  great: 'a great move',
  inaccuracy: 'an inaccuracy',
  mistake: 'a mistake',
  miss: 'a missed chance',
  blunder: 'a blunder',
};
const KEY: Classification[] = ['brilliant', 'great', 'miss', 'mistake', 'blunder'];
const MAX_MOMENTS = 6;

/** "Bxf7+" -> "bishop takes f7, check"; "O-O" -> "castles"; "exd5" -> "e takes d5". */
export function spokenSan(san: string): string {
  const s = san.replace(/[!?]+$/, '');
  const tail = s.endsWith('#') ? ', checkmate' : s.endsWith('+') ? ', check' : '';
  const core = s.replace(/[+#]$/, '');
  if (/^O-O-O/.test(core)) return `castles queenside${tail}`;
  if (/^O-O/.test(core)) return `castles${tail}`;
  const m = core.match(/^([KQRBN])?([a-h])?([1-8])?(x)?([a-h][1-8])(?:=([QRBN]))?$/);
  if (!m) return san;
  const [, piece, file, rank, takes, to, promo] = m;
  const who = piece ? PIECE[piece] : '';
  const from = piece ? [file, rank].filter(Boolean).join('') : takes ? file : '';
  const words = [who, from, takes ? 'takes' : '', to].filter(Boolean).join(' ');
  return `${words}${promo ? `, promoting to a ${PIECE[promo]}` : ''}${tail}`;
}

/** Makes a sentence from the review sayable: moves in words, no move numbers or symbols. */
export function sayable(text: string): string {
  return text
    .replace(/\b\d+\.(?:\.\.)?\s*/g, '')
    .replace(/\b(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8])(?:=[QRBN])?[+#]?(?![\w])/g, (m) => spokenSan(m))
    .replace(/%/g, ' percent')
    .replace(/\s+([,.])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const moveNo = (ply: number) => Math.floor(ply / 2) + 1;

/** The moments worth going over: your brilliant and great moves, and your misses, mistakes and blunders (the costliest first, up to six). */
export function pickMoments(review: GameReview, color: Color): ReviewedMove[] {
  const mine = review.moves.filter((m) => m.color === color && KEY.includes(m.classification));
  const good = mine.filter((m) => m.classification === 'brilliant' || m.classification === 'great');
  const bad = mine.filter((m) => !good.includes(m)).sort((a, b) => b.epLoss - a.epLoss);
  return [...good.slice(0, 2), ...bad].slice(0, MAX_MOMENTS).sort((a, b) => a.ply - b.ply);
}

export function buildScript(game: GameRecord, review: GameReview, color: Color, opts: { habit?: string; from?: number } = {}): Script {
  const steps: Step[] = [];
  const opp = color === 'w' ? game.black.name : game.white.name;
  const me = color === 'w' ? review.white : review.black;
  const o = game.result === '1/2-1/2' ? 'drew' : (game.result === '1-0') === (color === 'w') ? 'won' : 'lost';
  const how = game.termination && o !== 'drew' ? ` by ${game.termination}` : '';
  const moments = pickMoments(review, color).filter((m) => opts.from === undefined || m.ply >= opts.from);
  if (opts.from === undefined) {
    const count =
      moments.length === 0
        ? 'There was nothing big to go over, so well played.'
        : moments.length === 1
          ? 'There is one moment worth a look.'
          : `There are ${moments.length} moments worth a look.`;
    steps.push({
      kind: 'say',
      say: `Let's go over your game against ${opp}. You ${o}${how} in ${moveNo(game.moves.length - 1)} moves, with ${Math.round(me.accuracy)} percent accuracy. ${count}`,
    });
  }
  moments.forEach((m, i) => {
    const before = review.positions[m.ply];
    const after = review.positions[m.ply + 1];
    steps.push({ kind: 'goto', ply: m.ply, moment: i, say: `Move ${moveNo(m.ply)}.` });
    const good = m.classification === 'brilliant' || m.classification === 'great';
    if (good) {
      steps.push({
        kind: 'play',
        uci: m.uci,
        cls: m.classification,
        say: `${spokenSan(m.san)}! That's ${CLASS_WORD[m.classification]}. ${sayable(gist(m.comment))}`,
      });
      return;
    }
    steps.push({
      kind: 'play',
      uci: m.uci,
      cls: m.classification,
      say: `You played ${spokenSan(m.san)}. That's ${CLASS_WORD[m.classification] ?? 'not the best'}.`,
    });
    // What it allowed: their best reply, a move or two.
    const reply = after?.lines[0]?.pv.slice(0, 3) ?? [];
    if (reply.length) steps.push({ kind: 'line', ply: m.ply + 1, ucis: reply, tone: 'bad', say: sayable(gist(m.comment)) });
    // What was better, played out.
    const best = before?.lines[0];
    if (best?.pv.length) {
      const epBest = expectedFor(evalScore(before), color);
      const idea = bestIdeaSentence(before, color, epBest);
      const c = new Chess(m.fenBefore);
      const firstSan = playUci(c, best.pv[0])?.san ?? best.pv[0];
      steps.push({
        kind: 'line',
        ply: m.ply,
        ucis: best.pv.slice(0, 3),
        tone: 'good',
        say: idea ? `Instead, ${sayable(idea)}` : `Instead, ${spokenSan(firstSan)} was the move.`,
      });
    }
  });
  if (opts.from === undefined) {
    steps.push({
      kind: 'say',
      say: opts.habit
        ? `That's the game. The one thing to work on: ${opts.habit.replace(/\.$/, '')}. Let's get the next one.`
        : "That's the game. Let's get the next one.",
    });
  }
  return { steps, moments: moments.map((m) => ({ ply: m.ply, cls: m.classification })) };
}

/** Every line the coach will say in a script (to prepare the voice ahead of time). */
export const scriptLines = (s: Script) => s.steps.map((x) => x.say).filter((x): x is string => !!x);

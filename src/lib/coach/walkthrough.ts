// The coach's walkthrough of a game: a script of steps. Each step says where
// the board starts (set at once, so skipping or pausing never leaves it in a
// muddle), which moves to play from there, and what the coach says, which is
// worked out from those same moves, so the words always match the board.
import { Chess, type Color } from 'chess.js';
import { playUci } from '../chess/utils';
import { evalScore } from '../review/classify';
import { standing } from '../review/explain';
import { expectedFor } from '../review/winprob';
import { CLASS_META, type Classification, type GameReview, type ReviewedMove } from '../review/types';
import type { GameRecord } from '../storage/db';
import { outcomeOf, storyOf } from './story';

export interface Step {
  say: string;
  /** The board at the start of the step. */
  fen: string;
  lastMove?: [string, string];
  /** Moves played one at a time from `fen`. */
  moves?: string[];
  /** An arrow shown before the moves play (green for the better move, red for the threat). */
  arrow?: { uci: string; tone: 'good' | 'bad' };
  /** The class badge, on the square the first move lands on. */
  badge?: Classification;
  /** Which moment (0, 1, 2...) the step belongs to; intro and outro have none. */
  moment?: number;
  /** For the panel: "Blunder · 25. Rxa3". */
  head?: { cls?: Classification; text: string };
}

export interface Script {
  steps: Step[];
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

/** Makes a sentence sayable: moves in words, no move numbers or symbols. */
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
const sq2 = (u: string) => [u.slice(0, 2), u.slice(2, 4)] as [string, string];

/** Your brilliant and great moves, and your misses, mistakes and blunders (the costliest first, up to six), in game order. */
export function pickMoments(review: GameReview, color: Color): ReviewedMove[] {
  const mine = review.moves.filter((m) => m.color === color && KEY.includes(m.classification));
  const good = mine.filter((m) => m.classification === 'brilliant' || m.classification === 'great');
  const bad = mine.filter((m) => !good.includes(m)).sort((a, b) => b.epLoss - a.epLoss);
  return [...good.slice(0, 2), ...bad].slice(0, MAX_MOMENTS).sort((a, b) => a.ply - b.ply);
}

function situation(ep: number): string {
  const s = standing(ep);
  return s === 'about equal' ? "It's about equal here." : `You're ${s} here.`;
}

export function buildScript(game: GameRecord, review: GameReview, color: Color, opts: { habit?: string; from?: number } = {}): Script {
  const steps: Step[] = [];
  const opp = color === 'w' ? game.black.name : game.white.name;
  const me = color === 'w' ? review.white : review.black;
  const o = game.result === '1/2-1/2' ? 'drew' : (game.result === '1-0') === (color === 'w') ? 'won' : 'lost';
  const how = game.termination && o !== 'drew' && game.termination !== 'other' ? ` by ${game.termination}` : '';
  const finalFen = review.moves.at(-1)?.fenAfter ?? game.startFen;
  const moments = pickMoments(review, color).filter((m) => opts.from === undefined || m.ply >= opts.from);

  if (opts.from === undefined) {
    const count =
      moments.length === 0
        ? 'There was nothing big to go over. Well played.'
        : moments.length === 1
          ? 'There is one moment worth a look.'
          : `There are ${moments.length} moments worth a look.`;
    steps.push({
      fen: finalFen,
      head: { text: 'Your game' },
      say: `Let's go over your game against ${opp}. You ${o}${how} in ${moveNo(Math.max(0, game.moves.length - 1))} moves, with ${Math.round(me.accuracy)} percent accuracy. ${count}`,
    });
  }

  moments.forEach((m, i) => {
    const before = review.positions[m.ply];
    const after = review.positions[m.ply + 1];
    const prev = m.ply > 0 ? review.moves[m.ply - 1] : undefined;
    const prevMove = prev ? sq2(prev.uci) : undefined;
    const label = CLASS_META[m.classification].label;
    const head = { cls: m.classification, text: `${label} · ${moveNo(m.ply)}${m.color === 'w' ? '.' : '...'} ${m.san}` };
    const epBefore = before ? expectedFor(evalScore(before), color) : 0.5;
    const good = m.classification === 'brilliant' || m.classification === 'great';

    // 1. The position, and how you stood.
    steps.push({ moment: i, head, fen: m.fenBefore, lastMove: prevMove, say: `Move ${moveNo(m.ply)}. ${situation(epBefore)}` });

    // 2. Your move, with its badge.
    const myStory = storyOf(m.fenBefore, [m.uci], color, 1);
    steps.push({
      moment: i,
      head,
      fen: m.fenBefore,
      lastMove: prevMove,
      moves: [m.uci],
      badge: m.classification,
      say: good
        ? `${spokenSan(m.san)}! That's ${CLASS_WORD[m.classification]}. ${sayable(myStory.steps[0]?.caption ?? '')}`
        : `You played ${spokenSan(m.san)}. That's ${CLASS_WORD[m.classification] ?? 'not the best'}.`,
    });

    if (good) {
      // 3. How it goes on from there.
      const cont = before?.lines[0]?.pv[0] === m.uci ? before.lines[0].pv.slice(1, 4) : (after?.lines[0]?.pv.slice(0, 3) ?? []);
      if (cont.length) {
        const story = storyOf(m.fenAfter, cont, color, 3, after?.lines[0]?.score);
        steps.push({
          moment: i,
          head,
          fen: m.fenAfter,
          lastMove: sq2(m.uci),
          moves: cont,
          say: sayable(`${story.steps[0]?.caption ?? ''} ${story.outcome}`),
        });
      }
      return;
    }

    // 3. What it allows: their best answer, played out, in words worked out from those moves.
    const reply = after?.lines[0]?.pv ?? [];
    if (reply.length && m.classification !== 'miss') {
      const shown = reply.slice(0, 2);
      const story = storyOf(m.fenAfter, shown, color, 2, after!.lines[0].score);
      const end = outcomeOf(m.fenAfter, reply.slice(0, 10), color, after!.lines[0].score);
      steps.push({
        moment: i,
        head,
        fen: m.fenAfter,
        lastMove: sq2(m.uci),
        arrow: { uci: reply[0], tone: 'bad' },
        moves: shown,
        say: sayable(`${story.steps[0]?.caption ?? ''} ${end}`),
      });
    }

    // 4. The better move, played out.
    const best = before?.lines[0];
    if (best?.pv.length) {
      const shown = best.pv.slice(0, 3);
      const c = new Chess(m.fenBefore);
      const bestSan = playUci(c, best.pv[0])?.san ?? best.pv[0];
      const story = storyOf(m.fenBefore, shown, color, 3, best.score);
      const end = outcomeOf(m.fenBefore, best.pv.slice(0, 10), color, best.score);
      steps.push({
        moment: i,
        head,
        fen: m.fenBefore,
        lastMove: prevMove,
        arrow: { uci: best.pv[0], tone: 'good' },
        moves: shown,
        say: sayable(
          `${m.classification === 'miss' ? 'You missed this.' : 'Better was'} ${spokenSan(bestSan)}. ${story.steps[0]?.caption ?? ''} ${end}`,
        ),
      });
    }
  });

  if (opts.from === undefined) {
    steps.push({
      fen: finalFen,
      head: { text: "That's the game" },
      say: opts.habit
        ? `That's the game. The one thing to work on: ${opts.habit.replace(/\.$/, '')}. Let's get the next one.`
        : "That's the game. Let's get the next one.",
    });
  }
  for (const st of steps) st.say = st.say.charAt(0).toUpperCase() + st.say.slice(1);
  return { steps, moments: moments.map((m) => ({ ply: m.ply, cls: m.classification })) };
}

/** Every line the coach will say (to prepare the voice ahead of time). */
export const scriptLines = (s: Script) => s.steps.map((x) => x.say).filter(Boolean);

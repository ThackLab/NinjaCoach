// The coach's notes on a game, one card per tap: an overview, then for each
// of the biggest moves you could have done better (your worst misses,
// mistakes and blunders, at most five) two cards: your move, and then, from
// the same position, the move you should have played. The board jumps
// straight to each card's position; nothing plays out on its own. Each card
// says where the board starts, which moves to put on it and what to draw,
// and its note is worked out from those same moves and pieces, so the words
// always match the board.
import { Chess, type Color } from 'chess.js';
import { epd, playUci } from '../chess/utils';
import { CLASS_META, type Classification, type GameReview, type ReviewedMove } from '../review/types';
import type { GameRecord } from '../storage/db';
import { captionMove } from './story';
import { explainGood, teachMoment, type TeachArrow, type Tone } from './teach';
import { Phrases, swing, type Picker } from './words';
import { expectedFor } from '../review/winprob';

export interface Step {
  kind: 'intro' | 'move' | 'better' | 'end';
  /** The coach's note for this card. */
  say: string;
  /** The board at the start of the card. */
  fen: string;
  lastMove?: [string, string];
  /** Moves put on the board from `fen` (straight away: nothing plays out). */
  moves?: string[];
  /** Arrows and marked squares, drawn with the moves on the board. */
  arrows?: TeachArrow[];
  marks?: { square: string; tone: Tone }[];
  /** The class badge, on the square the move lands on. */
  badge?: Classification;
  /** Which moment (0, 1, 2...) the card belongs to; the overview and the end have none. */
  moment?: number;
  /** For the panel: "Blunder · 25. Rxa3", and what this card of the moment is. */
  head?: { cls?: Classification; text: string; sub?: string };
}

export interface Script {
  steps: Step[];
  moments: { ply: number; cls: Classification }[];
  /** The card to open on (the moment asked for, or the overview). */
  start: number;
}

const PIECE: Record<string, string> = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight' };
const KEY: Classification[] = ['brilliant', 'great', 'miss', 'mistake', 'blunder'];
const BAD: Classification[] = ['miss', 'mistake', 'blunder'];
/** How many moves to go over: the biggest ones only. */
export const MAX_MOMENTS = 5;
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

/** Your costliest misses, mistakes and blunders (at most five), in game order; `must` is always in. */
export function pickMoments(review: GameReview, color: Color, must?: number): ReviewedMove[] {
  const picked = review.moves
    .filter((m) => m.color === color && BAD.includes(m.classification))
    .sort((a, b) => b.epLoss - a.epLoss)
    .slice(0, MAX_MOMENTS);
  const want = must !== undefined ? review.moves[must] : undefined;
  if (want && want.color === color && KEY.includes(want.classification) && !picked.includes(want)) picked.push(want);
  return picked.sort((a, b) => a.ply - b.ply);
}

const COUNT_WORD: Record<string, [string, string]> = {
  brilliant: ['a brilliant move', 'brilliant moves'],
  great: ['a great move', 'great moves'],
  miss: ['a missed chance', 'missed chances'],
  mistake: ['a mistake', 'mistakes'],
  blunder: ['a blunder', 'blunders'],
};
const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const joinAnd = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
/** Capitalised, except a sentence that starts with a pawn move ("e4 takes the centre"). */
const cap = (s: string) => (/^[a-h](x|[1-8])/.test(s) ? s : s.charAt(0).toUpperCase() + s.slice(1));

/** "A brilliant move, two mistakes and a blunder". */
function momentList(moments: ReviewedMove[]): string {
  const parts: string[] = [];
  for (const k of KEY) {
    const n = moments.filter((m) => m.classification === k).length;
    if (n) parts.push(n === 1 ? COUNT_WORD[k][0] : `${NUM[n] ?? n} ${COUNT_WORD[k][1]}`);
  }
  return cap(joinAnd(parts));
}

/** The better move's note, always naming the move: "You should have played Bc4. That hits…". */
function namesMove(text: string, san: string): string {
  if (!text) return `You should have played ${san}.`;
  return text.startsWith(san) ? text : `You should have played ${san}. ${text}`;
}

export function buildScript(game: GameRecord, review: GameReview, color: Color, opts: { habit?: string; from?: number } = {}): Script {
  const p = new Phrases(game.id);
  const pick: Picker = (k, o) => p.pick(k, o);
  const steps: Step[] = [];
  const me = color === 'w' ? review.white : review.black;
  const o = game.result === '1/2-1/2' ? 'drew' : (game.result === '1-0') === (color === 'w') ? 'won' : 'lost';
  const how = game.termination && o !== 'drew' && game.termination !== 'other' ? ` by ${game.termination}` : '';
  const last = review.moves.at(-1);
  const finalFen = last?.fenAfter ?? game.startFen;
  const moments = pickMoments(review, color, opts.from);

  // The overview.
  const n = moveNo(Math.max(0, game.moves.length - 1));
  steps.push({
    kind: 'intro',
    fen: finalFen,
    lastMove: last ? sq2(last.uci) : undefined,
    head: { text: `You ${o} · ${Math.round(me.accuracy)}% accuracy` },
    say: `You ${o}${how} in ${n} moves. ${
      moments.length
        ? `${momentList(moments)} to go over.`
        : pick('clean', ['Nothing big went wrong, so there is nothing to go over.', 'No big moments this game: clean play.'])
    }`,
  });

  moments.forEach((m, i) => {
    const before = review.positions[m.ply];
    const after = review.positions[m.ply + 1];
    // Only lines worked out for this exact position (the words must match the board).
    const best = before && epd(before.fen) === epd(m.fenBefore) ? before.lines[0] : undefined;
    const reply = after && epd(after.fen) === epd(m.fenAfter) ? after.lines[0] : undefined;
    const prev = m.ply > 0 ? review.moves[m.ply - 1] : undefined;
    const prevMove = prev ? sq2(prev.uci) : undefined;
    const label = CLASS_META[m.classification].label;
    const title = `${label} · ${moveNo(m.ply)}${m.color === 'w' ? '.' : '...'} ${m.san}`;
    const cls = m.classification;
    const good = cls === 'brilliant' || cls === 'great';

    if (good) {
      const line = best?.pv[0] === m.uci ? best.pv : [m.uci, ...(reply?.pv ?? [])];
      // The reply line's mate count starts after your move: one more from before it.
      const rs = reply?.score;
      const score = best?.pv[0] === m.uci ? best.score : rs?.type === 'mate' ? { type: 'mate' as const, value: rs.value + Math.sign(rs.value) } : rs;
      const why = explainGood(m.fenBefore, color, { pv: line, score }, p);
      const cheer =
        cls === 'brilliant'
          ? pick('brilliant', ['Brilliant.', 'A brilliant find.', 'Brilliant, and hard to see.'])
          : pick('great', ['Great move.', 'The only move that works, and you found it.', 'A great find.']);
      const moveArrow = (a: TeachArrow) => a.from === m.uci.slice(0, 2) && a.to === m.uci.slice(2, 4);
      steps.push({
        kind: 'move',
        moment: i,
        head: { cls, text: title, sub: 'Your move' },
        fen: m.fenBefore,
        lastMove: prevMove,
        moves: [m.uci],
        badge: cls,
        arrows: why?.arrows.filter((a) => !moveArrow(a)),
        marks: why?.marks,
        say: `${cheer} ${why?.text ?? captionMove(m.fenBefore, m.uci, color).caption}`,
      });
      return;
    }

    if (!best?.pv.length) return;
    const lesson = teachMoment({
      fen: m.fenBefore,
      you: color,
      played: m.uci,
      best: { pv: best.pv, score: best.score },
      reply: reply ? { pv: reply.pv, score: reply.score } : undefined,
      p,
    });
    const mistake = lesson?.steps.find((s) => s.kind === 'mistake');
    const idea = lesson?.steps.find((s) => s.kind === 'idea');
    const c = new Chess(m.fenBefore);
    const bestSan = playUci(c, best.pv[0])?.san ?? best.pv[0];

    // 1. Your move, and what it did.
    let said = mistake?.text ?? '';
    const ideaTag = lesson?.tags.at(-1) ?? '';
    if (cls === 'miss') {
      const epBest = expectedFor(best.score, color);
      const epAfter = reply ? expectedFor(reply.score, color) : epBest;
      const chance = ideaTag === 'mate' || ideaTag === 'capture' || ideaTag.startsWith('tactic:');
      said = `${
        chance
          ? pick('miss', [`${m.san} misses a chance you had here.`, `You had a chance here, and ${m.san} lets it go.`])
          : pick('missQuiet', [`${m.san} isn't the move here: there was a much stronger one.`, `There was a much stronger move than ${m.san} here.`])
      } ${swing(epBest, epAfter, pick)}`.trim();
    }
    steps.push({
      kind: 'move',
      moment: i,
      head: { cls, text: title, sub: 'Your move' },
      fen: m.fenBefore,
      lastMove: prevMove,
      moves: [m.uci],
      badge: cls,
      arrows: cls === 'miss' ? [] : mistake?.arrows,
      marks: cls === 'miss' ? [] : mistake?.marks,
      say: said || `${m.san} lets your advantage slip.`,
    });

    // 2. The better move, and why it works.
    // The same better move as the moment before, for the same reason: say so instead of repeating it.
    const prevBetter = steps.at(-2);
    const same = prevBetter?.kind === 'better' && prevBetter.moves?.[0] === best.pv[0] && m.ply - moments[i - 1].ply === 2;
    steps.push({
      kind: 'better',
      moment: i,
      head: { cls, text: title, sub: 'What you should have played' },
      fen: m.fenBefore,
      lastMove: prevMove,
      moves: [best.pv[0]],
      badge: 'best',
      arrows: idea?.arrows.filter((a) => !(a.from === best.pv[0].slice(0, 2) && a.to === best.pv[0].slice(2, 4))),
      marks: idea?.marks,
      say: same
        ? pick('again', [`${bestSan} was still the move, for the same reason.`, `Same idea as before: ${bestSan} was still on.`])
        : namesMove(idea?.text ?? '', bestSan),
    });
  });

  steps.push({
    kind: 'end',
    fen: finalFen,
    lastMove: last ? sq2(last.uci) : undefined,
    head: { text: "That's the game" },
    say: opts.habit
      ? pick('habit', [
          `One thing to work on: ${opts.habit.replace(/\.$/, '').toLowerCase()}.`,
          `Next, work on this: ${opts.habit.replace(/\.$/, '').toLowerCase()}.`,
        ])
      : pick('end', ['That covers the big moments.', "That's everything worth a look.", 'Those were the moments that mattered.']),
  });
  for (const st of steps) st.say = cap(st.say.trim());
  const start =
    opts.from === undefined
      ? 0
      : Math.max(
          0,
          steps.findIndex((s) => s.moment !== undefined && moments[s.moment].ply === opts.from),
        );
  return { steps, moments: moments.map((m) => ({ ply: m.ply, cls: m.classification })), start };
}

/** What the voice says for a card: its heading, then its note, with moves in words. */
export function voiceLine(s: Step): string {
  const head =
    s.kind === 'move' && s.head?.text ? `${s.head.text.replace(' · ', ', ')}. ` : s.kind === 'better' && s.head?.sub ? `${s.head.sub}. ` : '';
  return sayable(`${head}${s.say}`);
}

/** Every line the coach will say (to prepare the voice ahead of time). */
export const scriptLines = (s: Script) => s.steps.map(voiceLine).filter(Boolean);

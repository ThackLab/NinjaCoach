// A mistake taught step by step, the way a coach would at the board: what
// your move allowed, what the better move does and why it works (who attacks
// and who guards what, the threat it makes, what it stops), how it plays out,
// then your turn to find the follow-up, and the rule to take away.
//
// Everything is worked out from the engine's lines and the board itself, so
// each step can point at the pieces it talks about.
import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';
import { PIECE_NAME, PIECE_VALUE, materialBalance, other, playUci } from '../chess/utils';
import { TACTICAL, describeMaterial, flipTurn, hangingPieces, lineMaterial, moveMotifs, see, type Motif } from '../chess/tactics';
import type { Score } from '../engine/uci';
import { type Phrases, type Picker, lineEnd, pickerFor, swing } from './words';
import { expectedFor } from '../review/winprob';
import { captionMove, outcomeOf } from './story';

export type Tone = 'good' | 'bad' | 'info';

export interface TeachArrow {
  from: Square;
  to: Square;
  tone: Tone;
}

export interface TeachMove {
  uci: string;
  san: string;
  caption: string;
  mine: boolean;
}

export interface TeachQuiz {
  /** The move that answers it (UCI). */
  answer: string;
  answerSan: string;
  /** What to find: "Find the move that wins material." */
  goal: string;
  /** A nudge after a wrong try. */
  hint: string;
  /** Said once it's found. */
  done: string;
  /** Captures on this square that keep the piece safe count as right too (another way to win the same thing). */
  target?: Square;
  mate?: boolean;
}

export interface TeachStep {
  kind: 'mistake' | 'idea' | 'line' | 'quiz' | 'rule';
  title: string;
  text: string;
  /** Where the board starts for this step. */
  from: string;
  /** Moves played on the board from there, one after another. */
  moves: TeachMove[];
  arrows: TeachArrow[];
  marks: { square: Square; tone: Tone }[];
  quiz?: TeachQuiz;
}

export interface Lesson {
  steps: TeachStep[];
  /** What the steps found, for choosing the rule (and for tests). */
  tags: string[];
}

export interface TeachLine {
  /** UCI moves from the position. */
  pv: string[];
  score?: Score;
}

export interface TeachInput {
  /** The position before your move. */
  fen: string;
  you: Color;
  /** What you played (UCI). */
  played: string;
  /** The engine's best line from `fen`. */
  best: TeachLine;
  /** The engine's best line after your move (their answer first). */
  reply?: TeachLine;
  /** The general lesson for this kind of mistake, used when nothing more specific is found. */
  fallbackRule?: string;
  /** Wordings already used nearby (a game's notes), so this lesson words things differently. */
  p?: Phrases;
}

// ------------------------------------------------------------------ words

const name = (t: PieceSymbol) => PIECE_NAME[t];
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
const NUM = ['none', 'one', 'two', 'three', 'four', 'five', 'six'];
const num = (n: number) => NUM[n] ?? String(n);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const value = (t: PieceSymbol) => (t === 'k' ? 100 : PIECE_VALUE[t]);
const join = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** "your knight on c2 and bishop on g7" */
function pieces(chess: Chess, squares: Square[], owner: 'your' | 'their'): string {
  const parts = squares.map((s) => {
    const p = chess.get(s);
    return p ? `${name(p.type)} on ${s}` : s;
  });
  return parts.length ? `${owner} ${join(parts)}` : '';
}

function cheapest(chess: Chess, squares: Square[]): Square | undefined {
  return [...squares].sort((a, b) => value(chess.get(a)!.type) - value(chess.get(b)!.type))[0];
}

/** Plays one move (UCI) on a copy of `fen`; null when it isn't legal there. */
function moveOn(fen: string, uci: string): Move | null {
  return playUci(new Chess(fen), uci);
}

function after(fen: string, moves: string[]): Chess | null {
  const c = new Chess(fen);
  for (const u of moves) if (!playUci(c, u)) return null;
  return c;
}

function isMateFor(s: Score | undefined, c: Color) {
  return !!s && s.type === 'mate' && (c === 'w' ? s.value > 0 : s.value < 0);
}
function isMateAgainst(s: Score | undefined, c: Color) {
  return !!s && s.type === 'mate' && (c === 'w' ? s.value < 0 : s.value > 0);
}

/**
 * The captures on `sq` in the order a sensible exchange goes (each side with its
 * cheapest piece), as long as it pays for whoever starts it. Played on a copy.
 */
function exchangeLine(start: Chess, sq: Square, prefer?: Square, maxPlies = 4): Move[] {
  const c = new Chess(start.fen());
  const out: Move[] = [];
  for (let i = 0; i < maxPlies; i++) {
    const caps = c.moves({ verbose: true }).filter((m) => m.to === sq && m.captured);
    if (!caps.length) break;
    // Cheapest first; between equals, the piece the engine takes with.
    caps.sort((a, b) => value(a.piece) - value(b.piece) || Number(b.from === prefer) - Number(a.from === prefer));
    out.push(c.move(caps[0]));
  }
  // Stop on a capture by the side that started (so the line ends with them having won it).
  if (out.length % 2 === 0 && out.length > 1) out.pop();
  return out;
}

/** The squares of `by`'s pieces that attack `sq` in this position. */
const attackers = (chess: Chess, sq: Square, by: Color) => chess.attackers(sq, by);

// ------------------------------------------------------------------ step 1: what your move did

interface Finding {
  text: string;
  arrows: TeachArrow[];
  marks: { square: Square; tone: Tone }[];
  tag: string;
}

function whatItAllowed(fen: string, you: Color, played: Move, reply: TeachLine | undefined, pick: Picker): Finding | null {
  const them = other(you);
  const a = after(fen, [played.from + played.to + (played.promotion ?? '')])!;
  const replyMove = reply?.pv[0] ? moveOn(a.fen(), reply.pv[0]) : null;
  const replyArrow: TeachArrow[] = replyMove ? [{ from: replyMove.from, to: replyMove.to, tone: 'bad' }] : [];

  // Walks into mate.
  if (isMateAgainst(reply?.score, you) && replyMove) {
    const n = Math.abs(reply!.score!.value);
    return {
      text:
        n === 1
          ? pick('mateNow', [`It lets them mate you at once: ${replyMove.san}.`, `${replyMove.san} is mate in reply.`])
          : pick('mateIn', [
              `It walks into a forced mate in ${n}, starting with ${replyMove.san}.`,
              `${replyMove.san} starts a forced mate in ${n}.`,
            ]),
      arrows: replyArrow,
      marks: [],
      tag: 'allowsMate',
    };
  }

  // The piece you moved can be taken.
  // The piece you moved can be taken (for a capture: when what you lose is worth more than what you took).
  const hit = attackers(a, played.to, them);
  const took = played.captured ? PIECE_VALUE[played.captured] : 0;
  if (hit.length && played.piece !== 'k' && see(a, played.to) - took >= 1) {
    const by = cheapest(a, hit)!;
    const guards = attackers(a, played.to, you);
    const piece = name(played.piece);
    const byName = `their ${name(a.get(by)!.type)} on ${by}`;
    const text = played.captured
      ? `You take the ${name(played.captured)}, but ${byName} takes your ${piece} back, and a ${piece} is worth more than a ${name(played.captured)}.`
      : !guards.length
        ? pick('hangs', [
            `Your ${piece} on ${played.to} can be taken by ${byName}, and nothing of yours guards it.`,
            `On ${played.to} your ${piece} is loose: ${byName} can simply take it.`,
            `Nothing guards your ${piece} on ${played.to}, and ${byName} can take it.`,
          ])
        : value(a.get(by)!.type) < value(played.piece)
          ? `Your ${piece} on ${played.to} can be taken by ${byName}. You can take back, but a ${name(a.get(by)!.type)} for a ${piece} is a bad trade for you.`
          : `Your ${piece} on ${played.to} is attacked ${times(hit.length)} and guarded only ${times(guards.length)}, so they win it.`;
    return { text, arrows: [{ from: by, to: played.to, tone: 'bad' }], marks: [{ square: played.to, tone: 'bad' }], tag: 'hangsMoved' };
  }

  const before = new Chess(fen);
  const wasLoose = new Set(hangingPieces(before, you).map((h) => h.square));

  // A piece of yours was already under attack, and the move left it there.
  if (replyMove?.captured && wasLoose.has(replyMove.to) && replyMove.to !== played.to) {
    const by = cheapest(before, attackers(before, replyMove.to, them));
    const piece = name(replyMove.captured);
    return {
      text: pick('ignored', [
        `Your ${piece} on ${replyMove.to} was already under attack${by ? ` from their ${name(before.get(by)!.type)} on ${by}` : ''}, and ${played.san} does nothing about it: ${replyMove.san} takes it.`,
        `${played.san} ignores the attack on your ${piece} on ${replyMove.to}${by ? ` (their ${name(before.get(by)!.type)} on ${by} was hitting it)` : ''}, so ${replyMove.san} takes it.`,
      ]),
      arrows: replyArrow,
      marks: [{ square: replyMove.to, tone: 'bad' }],
      tag: 'ignoredThreat',
    };
  }

  // It leaves another piece of yours loose.
  const loose = hangingPieces(a, you).filter((h) => !wasLoose.has(h.square) && h.square !== played.to)[0];
  if (loose) {
    const by = cheapest(a, attackers(a, loose.square, them));
    const wasGuarding = attackers(before, loose.square, you).includes(played.from);
    if (by) {
      return {
        text: pick('leaves', [
          `It leaves your ${name(loose.type)} on ${loose.square} ${loose.undefended ? 'unguarded' : 'short of guards'}${wasGuarding ? ` (your ${name(played.piece)} was guarding it)` : ''}, and their ${name(a.get(by)!.type)} on ${by} can take it.`,
          `Now your ${name(loose.type)} on ${loose.square} is ${loose.undefended ? 'unguarded' : 'short of guards'}${wasGuarding ? ` (your ${name(played.piece)} was its guard)` : ''}, and their ${name(a.get(by)!.type)} on ${by} can take it.`,
        ]),
        arrows: [{ from: by, to: loose.square, tone: 'bad' }],
        marks: [{ square: loose.square, tone: 'bad' }],
        tag: 'leavesHanging',
      };
    }
  }

  if (!reply?.pv.length || !replyMove) return null;
  const motifs = moveMotifs(a.fen(), reply.pv[0], played.captured ? played.to : undefined, reply.pv.slice(1));
  const mat = lineMaterial(fen, [played.from + played.to + (played.promotion ?? ''), ...reply.pv], you, 11);
  const lose = mat.delta <= -1 ? describeMaterial(-mat.delta, mat.lostPieces, mat.wonPieces) : '';
  // A fork or pin is only why it's bad if the engine's line really costs you something (or threatens mate).
  const tactic = motifs.find((m) => TACTICAL.includes(m.kind) && (lose || m.kind === 'threatensMate'));
  if (tactic) {
    return {
      text: `${pick('allows', ['It allows', 'It lets them play', 'It gives them'])} ${replyMove.san}, which ${tactic.text}.${lose ? ` You lose ${lose}.` : ''}${tacticWhy(tactic, true)}`,
      arrows: [...replyArrow, ...motifArrows(tactic, replyMove.to, 'bad')],
      marks: [],
      tag: `allows:${tactic.kind}`,
    };
  }
  if (lose) {
    const { caption } = captionMove(a.fen(), reply.pv[0], you, undefined, reply.pv.slice(1));
    return {
      text: pick('costs', [
        `They answer ${replyMove.san} (${lower(caption).replace(/\.$/, '')}), and in the end it costs you ${lose}.`,
        `After ${replyMove.san} (${lower(caption).replace(/\.$/, '')}) you're losing ${lose}.`,
        `${replyMove.san} is their reply (${lower(caption).replace(/\.$/, '')}), and it costs you ${lose}.`,
      ]),
      arrows: replyArrow,
      marks: [],
      tag: 'losesMaterial',
    };
  }
  return null;
}

/** Arrows for a tactic: from the piece that does it to what it hits. */
function motifArrows(m: Motif, movedTo: Square, tone: Tone): TeachArrow[] {
  const sq = m.squares ?? [];
  if (m.kind === 'discovered' || m.kind === 'discoveredCheck') return sq.length >= 2 ? [{ from: sq[0], to: sq[1], tone }] : [];
  return sq.slice(1).map((s) => ({ from: movedTo, to: s, tone }));
}

/** Why a tactic works, in a sentence (from the side using it, or `against` you). */
function tacticWhy(m: Motif, against = false): string {
  const who = against ? 'you' : 'they';
  switch (m.kind) {
    case 'fork':
      return ` ${cap(who)} can only move one of them, so the other falls.`;
    case 'pin':
      return ` The pinned piece can't move without exposing what's behind it.`;
    case 'skewer':
      return ` When the front piece moves, the one behind it is taken.`;
    case 'discovered':
    case 'discoveredCheck':
      return ` Moving one piece opens a line for another, so two things are hit at once.`;
    default:
      return '';
  }
}

/** What the piece you moved was doing where it stood, when that mattered. */
function whatItWasDoing(fen: string, you: Color, played: Move, best: TeachLine): string {
  const before = new Chess(fen);
  const them = other(you);
  // Targets it hit there that the better line goes on to win.
  const won = new Set<string>();
  const c = new Chess(fen);
  best.pv.slice(0, 8).forEach((u, i) => {
    const m = playUci(c, u);
    if (m?.captured && i % 2 === 0) won.add(m.to);
  });
  const target = [...won].find((sq) => {
    const p = before.get(sq as Square);
    return p && p.color === them && attackers(before, sq as Square, you).includes(played.from);
  }) as Square | undefined;
  if (!target) return '';
  const flipped = flipTurn(before);
  const safe = flipped ? see(flipped, played.from) === 0 : false;
  const guards = attackers(before, played.from, you);
  const what = `the ${name(before.get(target)!.type)} on ${target}`;
  if (safe)
    return ` On ${played.from} it was safe${guards.length ? ` (${pieces(before, guards, 'your')} guarded it)` : ''}, and it was hitting ${what}.`;
  return ` It did need to move, but on ${played.from} it was hitting ${what}.`;
}

// ------------------------------------------------------------------ step 2: what the better move does

function whatBestDoes(fen: string, you: Color, best: TeachLine, epBest: number | null, p?: Phrases): Finding & { extra?: string; target?: Square } {
  const them = other(you);
  const before = new Chess(fen);
  const b = after(fen, best.pv.slice(0, 1))!;
  const bm = moveOn(fen, best.pv[0])!;
  const san = bm.san;
  const moveArrow: TeachArrow = { from: bm.from, to: bm.to, tone: 'good' };
  const pick = pickerFor(p, `${fen}|${best.pv[0]}`);
  const extras = secondaryIdeas(fen, you, bm, b);
  const also = extras[0] ? `It also ${extras[0]}.` : undefined;

  if (b.isCheckmate())
    return { text: `${san} is checkmate: the king is in check and has nowhere to go.`, arrows: [moveArrow], marks: [], tag: 'mate' };
  if (isMateFor(best.score, you)) {
    const n = Math.abs(best.score!.value);
    return {
      text:
        n <= 1
          ? `${san} sets up mate next move, and they can't stop it.`
          : n <= 3
            ? `${san} starts a forced mate in ${n}. Whatever they answer, the king runs out of squares.`
            : `${san} starts a forced mate in ${n}. It takes a while, but there's no way out for the king.`,
      arrows: [moveArrow],
      marks: [],
      tag: 'mate',
    };
  }

  // Takes something it can keep.
  if (bm.captured) {
    const back = see(b, bm.to);
    const net = value(bm.captured) - back;
    const mat = lineMaterial(fen, best.pv, you, 10);
    // Free (or a winning trade) only if the engine's line keeps it: not when it's won back a few moves on.
    if ((back === 0 && mat.delta >= value(bm.captured) - 1) || (back > 0 && net >= 1 && mat.delta >= 1)) {
      const what = describeMaterial(mat.delta, mat.wonPieces, mat.lostPieces);
      const end =
        mat.delta >= 1 ? ` ${pick('capEnd', [`In the end you're ${what} up.`, `You come out ${what} up.`, `That leaves you ${what} up.`])}` : '';
      const guards = attackers(before, bm.to, them);
      const text =
        back === 0
          ? `${san} takes the ${name(bm.captured)} on ${bm.to}, and it's free: ${guards.length ? 'whatever takes back gets taken' : 'nothing of theirs guards it'}.${end}`
          : `${san} takes the ${name(bm.captured)} on ${bm.to}. They can take back, but you come out ahead on the trade.${end}`;
      return { text, arrows: [moveArrow], marks: [{ square: bm.to, tone: 'good' }], tag: 'capture', extra: also };
    }
  }

  // Gives up more than it takes: a sacrifice by capture.
  if (bm.captured && value(bm.piece) > value(bm.captured) && see(b, bm.to) > 0) {
    const end = outcomeOf(fen, best.pv.slice(0, 12), you, best.score, p);
    return {
      text: `${san} gives up your ${name(bm.piece)} for the ${name(bm.captured)} on ${bm.to}. ${end}`,
      arrows: [moveArrow],
      marks: [{ square: bm.to, tone: 'info' }],
      tag: 'sacrifice',
    };
  }

  // A tactic: fork, pin, skewer, discovered attack, mate threat.
  const motifs = moveMotifs(fen, best.pv[0], undefined, best.pv.slice(1));
  const tactic = motifs.find((m) => TACTICAL.includes(m.kind));
  if (tactic) {
    const hits = motifArrows(tactic, bm.to, 'good');
    // "...so the other falls" only when the engine's line really wins something.
    const wins = lineMaterial(fen, best.pv, you, 10).delta >= 1;
    return {
      text: `${san} ${tactic.text}.${tactic.kind === 'threatensMate' ? ' They have to stop that, so you get time for your next idea.' : wins ? tacticWhy(tactic) : ''}`,
      arrows: [moveArrow, ...hits],
      marks: hits.map((h) => ({ square: h.to, tone: 'info' as Tone })),
      tag: `tactic:${tactic.kind}`,
      extra: also,
    };
  }

  // It puts the piece where it can be taken: the least bad move, or an offer they'd regret taking.
  const takers = bm.piece === 'k' || bm.captured ? [] : attackers(b, bm.to, them);
  if (takers.length && see(b, bm.to) > 0) {
    const by = cheapest(b, takers)!;
    const byName = `their ${name(b.get(by)!.type)} on ${by}`;
    const piece = name(bm.piece);
    const arrows: TeachArrow[] = [moveArrow, { from: by, to: bm.to, tone: 'bad' }];
    if (epBest !== null && epBest < 0.43)
      return { text: `${san} lets ${byName} take your ${piece}, but every other move loses more.`, arrows, marks: [], tag: 'damage' };
    const taken = best.pv[1]?.slice(2, 4) === bm.to;
    const end = lower(outcomeOf(fen, best.pv.slice(0, 12), you, best.score, p));
    return {
      text: taken
        ? `${san} offers your ${piece} to ${byName}. Taking it costs them more: ${end}`
        : `${san} puts your ${piece} where ${byName} can reach it, but taking it would cost them more.`,
      arrows,
      marks: [],
      tag: 'sacrifice',
    };
  }

  // Ganging up on something: more attackers than guards (a threat they now have to answer).
  const pile = pileUp(before, b, you, bm.to, best.pv, pick);
  if (pile) return { ...pile, arrows: [moveArrow, ...pile.arrows], extra: also };

  if (bm.isKingsideCastle() || bm.isQueensideCastle())
    return {
      text: `${san} castles: your king gets tucked away behind its pawns, and your rook comes towards the middle.`,
      arrows: [moveArrow],
      marks: [],
      tag: 'castle',
    };

  // Nothing sharp: say what it's for, from its other jobs or the engine's next move.
  if (extras.length) {
    return {
      text: `${san} ${b.inCheck() ? 'gives check and ' : ''}${extras[0]}.`,
      arrows: [moveArrow],
      marks: [],
      tag: 'quiet',
      extra: extras[1] ? `It also ${extras[1]}.` : undefined,
    };
  }
  const next = best.pv[2];
  if (next) {
    const pos = after(fen, best.pv.slice(0, 2));
    if (pos) {
      const { caption, san: nextSan } = captionMove(pos.fen(), next, you, undefined, best.pv.slice(3));
      return {
        text: `${san} ${b.inCheck() ? 'gives check and ' : ''}prepares ${nextSan} next (${lower(caption).replace(/\.$/, '')}).`,
        arrows: [moveArrow],
        marks: [],
        tag: 'quiet',
      };
    }
  }
  return { text: `${san} is Stockfish's choice here.`, arrows: [moveArrow], marks: [], tag: 'quiet' };
}

/** A target the move gangs up on: the most valuable thing you now threaten to win that you couldn't before. */
function pileUp(before: Chess, b: Chess, you: Color, moved: Square, pv: string[], pick: Picker): (Finding & { target: Square }) | null {
  const them = other(you);
  const us = flipTurn(b);
  if (!us) return null;
  let bestSq: Square | null = null;
  let bestGain = 0;
  for (const row of b.board()) {
    for (const p of row) {
      if (!p || p.color !== them || p.type === 'k') continue;
      const gain = see(us, p.square);
      if (gain < 1) continue;
      const already = before.get(p.square)?.color === them ? see(before, p.square) : 0;
      if (gain > already && gain > bestGain) {
        bestGain = gain;
        bestSq = p.square;
      }
    }
  }
  if (!bestSq) return null;
  const target = b.get(bestSq)!;
  // The piece that just arrived last: "your knight on c2 and bishop on g7".
  const att = attackers(b, bestSq, you).sort((x, y) => Number(x === moved) - Number(y === moved));
  const def = attackers(b, bestSq, them);
  const what = `the ${name(target.type)} on ${bestSq}`;
  const cheap = cheapest(b, att)!;
  const kicker = b.get(cheap)!.type;
  let text: string;
  if (def.length && value(kicker) < value(target.type)) {
    // A cheaper piece hitting a dearer one: guards don't help, it has to move.
    text = `Now your ${name(kicker)} on ${cheap} attacks ${what}. A ${name(target.type)} is worth more than a ${name(kicker)}, so guarding it doesn't help: it has to move, or you win it.`;
  } else {
    const yours = pieces(b, att, 'your');
    const theirs = pieces(b, def, 'their');
    if (!def.length)
      text = pick('loose', [
        `Now ${what} is attacked by ${yours}, and nothing guards it. You're threatening to take it for free.`,
        `That hits ${what} with ${yours}, and nothing of theirs guards it: it's free unless they act.`,
        `${cap(what)} is now under attack from ${yours}, with no guard. It drops unless they do something.`,
      ]);
    else {
      const count =
        att.length > def.length
          ? pick('count', [
              `Now ${what} is attacked ${times(att.length)} (${yours}) and guarded only ${times(def.length)} (${theirs}).`,
              `That's ${num(att.length)} attackers on ${what} (${yours}) against ${num(def.length)} guard${def.length === 1 ? '' : 's'} (${theirs}).`,
            ])
          : `Now ${what} is attacked ${times(att.length)} (${yours}) and guarded ${times(def.length)} (${theirs}).`;
      const threat =
        att.length > def.length
          ? pick('threat', [
              `${cap(num(att.length))} against ${num(def.length)}: you're threatening to win it.`,
              `More attackers than guards, so it falls unless they do something.`,
              `They're a guard short, so you're set to win it.`,
            ])
          : pick('trades', [
              `The trades there come out in your favour, so you're threatening to win it.`,
              `Every trade there favours you, so it's under real threat.`,
            ]);
      text = `${count} ${threat}`;
    }
  }
  const takeWith = pv.find((u, i) => i % 2 === 0 && i > 0 && u.slice(2, 4) === bestSq)?.slice(0, 2) as Square | undefined;
  const seq = exchangeLine(us, bestSq, takeWith);
  const check = (m: Move) => (m.san.endsWith('+') ? ' with check' : '');
  if (seq.length >= 3 && value(kicker) >= value(target.type))
    text += ` (${seq[0].san}, and if their ${name(seq[1].piece)} takes back, ${seq[2].san} wins it${check(seq[2])}.)`;
  else if (seq.length === 1 && check(seq[0])) text += ` (${seq[0].san} even comes with check.)`;
  return {
    text,
    arrows: [...att.map((s) => ({ from: s, to: bestSq!, tone: 'good' as Tone })), ...def.map((s) => ({ from: s, to: bestSq!, tone: 'bad' as Tone }))],
    marks: [{ square: bestSq, tone: 'info' }],
    tag: def.length ? 'pileUp' : 'attacksLoose',
    target: bestSq,
  };
}

/** The other jobs the move does, as sentences: saves a piece, stops a threat, opens castling, develops. */
function secondaryIdeas(fen: string, you: Color, bm: Move, b: Chess): string[] {
  const before = new Chess(fen);
  const them = other(you);
  const out: string[] = [];
  const looseBefore = hangingPieces(before, you);
  const looseAfter = new Set(hangingPieces(b, you).map((h) => h.square));
  const escaped = looseBefore.find((h) => h.square === bm.from);
  if (escaped && !looseAfter.has(bm.to)) {
    const by = cheapest(before, attackers(before, bm.from, them));
    out.push(`gets your ${name(bm.piece)} out of danger${by ? ` (their ${name(before.get(by)!.type)} on ${by} was hitting it)` : ''}`);
  } else {
    const saved = looseBefore.find((h) => h.square !== bm.from && !looseAfter.has(h.square));
    if (saved && !bm.captured) out.push(`guards your ${name(saved.type)} on ${saved.square}, which was under attack`);
  }
  // Their mate threat, gone.
  const theirs = flipTurn(before);
  const mateBefore = theirs?.moves().find((s) => s.endsWith('#'));
  if (mateBefore && !b.moves().some((s) => s.endsWith('#'))) out.push(`stops their threat of ${mateBefore}`);
  // The way to castle, cleared.
  const rights = before.getCastlingRights(you);
  const rank = you === 'w' ? '1' : '8';
  const clear = (c: Chess, files: string) => [...files].every((f) => !c.get(`${f}${rank}` as Square));
  const opens = (rights.k && !clear(before, 'fg') && clear(b, 'fg')) || (rights.q && !clear(before, 'bcd') && clear(b, 'bcd'));
  if (opens && bm.piece !== 'k') out.push('clears the way for you to castle');
  else if ((bm.piece === 'n' || bm.piece === 'b') && bm.from[1] === rank && !out.length) out.push('brings another piece into the game');
  return out;
}

// ------------------------------------------------------------------ steps 3 and 4: the line and your turn

/** The move in the line for you to find: your first move after the better one that wins something, mates or springs a tactic. */
type QuizWhy = 'mate' | 'win' | 'tactic';

function quizPly(fen: string, pv: string[]): { q: number; why: QuizWhy } | null {
  const c = new Chess(fen);
  const you = c.turn();
  const start = materialBalance(c, you);
  let found: { q: number; why: QuizWhy } | null = null;
  for (let i = 0; i < Math.min(pv.length, 7); i++) {
    const pos = c.fen();
    const was = materialBalance(c, you);
    const m = playUci(c, pv[i]);
    if (!m) break;
    if (i < 2 || i % 2 === 1) continue;
    if (c.isCheckmate()) return { q: i, why: 'mate' };
    // A capture that leaves you ahead of where you started, and that they can't simply win back.
    if (m.captured) {
      const back = see(c, m.to);
      const now = materialBalance(c, you);
      // ...and the rest of the engine's line keeps it (not won back a few moves later).
      const keeps = lineMaterial(pos, pv.slice(i), you, 10).delta >= 1;
      if (now - start >= 1 && now > was && keeps && (back === 0 || value(m.captured) - back >= 1)) return { q: i, why: 'win' };
    }
    if (found === null && moveMotifs(pos, pv[i]).some((t) => TACTICAL.includes(t.kind))) found = { q: i, why: 'tactic' };
  }
  // Nothing concrete to find: no quiz (a quiet engine move is no fair test).
  return found;
}

function quizFor(fen: string, you: Color, pv: string[], q: number, why: QuizWhy, score: Score | undefined): TeachQuiz {
  const pos = after(fen, pv.slice(0, q))!;
  const m = moveOn(pos.fen(), pv[q])!;
  const res = after(pos.fen(), [pv[q]])!;
  const tactic = moveMotifs(pos.fen(), pv[q], undefined, pv.slice(q + 1)).find((t) => TACTICAL.includes(t.kind));
  const { caption } = captionMove(pos.fen(), pv[q], you, undefined, pv.slice(q + 1));
  const end = outcomeOf(fen, pv.slice(0, 12), you, score);
  const done = `${m.san}! ${caption} ${end}`;
  if (why === 'mate' || res.isCheckmate())
    return { answer: pv[q], answerSan: m.san, goal: 'Your move. Find the checkmate.', hint: 'Look at every check you have.', done, mate: true };
  if (why === 'win' && m.captured) {
    const what = `the ${name(m.captured)} on ${m.to}`;
    const guards = attackers(pos, m.to, other(you));
    return {
      answer: pv[q],
      answerSan: m.san,
      goal: 'Your move. Cash in: find the move that wins material.',
      hint: `Look at ${what}. ${guards.length ? `What guards it, and what attacks it?` : 'What guards it now?'}`,
      done,
      target: m.to,
    };
  }
  if (tactic) {
    const kind = tactic.kind === 'discoveredCheck' ? 'discovered check' : tactic.kind === 'threatensMate' ? 'mate threat' : tactic.kind;
    return {
      answer: pv[q],
      answerSan: m.san,
      goal: `Your move. Find the ${kind === 'discovered' ? 'discovered attack' : kind}.`,
      hint: `Use your ${name(m.piece)}.`,
      done,
    };
  }
  return { answer: pv[q], answerSan: m.san, goal: "Your move. Find Stockfish's follow-up.", hint: `Use your ${name(m.piece)}.`, done };
}

/** Whether a move answers the quiz: the move itself, any mate when a mate is wanted, or winning the same thing another safe way. */
export function quizAccepts(fen: string, quiz: TeachQuiz, uci: string): boolean {
  if (uci === quiz.answer) return true;
  const c = new Chess(fen);
  const m = playUci(c, uci);
  if (!m) return false;
  if (quiz.mate) return c.isCheckmate();
  if (quiz.target && m.to === quiz.target && m.captured) return see(c, m.to) === 0 || value(m.captured) - see(c, m.to) >= 1;
  return false;
}

// ------------------------------------------------------------------ step 5: the rule

const RULES: Record<string, string> = {
  hangsMoved: 'Before you move a piece, check what of theirs can take it on its new square.',
  ignoredThreat: 'When they attack one of your pieces, deal with it first: move it, guard it, or hit back with something bigger.',
  leavesHanging: 'Before you move a piece, ask what it was guarding.',
  allowsMate: 'Before every move, look at every check they could give you.',
  'allows:fork': 'Watch the squares where one of their pieces could hit two of yours.',
  'allows:pin': 'Keep your valuable pieces off the lines their bishops, rooks and queen can reach.',
  'allows:skewer': 'Keep your king and queen off the same line.',
  'allows:discovered': 'When one of their pieces blocks a line to yours, expect it to move with a threat.',
  losesMaterial: 'Before you move, look at their checks, captures and threats in reply.',
  pileUp: 'Count attackers and defenders. Hit something more times than it is guarded, and it falls.',
  attacksLoose: 'Look for pieces of theirs that nothing guards. Loose pieces drop off.',
  capture: 'Before every move, look for anything of theirs you can take for free.',
  mate: 'Look at every check first, even the ones that give something up.',
  'tactic:fork': 'Look for squares where one of your pieces hits two of theirs.',
  'tactic:pin': 'Pinned pieces cannot run. Pile up on them.',
  'tactic:skewer': 'When their king or queen stands in front of another piece on a line, look for a skewer.',
  'tactic:discovered': 'When one of your pieces blocks another, moving it can hit two things at once.',
  'tactic:discoveredCheck': 'When one of your pieces blocks a check, moving it can hit two things at once.',
  'tactic:threatensMate': 'A mate threat forces them to answer it. Use the time it gives you.',
};

// ------------------------------------------------------------------ the lesson

export function teachMoment(input: TeachInput): Lesson | null {
  const { fen, you, best } = input;
  if (!best.pv.length) return null;
  const start = new Chess(fen);
  const played = moveOn(fen, input.played);
  const bestMove = moveOn(fen, best.pv[0]);
  if (!played || !bestMove) return null;
  const steps: TeachStep[] = [];
  const tags: string[] = [];
  const epBest = best.score ? expectedFor(best.score, you) : null;
  const epAfter = input.reply?.score ? expectedFor(input.reply.score, you) : null;
  const say = pickerFor(input.p, `${fen}|${input.played}`);

  // 1. What your move did.
  if (input.played !== best.pv[0]) {
    const found = whatItAllowed(fen, you, played, input.reply, say);
    const was = whatItWasDoing(fen, you, played, best);
    let text = found?.text ?? '';
    if (!found && input.reply?.pv.length) {
      const pos = after(fen, [input.played]);
      const retake = played.captured ? played.to : undefined;
      const motif = pos ? moveMotifs(pos.fen(), input.reply.pv[0], retake, input.reply.pv.slice(1))[0] : undefined;
      // Only when their answer does something nameable ("their rook goes to b1" teaches nothing).
      if (pos && motif && !['develops', 'centre'].includes(motif.kind)) {
        const r = captionMove(pos.fen(), input.reply.pv[0], you, retake, input.reply.pv.slice(1));
        text = say('answer', [
          `They answer ${r.san}: ${lower(r.caption)}`,
          `Their reply is ${r.san}: ${lower(r.caption)}`,
          `${r.san} is the reply: ${lower(r.caption)}`,
        ]);
      }
    }
    if (!text)
      text = say('quietSlip', [
        `Nothing drops at once, but ${bestMove.san} was stronger.`,
        `No piece is lost, but ${bestMove.san} kept more.`,
        `It's not a blunder you can point at: ${bestMove.san} was simply better.`,
      ]);
    // How the game changed, unless a concrete loss was named and the verdict barely moved.
    text += was;
    const shift = epBest !== null && epAfter !== null && found?.tag !== 'allowsMate' ? swing(epBest, epAfter, say, !found) : '';
    if (shift) text += ` ${shift}`;
    if (found) tags.push(found.tag);
    steps.push({
      kind: 'mistake',
      title: `What ${played.san} did`,
      text: text.trim() || `${played.san} lets your advantage slip.`,
      from: fen,
      moves: [{ uci: input.played, san: played.san, caption: '', mine: true }],
      arrows: found?.arrows ?? [],
      marks: found?.marks ?? [],
    });
  }

  // 2. What the better move does.
  const idea = whatBestDoes(fen, you, best, epBest, input.p);
  tags.push(idea.tag);
  // What it comes to, when the line wins material and the idea didn't say so; else, for a quiet move, what it keeps.
  // (Not when the engine calls it level: then the count is only where the line stops, mid-trade.)
  const gain = lineMaterial(fen, best.pv, you, 10);
  const won = gain.delta >= 1 && !['capture', 'mate', 'sacrifice', 'damage'].includes(idea.tag) && (epBest ?? 0) >= 0.57;
  const keep = won
    ? ` ${lineEnd({ mate: null, delta: gain.delta, what: describeMaterial(gain.delta, gain.wonPieces, gain.lostPieces), ep: epBest }, say)}`
    : idea.tag !== 'quiet' || epBest === null
      ? ''
      : ` ${
          epBest >= 0.57
            ? say('keepEdge', ['It keeps your edge.', 'You stay on top.', 'Your advantage stays.'])
            : epBest > 0.43
              ? say('keepLevel', ['It keeps the game level.', 'The balance holds.'])
              : say('keepFight', ['It keeps you in the fight.', 'It limits the damage.'])
        }`;
  steps.push({
    kind: 'idea',
    title: `Why ${bestMove.san} is better`,
    text: `${idea.text}${idea.extra ? ` ${idea.extra}` : ''}${keep}`,
    from: fen,
    moves: [{ uci: best.pv[0], san: bestMove.san, caption: '', mine: true }],
    arrows: idea.arrows,
    marks: idea.marks,
  });

  // 3 and 4. How it plays out, then your turn.
  const pick = quizPly(fen, best.pv);
  const q = pick?.q ?? null;
  const shown = best.pv.slice(1, q ?? Math.min(best.pv.length, 6));
  const b = after(fen, best.pv.slice(0, 1))!;
  if (shown.length) {
    const c = new Chess(b.fen());
    let lastCap: string | undefined = bestMove.captured ? bestMove.to : undefined;
    const moves: TeachMove[] = [];
    for (const [i, u] of shown.entries()) {
      const pos = c.fen();
      const mine = c.turn() === you;
      const { caption, san } = captionMove(pos, u, you, lastCap, best.pv.slice(i + 2));
      const m = playUci(c, u);
      if (!m) break;
      lastCap = m.captured ? m.to : undefined;
      moves.push({ uci: u, san, caption, mine });
    }
    steps.push({
      kind: 'line',
      title: 'How it plays out',
      text:
        q !== null
          ? "Here's how it goes. Watch what each move does, then it's your turn."
          : `Here's how it goes. ${outcomeOf(fen, best.pv.slice(0, 12), you, best.score, input.p)}`,
      from: b.fen(),
      moves,
      arrows: [],
      marks: [],
    });
  }
  if (q !== null) {
    const quiz = quizFor(fen, you, best.pv, q, pick!.why, best.score);
    const pos = after(fen, best.pv.slice(0, q))!;
    steps.push({ kind: 'quiz', title: 'Your turn', text: quiz.goal, from: pos.fen(), moves: [], arrows: [], marks: [], quiz });
  }

  // 5. The rule to take away: one for the mistake, one for the idea.
  const rules = [...new Set(tags.map((t) => RULES[t]).filter(Boolean))].slice(0, 2);
  if (!rules.length && input.fallbackRule) rules.push(input.fallbackRule);
  if (rules.length) {
    const end = q !== null ? after(fen, best.pv.slice(0, q + 1)) : after(fen, best.pv.slice(0, 1 + shown.length));
    steps.push({ kind: 'rule', title: 'Remember', text: rules.join(' '), from: (end ?? start).fen(), moves: [], arrows: [], marks: [] });
  }
  return { steps, tags };
}

/**
 * Why a good move of yours works (a brilliant or great one), worded like the
 * lessons: what it attacks, wins or threatens, with arrows for the board.
 */
export function explainGood(
  fen: string,
  you: Color,
  line: TeachLine,
  p?: Phrases,
): { text: string; arrows: TeachArrow[]; marks: { square: Square; tone: Tone }[]; tag: string } | null {
  if (!line.pv.length || !moveOn(fen, line.pv[0])) return null;
  const epBest = line.score ? expectedFor(line.score, you) : null;
  const f = whatBestDoes(fen, you, line, epBest, p);
  return { text: f.extra ? `${f.text} ${f.extra}` : f.text, arrows: f.arrows, marks: f.marks, tag: f.tag };
}

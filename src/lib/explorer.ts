// The opening explorer, built from your own games: every line you have played
// in the opening, move by move, the moves played next, yours and your
// opponents', how often, and how often you won after each. Lines are kept by
// move order, so the numbers always add up: the games after a move are the
// games on its row, and they split into the rows under it. From the reviews
// it adds your accuracy on each of your moves, how often it was a mistake and
// what Stockfish played instead, and from that it finds the moves that cost
// you.
import { Chess, type Color } from 'chess.js';
import { START_FEN, playUci } from './chess/utils';
import { moveWords } from './chess/words';
import { describeMaterial, lineMaterial } from './chess/tactics';
import type { StatGame } from './stats';
import { outcomeOf } from './stats';

/** How deep into the game the explorer goes (in plies). */
export const MAX_PLIES = 24;

export interface ExplorerEdge {
  san: string;
  uci: string;
  to: string;
  /** Whose move it is: yours or your opponent's. */
  mine: boolean;
  games: number;
  w: number;
  d: number;
  l: number;
  /** Points per game after this move, 0..1, from your side (a draw is half). */
  score: number;
  /** Wins per game after this move, 0..1: the win rate shown everywhere. */
  win: number;
  /** In reviewed games: how often your move here was a mistake, a blunder or a miss, and an inaccuracy. */
  reviewed: number;
  errors: number;
  inaccuracies: number;
  /** Average expected points your move lost (reviewed games, your moves only). */
  avgLoss: number;
  /** Your average accuracy on this move (0..100, reviewed games, your moves only), or null. */
  acc: number | null;
  /** Games that went this way, newest first. */
  gameIds: string[];
}

export interface ExplorerNode {
  /** The moves from the start, space separated ('' at the start). */
  key: string;
  fen: string;
  ply: number;
  /** Moves from the start to here. */
  line: string[];
  games: number;
  w: number;
  d: number;
  l: number;
  score: number;
  win: number;
  /** Stockfish's move here (from the deepest reviewed look), when known, with its line. */
  best?: { san: string; uci: string; depth: number; pv?: string[] };
  moves: ExplorerEdge[];
}

export interface ExplorerTree {
  color: Color;
  root: string;
  nodes: Map<string, ExplorerNode>;
}

/** A position's key: the board, side to move, castling and en passant (not the move counters). */
export const fenKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

const score = (x: { games: number; w: number; d: number }) => (x.games ? (x.w + x.d / 2) / x.games : 0);
/** Wins per game: the win rate. */
export const winRate = (x: { games: number; w: number }) => (x.games ? x.w / x.games : 0);

export function buildTree(list: StatGame[], color: Color): ExplorerTree {
  const nodes = new Map<string, ExplorerNode>();
  const rootKey = '';
  const node = (fen: string, line: string[]): ExplorerNode => {
    const key = line.join(' ');
    let n = nodes.get(key);
    if (!n) {
      n = { key, fen, ply: line.length, line, games: 0, w: 0, d: 0, l: 0, score: 0, win: 0, moves: [] };
      nodes.set(key, n);
    }
    return n;
  };
  node(START_FEN, []);
  const accSum = new Map<ExplorerEdge, { sum: number; n: number }>();
  const games = list
    .filter((x) => x.color === color && x.game.startFen === START_FEN && outcomeOf(x.game, x.color))
    .sort((a, b) => b.game.createdAt - a.game.createdAt);
  for (const x of games) {
    const o = outcomeOf(x.game, x.color)!;
    const c = new Chess();
    const line: string[] = [];
    let here = nodes.get(rootKey)!;
    here.games++;
    here[o]++;
    for (let i = 0; i < Math.min(MAX_PLIES, x.game.moves.length); i++) {
      const uci = x.game.moves[i];
      const mine = c.turn() === color;
      const m = playUci(c, uci);
      if (!m) break;
      line.push(m.san);
      const to = node(c.fen(), [...line]);
      let e = here.moves.find((y) => y.uci === uci);
      if (!e) {
        e = {
          san: m.san,
          uci,
          to: to.key,
          mine,
          games: 0,
          w: 0,
          d: 0,
          l: 0,
          score: 0,
          win: 0,
          reviewed: 0,
          errors: 0,
          inaccuracies: 0,
          avgLoss: 0,
          acc: null,
          gameIds: [],
        };
        here.moves.push(e);
      }
      e.games++;
      e[o]++;
      e.gameIds.push(x.game.id);
      const rm = x.review?.moves[i];
      if (rm && mine) {
        e.avgLoss = (e.avgLoss * e.reviewed + rm.epLoss) / (e.reviewed + 1);
        e.reviewed++;
        if (rm.classification === 'mistake' || rm.classification === 'blunder' || rm.classification === 'miss') e.errors++;
        if (rm.classification === 'inaccuracy') e.inaccuracies++;
        if (Number.isFinite(rm.accuracy)) {
          const a = accSum.get(e) ?? { sum: 0, n: 0 };
          a.sum += rm.accuracy;
          a.n++;
          accSum.set(e, a);
        }
      }
      // What Stockfish played here, from the deepest look any review had.
      const pos = x.review?.positions[i];
      const bestUci = pos?.lines[0]?.pv[0];
      if (pos && bestUci && (!here.best || pos.depth > here.best.depth))
        here.best = { san: pos.lines[0].san[0] ?? bestUci, uci: bestUci, depth: pos.depth, pv: pos.lines[0].pv };
      to.games++;
      to[o]++;
      here = to;
    }
  }
  for (const n of nodes.values()) {
    n.score = score(n);
    n.win = winRate(n);
    for (const e of n.moves) {
      e.score = score(e);
      e.win = winRate(e);
      const a = accSum.get(e);
      e.acc = a ? a.sum / a.n : null;
    }
    n.moves.sort((a, b) => b.games - a.games || b.win - a.win);
  }
  return { color, root: rootKey, nodes };
}

export interface Leak {
  node: ExplorerNode;
  edge: ExplorerEdge;
  /**
   * costs: your move, flagged by the reviews, and it goes badly for you after it.
   * works: your move, flagged by the reviews, but it still goes well for you.
   * theirs: their move, after which it goes badly for you.
   */
  kind: 'costs' | 'works' | 'theirs';
  /** "You win 20% after it (1W 0D 4L)...", in plain words. */
  why: string;
  /** What Stockfish played here instead, when it's different. */
  instead?: string;
  /** How much it matters, for ordering. */
  weight: number;
}

/** "2.dxe5" or "2...Nf6": a move with its number, for the move after `ply` plies. */
export const numbered = (ply: number, san: string) => `${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? '.' : '...'}${san}`;

const tally = (e: { w: number; d: number; l: number }) => `${e.w}W ${e.d}D ${e.l}L`;
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Words for mid-sentence: "knight to f3". */
const lower = (text: string) => text.replace(/^\w/, (c) => c.toLowerCase());

/** "Pawn takes e5, which wins a pawn" or just "Pawn takes e5", from Stockfish's line. */
function betterMove(n: ExplorerNode, color: Color): string | undefined {
  if (!n.best) return undefined;
  const label = moveWords(n.best.san);
  if (!n.best.pv?.length) return label;
  const m = lineMaterial(n.fen, n.best.pv, color, 8);
  return m.delta >= 1 ? `${label}, which wins ${describeMaterial(m.delta, m.wonPieces, m.lostPieces)}` : label;
}

/**
 * The moves that cost you in the opening: your own moves that the reviews
 * flag (a mistake or a miss in at least half the games, or a real loss on
 * average), and opponents' moves you don't handle well. Losing after a move
 * doesn't make it the culprit, and nor does Stockfish merely preferring
 * another move: the reviews have to say it lost something.
 */
export function findLeaks(tree: ExplorerTree, minGames = 2): Leak[] {
  const out: Leak[] = [];
  for (const n of tree.nodes.values()) {
    for (const e of n.moves) {
      if (e.games < minGames) continue;
      if (e.mine) {
        if (!e.reviewed) continue;
        const errorRate = e.errors / e.reviewed;
        const instead = n.best && n.best.uci !== e.uci ? n.best.san : undefined;
        const flagged = errorRate >= 0.5 || e.avgLoss >= 0.08 || (e.score <= 0.35 && !!instead && e.avgLoss >= 0.04);
        if (!flagged) continue;
        const better = instead ? betterMove(n, tree.color) : undefined;
        const acc = e.acc !== null ? `your accuracy on it averages ${Math.round(e.acc)}%` : '';
        const how = e.errors
          ? `the review flagged it as a mistake in ${e.errors} of ${e.reviewed} game${e.reviewed === 1 ? '' : 's'}${acc ? ` (${acc})` : ''}`
          : acc || `on average it gives away ${Math.round(e.avgLoss * 100)}% of your winning chances`;
        const works = e.score >= 0.5;
        const why = works
          ? `It works for you so far: you win ${pct(e.win)} with it (${tally(e)}). But ${how}.${better ? ` Better: ${better}.` : ''}`
          : `You win ${pct(e.win)} after it (${tally(e)}), and ${how}.${better ? ` Better: ${better}.` : ''}`;
        const weight = e.games * (1 - e.score) + e.errors * 2 + (instead ? 1 : 0);
        out.push({ node: n, edge: e, kind: works ? 'works' : 'costs', why, instead, weight: works ? weight * 0.5 : weight });
      } else if (e.score <= 0.35) {
        // Their move, which you don't handle well: what do you usually answer, and how did it go?
        const next = tree.nodes.get(e.to);
        const reply = next?.moves.find((m) => m.mine);
        // Stockfish's reply only when yours was flagged too: you can lose after a good answer.
        const replyFlagged = !!reply?.reviewed && (reply.errors / reply.reviewed >= 0.5 || reply.avgLoss >= 0.04);
        const instead = next?.best && reply && replyFlagged && next.best.uci !== reply.uci ? next.best.san : undefined;
        const better = instead && next ? betterMove(next, tree.color) : undefined;
        out.push({
          node: n,
          edge: e,
          kind: 'theirs',
          why: `You win ${pct(e.win)} when they play it (${tally(e)})${reply ? `. You usually answer with ${lower(moveWords(reply.san))}` : ''}${better ? `; Stockfish plays ${lower(better)}` : ''}.`,
          instead,
          weight: e.games * (1 - e.score),
        });
      }
    }
  }
  return out.sort((a, b) => b.weight - a.weight).slice(0, 12);
}

/** "1.d4 d5 2.Bf4 c5" for a line of SAN moves. */
export function lineText(line: string[]): string {
  return line.map((s, i) => (i % 2 === 0 ? `${i / 2 + 1}.${s}` : s)).join(' ');
}

/** The node for a line of moves, or undefined when your games never went that way. */
export function nodeAt(tree: ExplorerTree, line: string[]): ExplorerNode | undefined {
  return tree.nodes.get(line.join(' '));
}

/**
 * The lines you win most and least with, from the first few moves, with
 * enough games to mean something. A line and the longer lines inside it
 * don't both show: the one that stands out more does.
 */
export function bestAndWorst(tree: ExplorerTree, total: number) {
  const min = Math.max(3, Math.round(total * 0.08));
  const list = [...tree.nodes.values()].filter((n) => n.line.length >= 2 && n.line.length <= 8 && n.games >= min);
  // Ranked with a little caution for small numbers: 3 wins from 3 games isn't 30 from 30.
  const sure = (n: ExplorerNode) => (n.w + 1) / (n.games + 2);
  const within = (a: ExplorerNode, b: ExplorerNode) => {
    const [s, l] = a.line.length <= b.line.length ? [a, b] : [b, a];
    return s.line.every((m, i) => l.line[i] === m);
  };
  const pick = (sorted: ExplorerNode[], ok: (n: ExplorerNode) => boolean) => {
    const out: ExplorerNode[] = [];
    for (const n of sorted) {
      if (out.length === 3) break;
      if (ok(n) && !out.some((o) => within(o, n))) out.push(n);
    }
    return out;
  };
  const best = pick(
    [...list].sort((a, b) => sure(b) - sure(a) || b.games - a.games),
    (n) => n.win >= 0.5,
  );
  const worst = pick(
    [...list].sort((a, b) => sure(a) - sure(b) || b.games - a.games),
    (n) => n.win < 0.5 && !best.includes(n),
  );
  return { best, worst };
}

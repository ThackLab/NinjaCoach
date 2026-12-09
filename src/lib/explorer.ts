// The opening explorer, built from your own games: every position you have
// reached in the opening (transpositions merged), the moves played from it,
// yours and your opponents', how often, and how you scored after each. From
// the reviews it adds how often a move of yours was a mistake and what
// Stockfish played instead, and from that it finds the moves that cost you:
// "after 1.d4 d5 2.Bf4 c5 you score 20%".
import { Chess, type Color } from 'chess.js';
import type { OpeningBook } from './chess/openings';
import { START_FEN, playUci } from './chess/utils';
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
  /** Points per game after this move, 0..1, from your side. */
  score: number;
  /** In reviewed games: how often your move here was a mistake, a blunder or a miss, and an inaccuracy. */
  reviewed: number;
  errors: number;
  inaccuracies: number;
  /** Average expected points your move lost (reviewed games, your moves only). */
  avgLoss: number;
  /** A known opening move. */
  book: boolean;
  /** Games that went this way, newest first. */
  gameIds: string[];
}

export interface ExplorerNode {
  key: string;
  fen: string;
  ply: number;
  /** Moves from the start to here, as you first reached it. */
  line: string[];
  name?: string;
  games: number;
  w: number;
  d: number;
  l: number;
  score: number;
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

export function buildTree(list: StatGame[], color: Color, book?: OpeningBook | null): ExplorerTree {
  const nodes = new Map<string, ExplorerNode>();
  const rootKey = fenKey(START_FEN);
  const node = (fen: string, ply: number, line: string[]): ExplorerNode => {
    const key = fenKey(fen);
    let n = nodes.get(key);
    if (!n) {
      n = { key, fen, ply, line, games: 0, w: 0, d: 0, l: 0, score: 0, moves: [] };
      nodes.set(key, n);
    }
    return n;
  };
  node(START_FEN, 0, []);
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
    const seenHere = new Set([rootKey]);
    for (let i = 0; i < Math.min(MAX_PLIES, x.game.moves.length); i++) {
      const uci = x.game.moves[i];
      const mine = c.turn() === color;
      const m = playUci(c, uci);
      if (!m) break;
      line.push(m.san);
      const fen = c.fen();
      const to = node(fen, i + 1, [...line]);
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
          reviewed: 0,
          errors: 0,
          inaccuracies: 0,
          avgLoss: 0,
          book: !!book?.has(fen),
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
      }
      // What Stockfish played here, from the deepest look any review had.
      const pos = x.review?.positions[i];
      const bestUci = pos?.lines[0]?.pv[0];
      if (pos && bestUci && (!here.best || pos.depth > here.best.depth))
        here.best = { san: pos.lines[0].san[0] ?? bestUci, uci: bestUci, depth: pos.depth, pv: pos.lines[0].pv };
      // A game that comes back to a position (a repetition) counts there once.
      if (!seenHere.has(to.key)) {
        to.games++;
        to[o]++;
        seenHere.add(to.key);
      }
      here = to;
    }
  }
  for (const n of nodes.values()) {
    n.score = score(n);
    for (const e of n.moves) e.score = score(e);
    n.moves.sort((a, b) => b.games - a.games || b.score - a.score);
  }
  if (book) {
    // Opening names along the way.
    for (const n of nodes.values()) {
      const c = new Chess();
      const fens = [c.fen()];
      for (const san of n.line) {
        c.move(san);
        fens.push(c.fen());
      }
      n.name = book.classify(fens)?.name;
    }
  }
  return { color, root: rootKey, nodes };
}

export interface Leak {
  node: ExplorerNode;
  edge: ExplorerEdge;
  /**
   * costs: your move, flagged by the reviews, and you score badly after it.
   * works: your move, flagged by the reviews, but you still score well with it.
   * theirs: their move, after which you score badly.
   */
  kind: 'costs' | 'works' | 'theirs';
  /** "You score 20% after it (1W 0D 4L)...", in plain words. */
  why: string;
  /** What Stockfish played here instead, when it's different. */
  instead?: string;
  /** How much it matters, for ordering. */
  weight: number;
}

/** "2.dxe5" or "2...Nf6": a move with its number, for the move after `ply` plies. */
export const numbered = (ply: number, san: string) => `${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? '.' : '...'}${san}`;

const tally = (e: { w: number; d: number; l: number }) => `${e.w}W ${e.d}D ${e.l}L`;

/** "2.dxe5 wins a pawn" or just "2.dxe5", from Stockfish's line. */
function betterMove(n: ExplorerNode, color: Color): string | undefined {
  if (!n.best) return undefined;
  const label = numbered(n.ply, n.best.san);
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
      const pct = Math.round(e.score * 100);
      if (e.mine) {
        if (!e.reviewed) continue;
        const errorRate = e.errors / e.reviewed;
        const instead = n.best && n.best.uci !== e.uci ? n.best.san : undefined;
        const flagged = errorRate >= 0.5 || e.avgLoss >= 0.08 || (e.score <= 0.35 && !!instead && e.avgLoss >= 0.04);
        if (!flagged) continue;
        const better = instead ? betterMove(n, tree.color) : undefined;
        const how = e.errors
          ? `the review flagged it as a mistake in ${e.errors} of ${e.reviewed} game${e.reviewed === 1 ? '' : 's'}`
          : `on average it gives away ${Math.round(e.avgLoss * 100)}% of your winning chances`;
        const works = e.score >= 0.5;
        const why = works
          ? `It works for you so far: you score ${pct}% with it (${tally(e)}). But ${how}.${better ? ` Better: ${better}.` : ''}`
          : `You score ${pct}% after it (${tally(e)}), and ${how}.${better ? ` Better: ${better}.` : ''}`;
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
          why: `You score ${pct}% when they play it (${tally(e)})${reply ? `. You usually answer ${reply.san}` : ''}${better ? `; Stockfish plays ${better}` : ''}.`,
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

/** The node for a line of moves, or undefined when your games never got there. */
export function nodeAt(tree: ExplorerTree, line: string[]): ExplorerNode | undefined {
  const c = new Chess();
  try {
    for (const san of line) c.move(san);
  } catch {
    return undefined;
  }
  return tree.nodes.get(fenKey(c.fen()));
}

/** Your named openings with enough games to mean something, best and worst by score. */
export function bestAndWorst(tree: ExplorerTree, total: number) {
  const min = Math.max(3, Math.round(total * 0.08));
  const byName = new Map<string, ExplorerNode>();
  for (const n of tree.nodes.values()) {
    if (!n.name || n.games < min || !n.line.length) continue;
    const had = byName.get(n.name);
    if (!had || n.games > had.games || (n.games === had.games && n.line.length < had.line.length)) byName.set(n.name, n);
  }
  const list = [...byName.values()].sort((a, b) => b.score - a.score || b.games - a.games);
  const best = list.filter((n) => n.score >= 0.5).slice(0, 3);
  const worst = list
    .filter((n) => n.score < 0.5 && !best.includes(n))
    .reverse()
    .slice(0, 3);
  return { best, worst };
}

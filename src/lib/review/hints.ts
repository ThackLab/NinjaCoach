// Graduated hints for "find the better move" exercises: first the idea, then the piece.
import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import { describeMaterial, lineMaterial, moveMotifs, type MotifKind } from '../chess/tactics';
import { PIECE_NAME, PIECE_VALUE, formatLine, materialBalance, other, playUci, sanLine } from '../chess/utils';

export interface Hints {
  idea: string;
  piece: string;
  /** Square of the piece to move, for highlighting on the second hint. */
  square: string;
}

export function hintsFor(fen: string, bestUci: string, bestSan: string, opts: { recaptureSquare?: string; line?: string[] } = {}): Hints {
  const from = bestUci.slice(0, 2);
  const chess = new Chess(fen);
  const piece = chess.get(from as Square);
  const kinds = new Set(moveMotifs(fen, bestUci, opts.recaptureSquare).map((m) => m.kind));
  const mateSoon = (opts.line ?? []).slice(0, 5).some((s) => s.includes('#'));
  let motif: string | undefined;
  if (kinds.has('recapture')) motif = 'Your opponent just captured. Can you take back?';
  else if (kinds.has('fork')) motif = 'Look for a move that attacks two things at once.';
  else if (kinds.has('pin') || kinds.has('skewer')) motif = 'Look along the lines: is there a pin or a skewer?';
  else if (kinds.has('discovered') || kinds.has('discoveredCheck')) motif = 'Moving one piece could unleash another one behind it.';
  else if (kinds.has('threatensMate')) motif = 'Look for a move that threatens checkmate.';
  else if (kinds.has('escapes')) motif = 'One of your pieces is under attack.';
  else if (kinds.has('defends')) motif = 'Something of yours needs protecting.';
  else if (kinds.has('freePiece') || kinds.has('winsMaterial')) motif = 'Is any enemy piece undefended? Look at the captures.';
  let idea: string;
  if (bestSan.includes('#')) idea = 'There is a checkmate in one!';
  else if (mateSoon) idea = 'There is a forced checkmate – start with the most forcing move.';
  else if (chess.inCheck())
    idea = `You're in check. Compare every way out – moving the king, blocking or capturing. ${motif ?? 'Which one leaves you safest?'}`;
  else if (motif) idea = motif;
  else if (bestSan.includes('x')) idea = 'Look at the captures.';
  else if (bestSan.includes('+')) idea = 'Look at the checks.';
  else if (kinds.has('castle')) idea = 'Think about the safety of your king.';
  else if (kinds.has('develops')) idea = 'Bring a new piece into the game.';
  else idea = 'Which of your pieces is doing the least? Improve it, and check what your opponent is threatening.';
  const name = piece ? (piece.type === 'k' ? 'king' : PIECE_NAME[piece.type]) : 'piece';
  return { idea, piece: `Move your ${name} on ${from}.`, square: from };
}

const PUNISHING: MotifKind[] = [
  'mate',
  'threatensMate',
  'fork',
  'discoveredCheck',
  'skewer',
  'discovered',
  'pin',
  'freePiece',
  'winsMaterial',
  'recapture',
  'promotion',
];

/** Reasons that only explain a wrong try when the engine's line really costs you material. */
const NEEDS_LOSS: MotifKind[] = ['fork', 'discoveredCheck', 'skewer', 'pin', 'discovered', 'freePiece', 'winsMaterial', 'recapture', 'promotion'];

/** How you stand after the try, next to how the right move would have left you. */
function standing(ep: number, epBest: number | undefined, replySan: string): string {
  const keptMore = epBest !== undefined && epBest - ep >= 0.1;
  if (ep >= 0.6)
    return keptMore ? "You're still better, but the right move keeps much more." : 'That move is playable, but there is something clearly stronger.';
  if (ep >= 0.4)
    return epBest === undefined || epBest >= 0.6
      ? `After ${replySan} the position is about equal – your advantage is gone.`
      : `After ${replySan} the position is about equal.`;
  return `After ${replySan} your opponent is better.`;
}

/**
 * Where in the engine's line you get the material back: the line up to that point, and what you
 * come out with. Counted only where the line goes quiet (not in the middle of a trade), so a queen
 * you take and lose straight back isn't "won back".
 */
function winBack(fen: string, pv: string[], you: Color, maxPlies = 10): { line: string; what: string; ahead: boolean } | null {
  const c = new Chess(fen);
  const start = materialBalance(c, you);
  const sans: string[] = [];
  const mine: PieceSymbol[] = [];
  const theirs: PieceSymbol[] = [];
  const moves = pv.slice(0, maxPlies);
  for (let i = 0; i < moves.length; i++) {
    const mover = c.turn();
    const m = playUci(c, moves[i]);
    if (!m) break;
    sans.push(m.san);
    if (m.captured && i > 0) (mover === you ? mine : theirs).push(m.captured);
    if (!mine.length || c.inCheck()) continue;
    const next = moves[i + 1];
    if (next && (c.get(next.slice(2, 4) as Square) || next.length === 5)) continue;
    const now = materialBalance(c, you) - start;
    if (now <= -1) continue;
    // One clean capture is named ("a bishop"); a run of trades is just "the material".
    const what = mine.length === 1 && !theirs.length ? `a ${PIECE_NAME[mine[0]]}` : 'the material';
    return { line: formatLine(fen, sans), what, ahead: now >= 1 };
  }
  return null;
}

/**
 * Why a wrong try fails, from the engine's line in the position after it (the
 * opponent's best reply first), e.g. "Your opponent answers Qxg2, which forks
 * the rook on h1 and the pawn on e4." A capture you win straight back is said
 * as such, never as a free piece. `ep` is the trying side's expected score
 * after the try (0..1), `epBest` after the right move.
 */
export function refutationText(fenAfterTry: string, pv: string[] | undefined, ep: number, epBest?: number): string | null {
  const replyUci = pv?.[0];
  if (!pv || !replyUci) return null;
  const c = new Chess(fenAfterTry);
  const you = other(c.turn());
  const mv = playUci(c, replyUci);
  if (!mv) return null;
  if (c.isCheckmate()) return `Your opponent answers ${mv.san} – checkmate.`;
  // The engine's line ends in checkmate for them: that's the reason, whatever is taken on the way.
  const mateAt = pv.slice(0, 12).findIndex((_, i) => {
    const t = new Chess(fenAfterTry);
    for (const u of pv.slice(0, i + 1)) if (!playUci(t, u)) return false;
    return t.isCheckmate() && t.turn() === you;
  });
  if (mateAt > 0)
    return `Your opponent answers ${mv.san}, and it leads to checkmate: ${formatLine(fenAfterTry, sanLine(fenAfterTry, pv, mateAt + 1))}.`;
  const mat = lineMaterial(fenAfterTry, pv, you, 10);
  const loses = mat.delta <= -1;
  const lost = loses ? describeMaterial(-mat.delta, mat.lostPieces, mat.wonPieces) : '';
  const motif = moveMotifs(fenAfterTry, replyUci, undefined, pv.slice(1)).find(
    (m) => PUNISHING.includes(m.kind) && (loses || !NEEDS_LOSS.includes(m.kind)),
  );
  const freeAsSaid = motif?.kind === 'freePiece' && mv.captured && -mat.delta >= PIECE_VALUE[mv.captured] - 0.5;
  if (motif) return `Your opponent answers ${mv.san}, which ${motif.text}${loses && !freeAsSaid ? ` – you lose ${lost}` : ''}.`;
  const stand = standing(ep, epBest, mv.san);
  // They take something and you get (nearly) all of it back: say so, with the line to where you do.
  if (mv.captured && mat.delta > -2) {
    const back = winBack(fenAfterTry, pv, you);
    if (back)
      return `Your opponent answers ${mv.san}, taking your ${PIECE_NAME[mv.captured]}, but ${back.what === 'the material' && back.ahead ? 'you come out ahead' : `you win ${back.what} ${back.ahead ? 'in return' : 'back'}`}: ${back.line}. ${stand}`;
  }
  if (loses) {
    const line = formatLine(fenAfterTry, sanLine(fenAfterTry, pv, Math.max(2, mat.plies)));
    return `Your opponent answers ${mv.san}, and the line costs you ${lost}: ${line}.${ep >= 0.4 ? ` ${stand}` : ''}`;
  }
  return stand;
}

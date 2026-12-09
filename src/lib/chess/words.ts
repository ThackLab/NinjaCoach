// Moves in plain words, for people who don't read notation yet: which piece
// moves ("Knight", "Pawn"), and where it goes ("to c6", "takes d5").

const NAME = { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight', P: 'Pawn' } as const;
export type PieceLetter = keyof typeof NAME;

/** The piece a move in notation moves: K, Q, R, B, N or P (castling moves the king). */
export const movedPiece = (san: string): PieceLetter => (san.startsWith('O-O') ? 'K' : /^[KQRBN]/.test(san) ? (san[0] as PieceLetter) : 'P');

/** A move without its piece letter, for when a picture of the piece goes in front: "c6", "xe5", "exd5", "O-O". */
export const withoutPiece = (san: string): string => san.replace(/^[KQRBN]/, '').replace(/[!?]+$/, '');

/** A move in plain words: "Knight to c6", "Pawn takes d5", "Castles short, check". */
export function moveWords(san: string): string {
  const s = san.replace(/[!?]+$/, '');
  const tail = s.endsWith('#') ? ', checkmate' : s.endsWith('+') ? ', check' : '';
  const core = s.replace(/[+#]$/, '');
  if (core === 'O-O-O') return `Castles long${tail}`;
  if (core === 'O-O') return `Castles short${tail}`;
  const m = /([a-h][1-8])(?:=([QRBN]))?$/.exec(core);
  if (!m) return san;
  const promo = m[2] as PieceLetter | undefined;
  return `${NAME[movedPiece(core)]} ${core.includes('x') ? 'takes' : 'to'} ${m[1]}${promo ? `, becomes a ${NAME[promo]}` : ''}${tail}`;
}

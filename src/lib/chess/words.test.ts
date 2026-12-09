import { describe, expect, it } from 'vitest';
import { movedPiece, moveWords, withoutPiece } from './words';

describe('moves in words', () => {
  it('names the piece, so a pawn to c6 and a knight to c6 read differently', () => {
    expect(moveWords('c6')).toBe('Pawn to c6');
    expect(moveWords('Nc6')).toBe('Knight to c6');
    expect(movedPiece('c6')).toBe('P');
    expect(movedPiece('Nc6')).toBe('N');
  });
  it('says takes, check, castling and promotion', () => {
    expect(moveWords('exd5')).toBe('Pawn takes d5');
    expect(moveWords('Nbxd7+')).toBe('Knight takes d7, check');
    expect(moveWords('Qh7#')).toBe('Queen to h7, checkmate');
    expect(moveWords('O-O')).toBe('Castles short');
    expect(moveWords('O-O-O+')).toBe('Castles long, check');
    expect(moveWords('e8=Q')).toBe('Pawn to e8, becomes a Queen');
    expect(movedPiece('O-O')).toBe('K');
  });
  it('drops the piece letter for the picture', () => {
    expect(withoutPiece('Nc6')).toBe('c6');
    expect(withoutPiece('Bxf7+')).toBe('xf7+');
    expect(withoutPiece('exd5')).toBe('exd5');
    expect(withoutPiece('O-O')).toBe('O-O');
  });
});

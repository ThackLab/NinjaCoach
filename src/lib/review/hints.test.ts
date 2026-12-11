import { describe, expect, it } from 'vitest';
import { moveMotifs } from '../chess/tactics';
import { refutationText } from './hints';

// From a practice puzzle: Black's knight on c2 was guarded by the bishop on f5; Bd7 drops that
// guard, and Kxc2 takes the knight. But Black wins a piece straight back: g5 drives the queen off
// the 4th rank, and Rc8 pins and wins the bishop on c4. Stockfish's line after Bd7:
const AFTER_BD7 = 'r2qkb1r/pp1bpppp/5n2/8/2B2Q2/8/PPnP1PPP/RNBK2NR w kq - 1 10';
const LINE = ['d1c2', 'g7g5', 'f4e5', 'a8c8', 'b1c3', 'c8c4', 'd2d3', 'c4c6', 'c1g5', 'f8g7', 'g1e2', 'e8g8'];

describe('why a wrong try fails', () => {
  it("doesn't call a piece free when the line wins it back", () => {
    const text = refutationText(AFTER_BD7, LINE, 0.64, 0.83)!;
    expect(text).not.toContain('free');
    expect(text).toBe(
      "Your opponent answers Kxc2, taking your knight, but you win a bishop back: 10. Kxc2 g5 11. Qe5 Rc8 12. Nc3 Rxc4. You're still better, but the right move keeps much more.",
    );
  });

  it('the capture itself reads as taking, not winning, once the line is known', () => {
    expect(moveMotifs(AFTER_BD7, 'd1c2')[0].kind).toBe('freePiece');
    const m = moveMotifs(AFTER_BD7, 'd1c2', undefined, LINE.slice(1));
    expect(m.map((x) => x.kind)).not.toContain('freePiece');
    expect(m.find((x) => x.kind === 'takes')?.text).toBe('takes the knight on c2, but it gets won back');
  });

  it('still calls a piece free when it really is', () => {
    // Black's knight wandered to f3 where nothing guards it: the queen takes it, and nothing comes back.
    expect(refutationText('rnbqkb1r/pppp1ppp/8/4p3/4P3/5n2/PPPP1PPP/RNBQKB1R w KQkq - 0 3', ['d1f3', 'd7d6', 'f1c4'], 0.2)).toBe(
      'Your opponent answers Qxf3, which captures a free knight.',
    );
  });
});

describe('a capture that walks into mate', () => {
  it("isn't free", () => {
    // Black's queen grabs the loose knight on a5, leaving e8 unguarded: Re8 is mate.
    const fen = '3q2k1/5ppp/8/N7/8/8/4RPPP/6K1 b - - 0 1';
    expect(moveMotifs(fen, 'd8a5')[0].kind).toBe('freePiece');
    expect(moveMotifs(fen, 'd8a5', undefined, ['e2e8']).map((m) => m.kind)).not.toContain('freePiece');
  });
});

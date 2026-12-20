import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { START_FEN } from './chess/utils';
import type { GameRecord } from './storage/db';
import type { GameReview } from './review/types';
import { bestAndWorst, buildTree, findLeaks, lineText, nodeAt, numbered, positionNote } from './explorer';
import type { StatGame } from './stats';

let n = 0;
function game(sans: string[], result: GameRecord['result'], color: 'w' | 'b' = 'w', review?: Partial<GameReview>): StatGame {
  const c = new Chess();
  const moves = sans.map((s) => {
    const m = c.move(s);
    return m.from + m.to + (m.promotion ?? '');
  });
  n++;
  const g = {
    id: `g${n}`,
    createdAt: n,
    source: 'import',
    white: { name: 'a' },
    black: { name: 'b' },
    result,
    startFen: START_FEN,
    moves,
    sans,
    pgn: '',
    userColor: color,
  } as GameRecord;
  return { game: g, color, review: review as GameReview | undefined };
}

describe('opening explorer', () => {
  const london = ['d4', 'd5', 'Bf4'];
  const list = [
    game([...london, 'c5', 'e3', 'Nc6'], '0-1'),
    game([...london, 'c5', 'e3', 'Qb6'], '0-1'),
    game([...london, 'Nf6', 'e3', 'e6'], '1-0'),
    game(['e4', 'e5'], '1/2-1/2'),
    game([...london, 'c5'], '1-0', 'b'), // a game as Black: not in the White tree
  ];
  const tree = buildTree(list, 'w');

  it('counts the games through each position and move, from your side', () => {
    const root = tree.nodes.get(tree.root)!;
    expect(root.games).toBe(4);
    expect(root.moves.map((m) => [m.san, m.games, m.mine])).toEqual([
      ['d4', 3, true],
      ['e4', 1, true],
    ]);
    const afterBf4 = nodeAt(tree, london)!;
    expect(afterBf4.line).toEqual(london);
    const c5 = afterBf4.moves.find((m) => m.san === 'c5')!;
    expect(c5).toMatchObject({ mine: false, games: 2, w: 0, l: 2, score: 0, win: 0 });
  });

  it('adds up: the games after a move are the games on its row, and split into the rows under it', () => {
    const t = buildTree(
      [
        ...list,
        // The same position by another move order stays its own line.
        game(['c4', 'Nf6', 'd4'], '1-0'),
        game(['d4', 'Nf6', 'c4'], '0-1'),
        // A repetition counts once on each move.
        game(['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6'], '1/2-1/2'),
      ],
      'w',
    );
    for (const n of t.nodes.values()) {
      const below = n.moves.reduce((a, e) => a + e.games, 0);
      expect(below).toBeLessThanOrEqual(n.games);
      for (const e of n.moves) {
        const to = t.nodes.get(e.to)!;
        expect([to.games, to.w, to.d, to.l]).toEqual([e.games, e.w, e.d, e.l]);
        expect(e.win).toBeCloseTo(e.w / e.games);
      }
    }
    expect(nodeAt(t, ['d4', 'Nf6', 'c4'])!.games).toBe(1);
    expect(nodeAt(t, ['c4', 'Nf6', 'd4'])!.games).toBe(1);
    expect(t.nodes.get(t.root)!.moves.find((e) => e.san === 'Nf3')!.games).toBe(1);
  });

  it('finds the moves that cost you', () => {
    const leaks = findLeaks(tree);
    const c5 = leaks.find((l) => l.edge.san === 'c5')!;
    expect(c5.kind).toBe('theirs');
    expect(c5.why).toContain("You've won 0 of 2 when they play it");
    expect(lineText([...c5.node.line, c5.edge.san])).toBe('1.d4 d5 2.Bf4 c5');
  });

  it('uses reviews for your mistakes and what Stockfish played instead', () => {
    const rev = (bad: boolean) =>
      ({
        moves: [0, 1, 2].map((i) => ({ classification: i === 2 && bad ? 'mistake' : 'best', epLoss: i === 2 && bad ? 0.2 : 0 })),
        positions: [0, 1, 2].map((i) => ({
          fen: '',
          depth: 16,
          lines: i === 2 ? [{ score: { type: 'cp', value: 30 }, pv: ['g1f3'], san: ['Nf3'], depth: 16 }] : [],
        })),
      }) as unknown as GameReview;
    const t = buildTree([game(['d4', 'd5', 'Bf4'], '0-1', 'w', rev(true)), game(['d4', 'd5', 'Bf4'], '1/2-1/2', 'w', rev(true))], 'w');
    const leak = findLeaks(t).find((l) => l.edge.san === 'Bf4')!;
    expect(leak.kind).toBe('costs');
    expect(leak.why).toContain('the review flagged it as a mistake in 2 of 2 games');
    expect(leak.instead).toBe('Nf3');
  });
});

describe('what counts as an opening leak', () => {
  // A review of a three-move game: the third move (yours, as White) classed as given, Stockfish's line before it.
  const rev = (classification: string, epLoss: number, pv: string[], san: string[]) =>
    ({
      moves: [0, 1, 2].map((i) => ({
        classification: i === 2 ? classification : 'best',
        epLoss: i === 2 ? epLoss : 0,
        accuracy: i === 2 ? 100 - epLoss * 400 : 100,
      })),
      positions: [0, 1, 2].map((i) => ({ fen: '', depth: 16, lines: i === 2 ? [{ score: { type: 'cp', value: 90 }, pv, san, depth: 16 }] : [] })),
    }) as unknown as GameReview;

  it('says a flagged move works for you when you win with it, and what the better move wins', () => {
    const englund = (r: GameRecord['result']) => game(['d4', 'e5', 'c3'], r, 'w', rev('miss', 0.12, ['d4e5'], ['dxe5']));
    const t = buildTree([englund('1-0'), englund('1-0'), englund('1-0'), englund('1-0'), englund('0-1')], 'w');
    const leak = findLeaks(t).find((l) => l.edge.san === 'c3')!;
    expect(leak.kind).toBe('works');
    expect(leak.why).toContain("It works for you so far: you've won 4 of 5 with it");
    expect(leak.why).toContain('your accuracy on it averages 52%');
    expect(leak.edge.acc).toBeCloseTo(52);
    expect(leak.why).toContain('Better: Pawn takes e5, which wins a pawn.');
  });

  it("doesn't blame a sound move for games lost later, even when Stockfish preferred another", () => {
    const qgd = () => game(['d4', 'd5', 'c3'], '0-1', 'w', rev('good', 0.01, ['c2c4'], ['c4']));
    const t = buildTree([qgd(), qgd(), qgd()], 'w');
    expect(findLeaks(t).find((l) => l.edge.san === 'c3')).toBeUndefined();
  });

  it('numbers moves for either side', () => {
    expect(numbered(2, 'dxe5')).toBe('2.dxe5');
    expect(numbered(3, 'Nf6')).toBe('2...Nf6');
  });
});

describe('stepping and the lines you win most and least with', () => {
  const list = [
    game(['e4', 'e5', 'Nf3', 'Nc6'], '1-0'),
    game(['e4', 'e5', 'Nf3', 'Nc6'], '1-0'),
    game(['e4', 'e5', 'Nf3', 'Nc6'], '1/2-1/2'),
    game(['d4', 'd5'], '0-1'),
    game(['d4', 'd5'], '0-1'),
    game(['d4', 'd5'], '1-0'),
  ];
  const tree = buildTree(list, 'w');

  it('finds the node for a line, and nothing for a line never played', () => {
    expect(nodeAt(tree, ['e4'])?.games).toBe(3);
    expect(nodeAt(tree, ['h4'])).toBeUndefined();
    expect(nodeAt(tree, ['e4', 'Ke7?'])).toBeUndefined();
  });

  it('puts the lines you win most with first and the worst last, by their moves, once each', () => {
    const { best, worst } = bestAndWorst(tree, 6);
    expect(best.map((n) => lineText(n.line))).toEqual(['1.e4 e5']);
    expect(best[0].win).toBeCloseTo(2 / 3);
    expect(worst.map((n) => lineText(n.line))).toEqual(['1.d4 d5']);
  });

  it('leaves out lines with too few games', () => {
    const { best, worst } = bestAndWorst(tree, 100);
    expect(best).toEqual([]);
    expect(worst).toEqual([]);
  });
});

describe("the coach's line on a position", () => {
  const london = ['d4', 'd5', 'Bf4'];
  const list = [
    game([...london, 'c5', 'e3'], '0-1'),
    game([...london, 'c5', 'e3'], '0-1'),
    game([...london, 'Nf6', 'e3'], '1-0'),
    game(['d4', 'd5', 'c4', 'e6'], '1-0'),
    game(['d4', 'd5', 'c4', 'e6'], '1-0'),
  ];
  const tree = buildTree(list, 'w');
  const note = (line: string[]) => positionNote(tree, nodeAt(tree, line), line);

  it('says what you usually play, how it went, and when another of your moves goes better', () => {
    expect(note([])).toBe("You've always played pawn to d4 here, and won 3 of 5.");
    expect(note(['d4', 'd5'])).toBe('You usually play bishop to f4, and won 1 of 3. Pawn to c4 goes better: won 2 of 2.');
  });

  it('says what they usually play and which of their moves you struggle against', () => {
    expect(note(london)).toBe('They usually play pawn to c5 (2 of 3 games). You struggle after pawn to c5: won 0 of 2.');
  });

  it("doesn't say always when some games ended at that position", () => {
    const t = buildTree([game(['e4', 'e5', 'Bc4', 'Nc6'], '0-1'), game(['e4', 'e5'], '1-0')], 'w');
    expect(positionNote(t, nodeAt(t, ['e4', 'e5']), ['e4', 'e5'])).toBe(
      'You played bishop to c4 in 1 of the 2 games here, and won 0 of 1. The other one ended here.',
    );
  });

  it('says when no game went this way', () => {
    expect(note(['e4'])).toBe('None of your games went this way. Tap Back.');
  });
});

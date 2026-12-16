// The same games give the same numbers on every screen: the Stats totals, the
// Stats rows by colour and by first moves, and the opening explorer's rows.
import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { START_FEN } from './chess/utils';
import type { GameRecord } from './storage/db';
import { buildTree, lineText, nodeAt } from './explorer';
import { computeStats, type StatGame } from './stats';

let n = 0;
function game(sans: string[], result: GameRecord['result'], color: 'w' | 'b'): StatGame {
  const c = new Chess();
  const moves = sans.map((s) => {
    const m = c.move(s);
    return m.from + m.to + (m.promotion ?? '');
  });
  n++;
  const g = {
    id: `g${n}`,
    createdAt: Date.UTC(2026, 10, 1) + n * 3600_000,
    source: 'import',
    white: { name: color === 'w' ? 'me' : 'them' },
    black: { name: color === 'b' ? 'me' : 'them' },
    result,
    startFen: START_FEN,
    moves,
    sans,
    pgn: '',
    timeControl: 'rapid',
    userColor: color,
  } as GameRecord;
  return { game: g, color };
}

describe('every screen counts the same games the same way', () => {
  const R: GameRecord['result'][] = ['1-0', '0-1', '1/2-1/2'];
  const lines = [
    ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'],
    ['e4', 'c5', 'Nf3', 'd6'],
    ['d4', 'd5', 'c4', 'e6'],
    ['d4', 'Nf6', 'c4', 'g6'],
    ['c4', 'Nf6', 'd4', 'g6'],
    ['e4', 'e5', 'Nf3', 'Nf6'],
    ['d4', 'e5'],
  ];
  const list: StatGame[] = [];
  for (let i = 0; i < 60; i++) list.push(game(lines[i % lines.length], R[(i * 7) % 3], i % 3 === 0 ? 'b' : 'w'));
  const stats = computeStats(list);
  const trees = { w: buildTree(list, 'w'), b: buildTree(list, 'b') };
  const root = (c: 'w' | 'b') => trees[c].nodes.get(trees[c].root)!;
  const counts = (x: { w: number; d: number; l: number }) => [x.w, x.d, x.l];

  it('the totals match the explorer, White and Black together', () => {
    expect(stats.overall.games).toBe(60);
    expect(root('w').games + root('b').games).toBe(stats.overall.games);
    for (const k of ['w', 'd', 'l'] as const) expect(root('w')[k] + root('b')[k]).toBe(stats.overall[k]);
  });

  it('the rows by colour match the explorer for each colour', () => {
    for (const c of ['w', 'b'] as const) {
      const row = stats.byColor.find((b) => b.key === c)!;
      expect(counts(row.wdl)).toEqual(counts(root(c)));
    }
  });

  it("the first-moves rows match the explorer's rows for the same moves", () => {
    expect(stats.openings.length).toBeGreaterThan(0);
    for (const o of stats.openings) {
      const sans = o.name.replace('1.', '').split(' ');
      const node = nodeAt(trees[o.color], sans)!;
      expect(lineText(node.line)).toBe(o.name);
      expect(counts(node)).toEqual(counts(o.wdl));
      expect(node.win).toBeCloseTo(o.wdl.w / o.wdl.games);
      if (o.accuracy == null) expect(node.acc).toBeNull();
      else expect(node.acc).toBeCloseTo(o.accuracy);
    }
  });
});

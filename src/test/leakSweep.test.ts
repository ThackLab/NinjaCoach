// Prints the opening explorer's leak cards for a benchmark set of games, to read
// the wording. Run with LEAKS=1 BENCH_DIR=<folder with games.json and deep.json>.
import { it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Color } from 'chess.js';
import { buildReview } from '../lib/review/review';
import type { PositionEval } from '../lib/review/types';
import { START_FEN } from '../lib/chess/utils';
import { buildTree, findLeaks, lineText } from '../lib/explorer';
import type { GameRecord } from '../lib/storage/db';
import type { StatGame } from '../lib/stats';

it.skipIf(!process.env.LEAKS)('opening leaks for every game', () => {
  const dir = process.env.BENCH_DIR!;
  const games: string[][] = JSON.parse(readFileSync(`${dir}/games.json`, 'utf8'));
  const deep: PositionEval[][] = JSON.parse(readFileSync(`${dir}/deep.json`, 'utf8'));
  for (const color of ['w', 'b'] as Color[]) {
    const list: StatGame[] = games.map((moves, g) => ({
      game: {
        id: `g${g}`,
        createdAt: g,
        source: 'import',
        white: { name: 'White' },
        black: { name: 'Black' },
        result: (['1-0', '0-1', '1/2-1/2'] as const)[g % 3],
        startFen: START_FEN,
        moves,
        sans: [],
        pgn: '',
        userColor: color,
      } as GameRecord,
      color,
      review: buildReview({ startFen: START_FEN, moves }, deep[g], { depth: 20 }),
    }));
    const tree = buildTree(list, color);
    console.log(`\n=== as ${color}`);
    for (const l of findLeaks(tree)) console.log(`[${l.kind}] ${lineText([...l.node.line, l.edge.san])}\n   ${l.why}`);
  }
});

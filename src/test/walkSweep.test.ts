// Builds the coach's notes for every game in a benchmark set, from both sides,
// and prints them with the phrases that repeat most, to read for filler.
// Run with WALK=1 BENCH_DIR=<folder with games.json and deep.json from reviewSpeed>.
import { it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Chess, type Color } from 'chess.js';
import { buildReview } from '../lib/review/review';
import type { PositionEval } from '../lib/review/types';
import { START_FEN, playUci } from '../lib/chess/utils';
import { buildScript } from '../lib/coach/walkthrough';
import type { GameRecord } from '../lib/storage/db';

it.skipIf(!process.env.WALK)('coach notes for every game', () => {
  const dir = process.env.BENCH_DIR!;
  const games: string[][] = JSON.parse(readFileSync(`${dir}/games.json`, 'utf8'));
  const deep: PositionEval[][] = JSON.parse(readFileSync(`${dir}/deep.json`, 'utf8'));
  const lines: string[] = [];
  for (let g = 0; g < games.length; g++) {
    const review = buildReview({ startFen: START_FEN, moves: games[g] }, deep[g], { depth: 20 });
    for (const color of ['w', 'b'] as Color[]) {
      const game = {
        id: `g${g}`,
        white: { name: 'White' },
        black: { name: 'Black' },
        result: '1-0',
        startFen: START_FEN,
        moves: games[g],
        userColor: color,
      } as unknown as GameRecord;
      const script = buildScript(game, review, color);
      // Every card's moves play from its board, and no two cards in a game say the same thing.
      for (const s of script.steps) {
        const c = new Chess(s.fen);
        for (const u of s.moves ?? []) if (!playUci(c, u)) throw new Error(`game ${g}: ${u} doesn't play from ${s.fen}`);
        if (!s.say.trim()) throw new Error(`game ${g}: an empty note`);
      }
      // Only the biggest moves to improve, each as your move then the better move from the same position.
      if (script.moments.length > 5) throw new Error(`game ${g}: ${script.moments.length} moments`);
      if (script.moments.some((m) => !['miss', 'mistake', 'blunder'].includes(m.cls))) throw new Error(`game ${g}: a moment that isn't a slip`);
      for (const [i, s] of script.steps.entries()) {
        if (s.kind !== 'better') continue;
        const mv = script.steps[i - 1];
        if (mv?.kind !== 'move' || mv.fen !== s.fen || mv.moment !== s.moment)
          throw new Error(`game ${g}: a better move without your move before it`);
      }
      const says = script.steps.map((s) => s.say);
      if (new Set(says).size !== says.length) throw new Error(`game ${g}: a note is said twice`);
      if (process.env.WALK === 'all' || g < +(process.env.SHOW ?? 3)) console.log(`\n=== game ${g} as ${color}`);
      for (const s of script.steps) {
        lines.push(s.say);
        if (process.env.WALK === 'all' || g < +(process.env.SHOW ?? 3))
          console.log(`  [${s.head?.text ?? ''}${s.head?.sub ? ` / ${s.head.sub}` : ''}] ${s.say}`);
      }
    }
  }
  // Phrases of 3 to 5 words, by how many notes use them.
  const count = new Map<string, number>();
  for (const l of lines) {
    const w = l
      .toLowerCase()
      .replace(/[^a-z' ]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    const seen = new Set<string>();
    for (let n = 3; n <= 5; n++) for (let i = 0; i + n <= w.length; i++) seen.add(w.slice(i, i + n).join(' '));
    for (const p of seen) count.set(p, (count.get(p) ?? 0) + 1);
  }
  const top = [...count].sort((a, b) => b[1] - a[1]).slice(0, +(process.env.TOP ?? 40));
  console.log(`\n${lines.length} notes. Most repeated phrases:`);
  for (const [p, n] of top) console.log(`  ${n}\t${p}`);
  const words = new Set(
    lines
      .join(' ')
      .toLowerCase()
      .match(/[a-z']+/g),
  );
  console.log(`distinct words: ${words.size}`);
});

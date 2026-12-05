// Prints the coach's walkthrough script for a game (SCRIPT_DEMO=1), with the
// moves each step plays, to read the words against the board.
import { it } from 'vitest';
import { Chess } from 'chess.js';
import { nodeEngine } from './nodeEngine';
import { analysePositions, buildReview } from '../lib/review/review';
import { buildScript } from '../lib/coach/walkthrough';
import { START_FEN, playUci } from '../lib/chess/utils';
import type { GameRecord } from '../lib/storage/db';

it.skipIf(!process.env.SCRIPT_DEMO)('walkthrough script', { timeout: 600_000 }, async () => {
  const sans = (process.env.SANS ?? 'e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5 Bxd1 Kxd1 dxe5 Bxf7+ Kxf7 Rf1+ Nf6 d3 Nc6 Bg5 Qd6 Bxf6 Qxf6 Rxf6+ Kxf6').split(
    ' ',
  );
  const c = new Chess();
  const moves = sans.map((s) => {
    const m = c.move(s);
    return m.from + m.to + (m.promotion ?? '');
  });
  const engines = Array.from({ length: 4 }, () => nodeEngine({ Hash: 32 }));
  const input = { startFen: START_FEN, moves };
  const positions = await analysePositions(input, { engines, depth: 14, multipv: 3, maxTimeMs: 4000 });
  const review = buildReview(input, positions, { depth: 14, userColor: 'w' });
  const game = {
    id: 'g',
    createdAt: 0,
    source: 'import',
    white: { name: 'Me' },
    black: { name: 'Opp', elo: 500 },
    result: '0-1',
    termination: 'resignation',
    startFen: START_FEN,
    moves,
    sans,
    pgn: '',
    userColor: 'w',
  } as GameRecord;
  const script = buildScript(game, review, 'w', { habit: 'Hanging pieces' });
  for (const s of script.steps) {
    const b = new Chess(s.fen);
    const played = (s.moves ?? []).map((u) => playUci(b, u)?.san ?? u).join(' ');
    console.log(`[${s.head?.text ?? ''}] ${played ? `{${played}} ` : ''}${s.arrow ? `(arrow ${s.arrow.tone}) ` : ''}${s.say}`);
  }
  engines.forEach((e) => e.terminate());
});

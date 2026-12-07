// How fast the quick review is, and how much it agrees with a deep review,
// for different ways of running it. Run with SPEED=1 BENCH_DIR=<folder>.
//
// Games between human-like bots (900 against 1100, so there are real mistakes
// and real good moves) are played once and kept in BENCH_DIR, with a deep
// review of each (depth 20, three lines) as the answer key. Each version of the
// quick review is then timed on the same games. SCALE divides every time limit,
// to act like a phone that many times slower than this machine; POOL is how
// many engines run side by side (3 on a phone).
import { it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Chess } from 'chess.js';
import { nodeEngine } from './nodeEngine';
import { chooseBotMove } from '../lib/bots/brain';
import type { BotProfile } from '../lib/bots/bots';
import { analysePositions, buildReview, keyMoves, suspiciousPositions } from '../lib/review/review';
import type { Classification, GameReview, PositionEval } from '../lib/review/types';
import { START_FEN, playUci } from '../lib/chess/utils';
import type { Engine } from '../lib/engine/engine';

const KEY: Classification[] = ['brilliant', 'great', 'mistake', 'miss', 'blunder'];
const bot = (elo: number): BotProfile => ({ id: `b${elo}`, name: `B${elo}`, elo, avatar: '', tint: '', style: 'balanced', tagline: '', bio: '' });

interface Pass {
  depth: number;
  multipv: number;
  maxTimeMs: number;
}
interface Plan {
  name: string;
  pass: Pass;
  check?: Pass & { max: number; /** Lines at the positions before the key moves (where the coach shows alternatives). */ keyMpv?: number };
  order: 'stretches' | 'shared';
  /** No separate consistency pass: its positions go into the key-moment check. */
  merge?: boolean;
}

const PLANS: Plan[] = [
  {
    name: 'A now',
    pass: { depth: 12, multipv: 2, maxTimeMs: 1500 },
    check: { depth: 16, multipv: 3, maxTimeMs: 5000, max: 40 },
    order: 'shared',
  },
  {
    name: 'B stretches',
    pass: { depth: 12, multipv: 2, maxTimeMs: 1500 },
    check: { depth: 16, multipv: 3, maxTimeMs: 5000, max: 40 },
    order: 'stretches',
  },
  {
    name: 'C 2 lines',
    pass: { depth: 12, multipv: 2, maxTimeMs: 1500 },
    check: { depth: 16, multipv: 2, keyMpv: 3, maxTimeMs: 5000, max: 40 },
    order: 'stretches',
  },
  {
    name: 'D d15 3s',
    pass: { depth: 12, multipv: 2, maxTimeMs: 1500 },
    check: { depth: 15, multipv: 2, keyMpv: 3, maxTimeMs: 3000, max: 40 },
    order: 'stretches',
  },
  {
    name: 'E d11',
    pass: { depth: 11, multipv: 2, maxTimeMs: 1200 },
    check: { depth: 15, multipv: 2, keyMpv: 3, maxTimeMs: 3000, max: 40 },
    order: 'stretches',
  },
  {
    name: 'F 1 line',
    pass: { depth: 12, multipv: 1, maxTimeMs: 1500 },
    check: { depth: 15, multipv: 2, keyMpv: 3, maxTimeMs: 3000, max: 40 },
    order: 'stretches',
  },
  {
    name: 'G merged',
    pass: { depth: 12, multipv: 2, maxTimeMs: 1500 },
    check: { depth: 15, multipv: 2, keyMpv: 3, maxTimeMs: 3000, max: 40 },
    order: 'stretches',
    merge: true,
  },
  {
    name: 'H 30 pos',
    pass: { depth: 12, multipv: 2, maxTimeMs: 1500 },
    check: { depth: 15, multipv: 2, keyMpv: 3, maxTimeMs: 3000, max: 30 },
    order: 'stretches',
    merge: true,
  },
  {
    name: 'I 1 line',
    pass: { depth: 12, multipv: 1, maxTimeMs: 1500 },
    check: { depth: 15, multipv: 2, keyMpv: 3, maxTimeMs: 3000, max: 40 },
    order: 'stretches',
    merge: true,
  },
];

/** Counts the work the engines do (nodes searched), which is the same on any machine. */
function counting(engines: Engine[]) {
  let nodes = 0;
  let searches = 0;
  const wrapped = engines.map(
    (e) =>
      ({
        search: (req: Parameters<Engine['search']>[0]) => {
          const h = e.search(req);
          return {
            stop: h.stop,
            promise: h.promise.then((r) => {
              searches++;
              nodes += Math.max(0, ...r.lines.map((l) => l.nodes ?? 0));
              return r;
            }),
          };
        },
        get isDead() {
          return e.isDead;
        },
      }) as unknown as Engine,
  );
  return { wrapped, nodes: () => nodes, searches: () => searches };
}

async function play(engine: Engine, seed: number): Promise<string[]> {
  let s = seed;
  const rng = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const moves: string[] = [];
  const c = new Chess();
  const sides = [bot(900), bot(1100)];
  while (!c.isGameOver() && moves.length < 100) {
    const m = await chooseBotMove(engine, { startFen: START_FEN, moves, bot: sides[moves.length % 2], rng });
    playUci(c, m.uci);
    moves.push(m.uci);
  }
  return moves;
}

/** Time in each part of the quick review (first pass with any consistency pass; key-moment check). */
const passMs = { first: 0, check: 0, lastFirst: 0 };

async function quick(engines: Engine[], moves: string[], plan: Plan, scale: number) {
  const input = { startFen: START_FEN, moves };
  const p = { ...plan.pass, maxTimeMs: plan.pass.maxTimeMs / scale };
  const t0 = Date.now();
  let positions: PositionEval[] = await analysePositions(input, { engines, ...p, order: plan.order, consistency: !plan.merge });
  passMs.lastFirst = Date.now() - t0;
  passMs.first += passMs.lastFirst;
  let r = buildReview(input, positions, { depth: p.depth });
  if (plan.check) {
    const c = plan.check;
    const plies = keyMoves(r, positions, c.max);
    const keyBefore = new Set(plies);
    const extra = plan.merge ? suspiciousPositions(moves, positions) : [];
    const only = [...new Set([...plies.flatMap((x) => [x, x + 1]), ...extra])].sort((a, b) => a - b);
    if (only.length)
      positions = await analysePositions(input, {
        engines,
        depth: c.depth,
        multipv: c.multipv,
        multipvAt: c.keyMpv ? (i) => (keyBefore.has(i) ? c.keyMpv! : c.multipv) : undefined,
        maxTimeMs: c.maxTimeMs / scale,
        only,
        prior: positions,
        order: plan.order,
      });
    r = buildReview(input, positions, { depth: p.depth });
    passMs.check += Date.now() - t0 - passMs.lastFirst;
  }
  return r;
}

function agree(a: GameReview, ref: GameReview) {
  let tp = 0,
    fp = 0,
    fn = 0,
    same = 0;
  for (let i = 0; i < ref.moves.length; i++) {
    const x = a.moves[i].classification,
      y = ref.moves[i].classification;
    if (x === y) same++;
    const kx = KEY.includes(x),
      ky = KEY.includes(y);
    if (kx && ky && x === y) tp++;
    else {
      if (kx) fp++;
      if (ky) fn++;
    }
  }
  return {
    tp,
    fp,
    fn,
    same,
    total: ref.moves.length,
    acc: (Math.abs(a.white.accuracy - ref.white.accuracy) + Math.abs(a.black.accuracy - ref.black.accuracy)) / 2,
  };
}

it.skipIf(!process.env.SPEED)('quick review speed', { timeout: 6 * 3_600_000 }, async () => {
  const dir = process.env.BENCH_DIR!;
  mkdirSync(dir, { recursive: true });
  const scale = +(process.env.SCALE ?? 3);
  const pool = +(process.env.POOL ?? 3);
  const n = +(process.env.GAMES ?? 5);

  // The games, and the answer key: played and reviewed once, then kept.
  const gamesFile = `${dir}/games.json`;
  const deepFile = `${dir}/deep.json`;
  const games: string[][] = existsSync(gamesFile) ? JSON.parse(readFileSync(gamesFile, 'utf8')) : [];
  const deep: PositionEval[][] = existsSync(deepFile) ? JSON.parse(readFileSync(deepFile, 'utf8')) : [];
  if (games.length < n || deep.length < n) {
    const engines = Array.from({ length: 4 }, () => nodeEngine({ Hash: 32 }));
    for (let g = games.length; g < n; g++) games.push(await play(engines[0], 11 + g * 7919));
    writeFileSync(gamesFile, JSON.stringify(games));
    for (let g = deep.length; g < n; g++) {
      const t = Date.now();
      deep.push(await analysePositions({ startFen: START_FEN, moves: games[g] }, { engines, depth: 20, multipv: 3, maxTimeMs: 12000 }));
      writeFileSync(deepFile, JSON.stringify(deep));
      console.log(`answer key ${g + 1}/${n}: ${games[g].length} plies, ${((Date.now() - t) / 1000).toFixed(0)}s`);
    }
    engines.forEach((e) => e.terminate());
  }
  const refs = games.slice(0, n).map((moves, g) => buildReview({ startFen: START_FEN, moves }, deep[g], { depth: 20 }));

  const only = process.env.PLANS?.split(',');
  for (const plan of PLANS.filter((p) => !only || only.some((o) => p.name.startsWith(o)))) {
    // Fresh engines for each version, so none starts with another's hash table.
    const engines = Array.from({ length: pool }, () => nodeEngine({ Hash: 16 }));
    const { wrapped, nodes, searches } = counting(engines);
    const t = { ms: 0, tp: 0, fp: 0, fn: 0, same: 0, total: 0, acc: 0 };
    passMs.first = passMs.check = 0;
    for (let g = 0; g < n; g++) {
      const t0 = Date.now();
      const r = await quick(wrapped, games[g], plan, scale);
      t.ms += Date.now() - t0;
      const a = agree(r, refs[g]);
      t.tp += a.tp;
      t.fp += a.fp;
      t.fn += a.fn;
      t.same += a.same;
      t.total += a.total;
      t.acc += a.acc;
    }
    engines.forEach((e) => e.terminate());
    const recall = t.tp / Math.max(1, t.tp + t.fn);
    const precision = t.tp / Math.max(1, t.tp + t.fp);
    console.log(
      `${plan.name.padEnd(12)} ${(t.ms / 1000 / n).toFixed(1).padStart(5)}s/game  ${(nodes() / 1e6 / n).toFixed(1).padStart(5)}M nodes/game ${Math.round(searches() / n)} searches (pass ${(passMs.first / 1000 / n).toFixed(1)}s, check ${(passMs.check / 1000 / n).toFixed(1)}s) | same class ${((100 * t.same) / t.total).toFixed(1)}% | key moments found ${(100 * recall).toFixed(0)}%, right ${(100 * precision).toFixed(0)}% | accuracy off ${(t.acc / n).toFixed(1)}`,
    );
  }
});

import { describe, expect, it } from 'vitest';
import type { Engine } from '../engine/engine';
import { analysePositions } from './review';

/** A stand-in engine: answers every position with one line, or nothing (a dead engine). */
function fake(works: boolean) {
  let calls = 0;
  const engine = {
    get isDead() {
      return !works;
    },
    search: () => {
      calls++;
      const lines = works ? [{ multipv: 1, depth: 12, score: { type: 'cp', value: 20 }, pv: ['e2e4'] }] : [];
      return { promise: Promise.resolve({ bestmove: works ? 'e2e4' : null, lines, depth: works ? 12 : 0, fen: '' }), stop: () => {} };
    },
  };
  return { engine: engine as unknown as Engine, calls: () => calls };
}

const game = { startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', moves: ['e2e4', 'e7e5', 'g1f3'] };

describe('a review when an engine dies', () => {
  it('carries on with a fresh engine and has an answer for every position', async () => {
    const dead = fake(false);
    const fresh = fake(true);
    // The first position goes to the dead engine; after that the slot holds a fresh one.
    let asked = 0;
    const res = await analysePositions(game, {
      engines: [dead.engine],
      engineAt: () => (asked++ === 0 ? dead.engine : fresh.engine),
      depth: 12,
      multipv: 1,
    });
    expect(dead.calls()).toBe(1);
    expect(res).toHaveLength(4);
    for (const p of res) expect(p.lines.length).toBeGreaterThan(0);
  });

  it('stops with an error rather than keeping a review with holes in it', async () => {
    const dead = fake(false);
    await expect(analysePositions(game, { engines: [dead.engine], engineAt: () => dead.engine, depth: 12, multipv: 1 })).rejects.toThrow(
      'The engine stopped working',
    );
  });
});

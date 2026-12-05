import { describe, expect, it, vi } from 'vitest';
import { Engine, type Transport } from './engine';

/** An engine that starts up fine, then never finishes a search (a hung or crashed worker). */
function hangingEngine() {
  let listener: (l: string) => void = () => {};
  const sent: string[] = [];
  const t: Transport = {
    post(cmd) {
      sent.push(cmd);
      if (cmd === 'uci') queueMicrotask(() => listener('uciok'));
      if (cmd === 'isready') queueMicrotask(() => listener('readyok'));
      // 'go' and 'stop' get no answer.
    },
    onLine: (cb) => (listener = cb),
    terminate: () => sent.push('TERMINATED'),
  };
  return { engine: new Engine(t), sent, kill: () => listener('__engine_dead__') };
}

describe('an engine that stops answering', () => {
  it('gives up after the search time, so nothing waits forever', async () => {
    vi.useFakeTimers();
    const { engine, sent } = hangingEngine();
    const p = engine.analyse({ fen: '8/8/8/8/8/8/8/K6k w - - 0 1', limits: { depth: 14, movetime: 2500 } });
    await vi.advanceTimersByTimeAsync(2500 + 6000 + 3000 + 100);
    const r = await p;
    expect(r.bestmove).toBeNull();
    expect(engine.isDead).toBe(true);
    expect(sent).toContain('stop');
    expect(sent).toContain('TERMINATED');
    // Anything asked of it afterwards answers at once.
    expect((await engine.analyse({ fen: '8/8/8/8/8/8/8/K6k w - - 0 1', limits: { depth: 5 } })).bestmove).toBeNull();
    vi.useRealTimers();
  });
  it('releases a search when its worker dies', async () => {
    const { engine, kill } = hangingEngine();
    const p = engine.analyse({ fen: '8/8/8/8/8/8/8/K6k w - - 0 1', limits: { depth: 14, movetime: 2500 } });
    await new Promise((r) => setTimeout(r, 10));
    kill();
    expect((await p).bestmove).toBeNull();
    expect(engine.isDead).toBe(true);
  });
  it('answers a waiting search when the engine is swapped for a new one', async () => {
    const { engine } = hangingEngine();
    const p = engine.analyse({ fen: '8/8/8/8/8/8/8/K6k w - - 0 1', limits: { depth: 14, movetime: 2500 } });
    await new Promise((r) => setTimeout(r, 10));
    engine.terminate();
    expect((await p).bestmove).toBeNull();
  });
  it("doesn't let an endless search that won't stop hold up the next one", async () => {
    vi.useFakeTimers();
    const { engine } = hangingEngine();
    const endless = engine.search({ fen: '8/8/8/8/8/8/8/K6k w - - 0 1', limits: { infinite: true } });
    const next = engine.analyse({ fen: '8/8/8/8/8/8/8/K6k w - - 0 1', limits: { depth: 14, movetime: 2500 } });
    await vi.advanceTimersByTimeAsync(50);
    endless.stop();
    await vi.advanceTimersByTimeAsync(5100);
    expect((await endless.promise).bestmove).toBeNull();
    expect((await next).bestmove).toBeNull();
    expect(engine.isDead).toBe(true);
    vi.useRealTimers();
  });
});

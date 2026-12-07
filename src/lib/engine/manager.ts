import { Engine, workerTransport } from './engine';
import { isMobile } from '../platform';

const base = import.meta.env.BASE_URL;

export const canUseThreads = () => typeof self !== 'undefined' && self.crossOriginIsolated === true && (navigator.hardwareConcurrency ?? 1) > 1;

export function engineUrl(threaded: boolean) {
  return `${base}engine/stockfish-18-lite${threaded ? '' : '-single'}.js`;
}

export function hardwareThreads() {
  return Math.max(1, navigator.hardwareConcurrency ?? 2);
}

function createEngine(opts: { threaded?: boolean; hash?: number; threads?: number } = {}) {
  const threaded = !!opts.threaded && canUseThreads();
  const initial: Record<string, string | number | boolean> = { Hash: opts.hash ?? 32 };
  if (threaded) initial.Threads = Math.max(1, opts.threads ?? hardwareThreads() - 1);
  // If the multi-threaded build can't start, the single-threaded one takes over (without the Threads option).
  const fallback = threaded ? { url: engineUrl(false), adapt: (cmd: string) => (cmd.startsWith('setoption name Threads ') ? null : cmd) } : undefined;
  return new Engine(workerTransport(engineUrl(threaded), fallback), initial);
}

let analysisEngine: Engine | null = null;
let analysisConfig = '';
let botEngine: Engine | null = null;

export interface AnalysisEngineConfig {
  threads: number;
  hash: number;
}

/** Long-lived engine for the interactive analysis board and hints. */
export function getAnalysisEngine(want?: AnalysisEngineConfig): Engine {
  // Without a particular set-up asked for, the one already running will do.
  if (!want && analysisEngine && !analysisEngine.isDead) return analysisEngine;
  // Phones run several engines at once (the reviews, Sensei): this one keeps its memory down there.
  const cfg = want ?? { threads: hardwareThreads() - 1, hash: isMobile ? 32 : 64 };
  const key = `${cfg.threads}/${cfg.hash}`;
  if (analysisEngine && (analysisConfig !== key || analysisEngine.isDead)) {
    analysisEngine.terminate();
    analysisEngine = null;
  }
  if (!analysisEngine) {
    analysisEngine = createEngine({ threaded: cfg.threads > 1, threads: cfg.threads, hash: cfg.hash });
    analysisConfig = key;
  }
  return analysisEngine;
}

/** Separate engine for bot moves so analysis settings never leak into play. */
export function getBotEngine(): Engine {
  if (!botEngine || botEngine.isDead) botEngine = createEngine({ hash: 32 });
  return botEngine;
}

/** A single-threaded engine for background work. */
export function createSingleEngine(hash = 32): Engine {
  return createEngine({ hash });
}

/** A pool of single-threaded engines for batch work such as full-game review. */
export class EnginePool {
  readonly engines: Engine[];
  constructor(
    size: number,
    private hash = 32,
  ) {
    this.engines = Array.from({ length: Math.max(1, size) }, () => createEngine({ hash }));
  }
  get size() {
    return this.engines.length;
  }
  async ready() {
    await Promise.all(this.engines.map((e) => e.ready));
  }
  /** The engine in slot `k`, replaced with a fresh one if it has died. */
  at(k: number): Engine {
    if (this.engines[k].isDead) {
      this.engines[k].terminate();
      this.engines[k] = createEngine({ hash: this.hash });
    }
    return this.engines[k];
  }
  terminate() {
    for (const e of this.engines) e.terminate();
  }
}

export function defaultPoolSize() {
  const n = hardwareThreads();
  // Each engine holds its own WASM heap and hash table (about 100 MB): phones with plenty of
  // memory (the browser reports 8 GB or more) run four side by side, small ones two, the rest three.
  const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 4;
  const phone = memory >= 8 && n >= 8 ? 4 : memory <= 2 ? 2 : 3;
  return Math.min(isMobile ? phone : 6, Math.max(1, n - 1));
}

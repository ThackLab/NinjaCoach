// `#/openings`: the opening explorer, from your own games. Step through the
// positions you reach with the buttons under the board (or swipe it, or the
// arrow keys): back, forward, start and end, and forward again after going
// back retraces the line you were on. The board and the buttons stay at the
// top while the moves played there (yours and theirs, with how often you won
// after each and your accuracy on your own), the lines you win most and least
// with and the moves that cost you scroll underneath. Lines go by move order,
// so the numbers add up: the games on a move's row are the games after it.
// Who moves what is never left to notation: the bar over the board says whose
// move it is, and every move shows its piece in that side's colour, in words.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Color } from 'chess.js';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { Board } from '../components/Board';
import { PieceTile } from '../components/Rich';
import { PageHead, SectionTitle } from '../components/ui';
import { Segmented } from '../components/Widgets';
import { movedPiece, moveWords, withoutPiece } from '../lib/chess/words';
import { bestAndWorst, buildTree, findLeaks, nodeAt, type ExplorerEdge, type Leak } from '../lib/explorer';
import { navigate } from '../lib/router';
import { useStatGames } from '../state/statGames';
import { useSync } from '../state/sync';
import { WdlBar } from './Stats';
import { GamePickers } from '../components/Pickers';

const pct = (x: number) => `${Math.round(x * 100)}%`;

const LEAK_LABEL: Record<Leak['kind'], string> = {
  costs: 'Your move · costing you',
  works: "Your move · works, but there's better",
  theirs: 'Their move · you struggle against it',
};

/** Where you are: the line you've walked, and how far along it the board is. */
interface Walk {
  path: string[];
  at: number;
}

export function ExplorerPage() {
  const all = useStatGames();
  const keep = useSync((s) => s.keep);
  const [color, setColor] = useState<Color>('w');
  const [walk, setWalk] = useState<Walk>({ path: [], at: 0 });
  const tree = useMemo(() => (all ? buildTree(all, color) : null), [all, color]);
  const leaks = useMemo(() => (tree ? findLeaks(tree) : []), [tree]);
  const total = tree?.nodes.get(tree.root)?.games ?? 0;
  const table = useMemo(() => (tree ? bestAndWorst(tree, total) : { best: [], worst: [] }), [tree, total]);
  const line = useMemo(() => walk.path.slice(0, walk.at), [walk]);

  const pos = useMemo(() => {
    const c = new Chess();
    let last: { from: string; to: string } | undefined;
    for (const san of line) {
      const m = c.move(san);
      last = { from: m.from, to: m.to };
    }
    return { fen: c.fen(), last, turn: c.turn() };
  }, [line]);
  const node = tree ? nodeAt(tree, line) : undefined;
  const parentEdge = useMemo(() => {
    if (!tree || !line.length) return undefined;
    return nodeAt(tree, line.slice(0, -1))?.moves.find((e) => e.san === line[line.length - 1]);
  }, [tree, line]);

  const shapes = useMemo<DrawShape[]>(() => {
    if (!node?.best) return [];
    return [{ orig: node.best.uci.slice(0, 2) as Key, dest: node.best.uci.slice(2, 4) as Key, brush: 'green' }];
  }, [node]);

  // Moving along. Forward retraces the line you were on; past its end it follows the move
  // you (or they) played most here.
  const nav = useRef({ back: () => {}, forward: () => {}, start: () => {}, end: () => {} });
  const canBack = walk.at > 0;
  const nextMove = walk.at < walk.path.length ? walk.path[walk.at] : node?.moves[0]?.san;
  nav.current = {
    back: () => setWalk((w) => ({ ...w, at: Math.max(0, w.at - 1) })),
    start: () => setWalk((w) => ({ ...w, at: 0 })),
    forward: () => {
      if (!nextMove) return;
      setWalk((w) => (w.at < w.path.length ? { ...w, at: w.at + 1 } : { path: [...w.path, nextMove], at: w.at + 1 }));
    },
    end: () => {
      if (!tree) return;
      setWalk((w) => {
        if (w.at < w.path.length) return { ...w, at: w.path.length };
        // Already at the end: follow the most played moves while more than one game went that way
        // (or, from where your games split, the one game's moves to where it leaves the tree).
        const follow = (min: number) => {
          const path = [...w.path];
          for (let n = nodeAt(tree, path); n && path.length < 40;) {
            const e = n.moves[0];
            if (!e || e.games < min) break;
            path.push(e.san);
            n = tree.nodes.get(e.to);
          }
          return path;
        };
        let path = follow(2);
        if (path.length === w.path.length) path = follow(1);
        return { path, at: path.length };
      });
    },
  };
  const go = (san: string) =>
    setWalk((w) => (w.path[w.at] === san ? { ...w, at: w.at + 1 } : { path: [...w.path.slice(0, w.at), san], at: w.at + 1 }));
  const show = (path: string[], at = path.length) => setWalk({ path, at });

  // The arrow keys, on a keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      const act = { ArrowLeft: 'back', ArrowRight: 'forward', Home: 'start', End: 'end' }[e.key] as keyof typeof nav.current | undefined;
      if (!act) return;
      e.preventDefault();
      nav.current[act]();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Swipe the board: left for forward, right for back.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touch.current = t ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = touch.current;
    const t = e.changedTouches[0];
    touch.current = null;
    if (!s || !t) return;
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0) nav.current.forward();
    else nav.current.back();
  };

  // Keep the current move in view in the strip of moves.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = strip.current;
    const on = el?.querySelector<HTMLElement>('.ex-tok.on');
    if (!el) return;
    if (!on) {
      el.scrollLeft = 0;
      return;
    }
    const left = on.offsetLeft - el.offsetLeft;
    if (left < el.scrollLeft + 8) el.scrollLeft = Math.max(0, left - 24);
    else if (left + on.offsetWidth > el.scrollLeft + el.clientWidth - 8) el.scrollLeft = left + on.offsetWidth - el.clientWidth + 24;
  }, [walk]);

  if (!all || !tree) return <div className="page narrow">Loading…</div>;

  const yourTurn = pos.turn === color;
  const side = pos.turn === 'w' ? 'White' : 'Black';

  return (
    <div className="page narrow explorer">
      <PageHead
        title="Opening explorer"
        sub={`Your ${keep ? `last ${keep}` : 'games, all of them'}${keep ? ' games' : ''} as ${color === 'w' ? 'White' : 'Black'}`}
        back="/stats"
      />
      <div className="ex-controls">
        <Segmented
          value={color}
          onChange={(c) => {
            setColor(c);
            show([]);
          }}
          options={[
            { value: 'w', label: 'White' },
            { value: 'b', label: 'Black' },
          ]}
        />
        <GamePickers />
      </div>

      <div className="ex-stage">
        <div className="ex-where">
          <span className={`ex-turn ${yourTurn ? 'you' : 'them'}`}>
            <PieceTile piece="K" color={pos.turn} />
            {yourTurn ? 'Your move' : 'Their move'}
          </span>
          <b>{node ? `${node.games} game${node.games === 1 ? '' : 's'} · you win ${pct(node.win)}` : 'No games went this way'}</b>
        </div>
        <div className="ex-board" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <Board
            fen={pos.fen}
            orientation={color === 'w' ? 'white' : 'black'}
            viewOnly
            lastMove={pos.last ? [pos.last.from, pos.last.to] : undefined}
            shapes={shapes}
          />
        </div>
        <div className="ex-nav">
          <button className="ex-btn" onClick={() => nav.current.start()} disabled={!canBack} aria-label="Back to the start">
            <ChevronsLeft size={22} />
          </button>
          <button className="ex-btn" onClick={() => nav.current.back()} disabled={!canBack} aria-label="Back one move">
            <ChevronLeft size={22} />
          </button>
          <div className="ex-strip" ref={strip}>
            {walk.at === 0 && <span className="faint ex-strip-empty">Tap a move below, or ▶</span>}
            {line.map((san, i) => (
              <button key={`${i}${san}`} className={`ex-tok ${i === walk.at - 1 ? 'on' : ''}`} onClick={() => setWalk((w) => ({ ...w, at: i + 1 }))}>
                {i % 2 === 0 && <span className="ex-num">{i / 2 + 1}.</span>}
                <Tok san={san} color={i % 2 === 0 ? 'w' : 'b'} />
              </button>
            ))}
          </div>
          <button className="ex-btn" onClick={() => nav.current.forward()} disabled={!nextMove} aria-label="Forward one move">
            <ChevronRight size={22} />
          </button>
          <button className="ex-btn" onClick={() => nav.current.end()} disabled={!nextMove} aria-label="To the end of the line">
            <ChevronsRight size={22} />
          </button>
        </div>
      </div>

      {node?.best && (
        <p className="faint ex-best">
          {yourTurn ? 'Stockfish’s pick for you' : 'Stockfish’s pick for them'}: <Words san={node.best.san} color={pos.turn} /> (green arrow)
        </p>
      )}

      {node && node.moves.length > 0 ? (
        <div className="ex-moves">
          <div className="ex-head faint">
            {yourTurn ? 'Your' : 'Their'} moves here, as {side}
          </div>
          {node.moves.map((e) => (
            <MoveRow key={e.uci} e={e} color={pos.turn} best={node.best?.uci === e.uci} next={nextMove === e.san} onClick={() => go(e.san)} />
          ))}
        </div>
      ) : (
        <p className="muted">{line.length ? 'Your games go their own ways from here.' : 'No games as this colour yet.'}</p>
      )}

      {(table.best.length > 0 || table.worst.length > 0) && (
        <>
          <SectionTitle>Where you win most and least</SectionTitle>
          <div className="ex-table">
            {[...table.best.map((n) => ({ n, good: true })), ...table.worst.map((n) => ({ n, good: false }))].map(({ n, good }) => (
              <button key={n.key} className={`ex-open ${good ? 'good' : 'bad'}`} onClick={() => show(n.line)}>
                <span className="ex-open-name">
                  <Line moves={n.line} />
                </span>
                <span className="faint ex-count">
                  {n.games} games · {n.w}W {n.d}D {n.l}L
                </span>
                <span className="ex-score">{pct(n.win)}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {leaks.length > 0 && (
        <>
          <SectionTitle>Where your openings go wrong</SectionTitle>
          <div className="ex-leaks">
            {leaks.map((l) => (
              <button
                key={`${l.node.key}|${l.edge.san}`}
                className={`ex-leak ${l.kind}`}
                onClick={() => show([...l.node.line, l.edge.san], l.node.line.length)}
              >
                <span className="ex-leak-kind">{LEAK_LABEL[l.kind]}</span>
                <span className="ex-leak-line">
                  <Line moves={[...l.node.line, l.edge.san]} />
                </span>
                <span className="ex-leak-why">{l.why}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {parentEdge && parentEdge.gameIds.length > 0 && (
        <>
          <SectionTitle>Games that reached here</SectionTitle>
          <div className="ex-games">
            {parentEdge.gameIds.slice(0, 8).map((id) => {
              const x = all.find((g) => g.game.id === id);
              if (!x) return null;
              const opp = x.color === 'w' ? x.game.black : x.game.white;
              const o = x.game.result === '1/2-1/2' ? 'd' : (x.game.result === '1-0') === (x.color === 'w') ? 'w' : 'l';
              return (
                <button key={id} className="ex-game" onClick={() => navigate(`/review/${id}?ply=${line.length - 1}`)}>
                  <span className={`result-chip ${o === 'w' ? 'win' : o === 'l' ? 'loss' : 'draw'}`}>{o === 'w' ? 'W' : o === 'l' ? 'L' : '½'}</span>
                  <span>
                    vs {opp.name}
                    {opp.elo ? ` (${opp.elo})` : ''}
                  </span>
                  <span className="faint">{new Date(x.game.createdAt).toLocaleDateString()}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/** A move in the strip: its piece in its side's colour, then the square. */
function Tok({ san, color }: { san: string; color: 'w' | 'b' }) {
  return (
    <span className="ex-mv" aria-label={moveWords(san)}>
      <PieceTile piece={movedPiece(san)} color={color} />
      {withoutPiece(san)}
    </span>
  );
}

/** A move in words, with its piece in its side's colour: "Knight to c6". */
function Words({ san, color }: { san: string; color: 'w' | 'b' }) {
  return (
    <span className="ex-mv">
      <PieceTile piece={movedPiece(san)} color={color} />
      {moveWords(san)}
    </span>
  );
}

/** A line from the start, each move with its piece: "1.♙d4 ♟d5 2.♗f4". */
function Line({ moves }: { moves: string[] }) {
  return (
    <span className="ex-line">
      {moves.map((san, i) => (
        <span key={i} className="ex-line-mv">
          {i % 2 === 0 && <span className="ex-num">{i / 2 + 1}.</span>}
          <Tok san={san} color={i % 2 === 0 ? 'w' : 'b'} />
        </span>
      ))}
    </span>
  );
}

function MoveRow({ e, color, best, next, onClick }: { e: ExplorerEdge; color: 'w' | 'b'; best: boolean; next: boolean; onClick: () => void }) {
  return (
    <button className={`ex-move ${next ? 'next' : ''}`} onClick={onClick}>
      <span className="ex-san">
        <b>
          <Words san={e.san} color={color} />
        </b>
        {best && <span className="ex-tag best">Stockfish</span>}
        {next && <span className="ex-tag">▶ next</span>}
      </span>
      <span className="ex-score">{pct(e.win)}</span>
      <span className="ex-count faint">
        {e.games} game{e.games === 1 ? '' : 's'}
        {e.mine && e.acc !== null ? ` · ${Math.round(e.acc)}% accuracy` : ''}
      </span>
      <span className="ex-bar">
        <WdlBar wdl={{ w: e.w, d: e.d, l: e.l, games: e.games, score: e.score }} />
      </span>
      {e.mine && e.errors > 0 && (
        <span className="ex-warn">
          A mistake in {e.errors} of {e.reviewed} reviewed game{e.reviewed === 1 ? '' : 's'}
        </span>
      )}
    </button>
  );
}

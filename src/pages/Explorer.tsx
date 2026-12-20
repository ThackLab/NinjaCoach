// `#/openings`: the opening explorer, from your own games, on one screen.
// The board fills the width. Under it: the moves so far (tap one to go back
// to it), whose move it is and how your games went from here, a line from
// the coach on what that means, and then your choices: every move played
// here, as a big button with how often you won after it. Tap one to play it
// on the board. "Highlights" swaps the choices for the lines you win most
// and least with and the moves that cost you; tapping one takes the board
// there. Only the list scrolls, and only when it has to. Swipe the board, or
// use the arrow keys, to step back and forward.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Color } from 'chess.js';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { ChevronDown, ChevronLeft, Undo2 } from 'lucide-react';
import { Board } from '../components/Board';
import { PieceTile } from '../components/Rich';
import { Segmented } from '../components/Widgets';
import { GamePickers } from '../components/Pickers';
import { movedPiece, moveWords, withoutPiece } from '../lib/chess/words';
import { bestAndWorst, buildTree, findLeaks, nodeAt, positionNote, type ExplorerEdge, type ExplorerNode, type Leak } from '../lib/explorer';
import { navigate } from '../lib/router';
import { useStatGames } from '../state/statGames';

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

export function ExplorerPage({
  initialColor = 'w',
  initialLine = [],
  openGames = false,
}: {
  /** Where to open: from Stats, a row's colour and moves, with its games listed. */
  initialColor?: Color;
  initialLine?: string[];
  openGames?: boolean;
}) {
  const all = useStatGames();
  const [color, setColor] = useState<Color>(initialColor);
  const [walk, setWalk] = useState<Walk>(() => ({ path: initialLine, at: initialLine.length }));
  const [view, setView] = useState<'moves' | 'highlights'>('moves');
  const [showGames, setShowGames] = useState(openGames);
  const list = useRef<HTMLDivElement>(null);
  const tree = useMemo(() => (all ? buildTree(all, color) : null), [all, color]);
  const total = tree?.nodes.get(tree.root)?.games ?? 0;
  const table = useMemo(() => (tree ? bestAndWorst(tree, total) : { best: [], worst: [] }), [tree, total]);
  // The moves that cost you, less any that's just the end of a line already under "Going badly".
  const leaks = useMemo(() => {
    if (!tree) return [];
    const shown = new Set(table.worst.map((n) => n.key));
    return findLeaks(tree)
      .filter((l) => !shown.has([...l.node.line, l.edge.san].join(' ')))
      .slice(0, 6);
  }, [tree, table]);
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

  // A new position starts at the top of the list, with the games folded away.
  const here = line.join(' ');
  const opened = useRef(true);
  useEffect(() => {
    if (opened.current) {
      opened.current = false;
      return;
    }
    list.current?.scrollTo(0, 0);
    setShowGames(false);
  }, [here, view, color]);

  // Moving along. Forward retraces the line you were on; past its end it follows the move
  // you (or they) played most here.
  const nav = useRef({ back: () => {}, forward: () => {}, start: () => {} });
  const nextMove = walk.at < walk.path.length ? walk.path[walk.at] : node?.moves[0]?.san;
  nav.current = {
    back: () => setWalk((w) => ({ ...w, at: Math.max(0, w.at - 1) })),
    start: () => setWalk((w) => ({ ...w, at: 0 })),
    forward: () => {
      if (!nextMove) return;
      setWalk((w) => (w.at < w.path.length ? { ...w, at: w.at + 1 } : { path: [...w.path, nextMove], at: w.at + 1 }));
    },
  };
  const go = (san: string) =>
    setWalk((w) => (w.path[w.at] === san ? { ...w, at: w.at + 1 } : { path: [...w.path.slice(0, w.at), san], at: w.at + 1 }));
  const show = (path: string[], at = path.length) => {
    setWalk({ path, at });
    setView('moves');
  };

  // The arrow keys, on a keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      const act = { ArrowLeft: 'back', ArrowRight: 'forward', Home: 'start' }[e.key] as keyof typeof nav.current | undefined;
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

  // Opened from a row on Stats: show its games.
  const shown = useRef(!openGames);
  useEffect(() => {
    if (shown.current || !all) return;
    shown.current = true;
    requestAnimationFrame(() => list.current?.querySelector('.ex-games-toggle')?.scrollIntoView({ block: 'nearest' }));
  }, [all]);

  // Keep the last move in view in the moves so far.
  const crumbs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = crumbs.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [walk]);

  if (!all || !tree) return <div className="page narrow">Loading…</div>;

  const yourTurn = pos.turn === color;
  const bestPlayed = !!node?.best && node.moves.some((e) => e.uci === node.best!.uci);
  const ids = parentEdge?.gameIds ?? [];
  const highlights = table.best.length + table.worst.length + leaks.length;

  return (
    <div className="explorer ex-screen">
      <div className="ex-top">
        <button className="icon-btn" onClick={() => navigate('/stats')} aria-label="Back to Stats">
          <ChevronLeft size={24} />
        </button>
        <Segmented
          value={color}
          onChange={(c) => {
            setColor(c);
            setWalk({ path: [], at: 0 });
          }}
          options={[
            { value: 'w', label: 'White' },
            { value: 'b', label: 'Black' },
          ]}
        />
        <span className="spacer" />
        <GamePickers />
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

      <div className="ex-path">
        <button className="ex-back" onClick={() => nav.current.back()} disabled={walk.at === 0} aria-label="Back one move">
          <Undo2 size={18} /> Back
        </button>
        <div className="ex-crumbs" ref={crumbs}>
          <button className={`ex-tok ${walk.at === 0 ? 'on' : ''}`} onClick={() => nav.current.start()}>
            Start
          </button>
          {line.map((san, i) => (
            <button key={`${i}${san}`} className={`ex-tok ${i === walk.at - 1 ? 'on' : ''}`} onClick={() => setWalk((w) => ({ ...w, at: i + 1 }))}>
              {i % 2 === 0 && <span className="ex-num">{i / 2 + 1}.</span>}
              <Tok san={san} color={i % 2 === 0 ? 'w' : 'b'} />
            </button>
          ))}
        </div>
      </div>

      <div className={`ex-coach ${yourTurn ? 'you' : 'them'}`}>
        <div className="ex-where">
          <span className="ex-turn">
            <PieceTile piece="K" color={pos.turn} />
            {yourTurn ? 'Your move' : 'Their move'}
          </span>
          {node && (
            <span className="ex-sum">
              <b>{node.games}</b> game{node.games === 1 ? '' : 's'} · won <b>{pct(node.win)}</b>
              {node.acc !== null && (
                <>
                  {' '}
                  · accuracy <b>{Math.round(node.acc)}%</b>
                </>
              )}
            </span>
          )}
        </div>
        <p className="ex-note">{positionNote(tree, node, line)}</p>
      </div>

      <div className="ex-views" role="tablist">
        <button role="tab" aria-selected={view === 'moves'} className={view === 'moves' ? 'on' : ''} onClick={() => setView('moves')}>
          {yourTurn ? 'Your choices' : 'Their choices'}
        </button>
        <button role="tab" aria-selected={view === 'highlights'} className={view === 'highlights' ? 'on' : ''} onClick={() => setView('highlights')}>
          Highlights{highlights ? ` (${highlights})` : ''}
        </button>
      </div>

      <div className="ex-list" ref={list}>
        {view === 'moves' && (
          <>
            {node?.moves.map((e) => (
              <MoveRow
                key={e.uci}
                e={e}
                acc={tree.nodes.get(e.to)?.acc ?? null}
                color={pos.turn}
                best={node.best?.uci === e.uci}
                next={walk.at < walk.path.length && nextMove === e.san}
                onClick={() => go(e.san)}
              />
            ))}
            {node?.best && !bestPlayed && (
              <button className="ex-move unplayed" onClick={() => go(node.best!.san)}>
                <span className="ex-san">
                  <Words san={node.best.san} color={pos.turn} />
                  <span className="ex-tag best">Stockfish’s pick</span>
                </span>
                <span className="ex-count">{yourTurn ? 'You’ve never played it here' : 'Never played against you here'}</span>
              </button>
            )}
            {ids.length > 0 && (
              <>
                <button className={`ex-games-toggle ${showGames ? 'open' : ''}`} onClick={() => setShowGames((v) => !v)}>
                  The {ids.length === 1 ? 'game' : `${ids.length} games`} that got here <ChevronDown size={16} />
                </button>
                {showGames &&
                  ids.map((id) => {
                    const x = all.find((g) => g.game.id === id);
                    if (!x) return null;
                    const opp = x.color === 'w' ? x.game.black : x.game.white;
                    const o = x.game.result === '1/2-1/2' ? 'd' : (x.game.result === '1-0') === (x.color === 'w') ? 'w' : 'l';
                    return (
                      <button key={id} className="ex-game" onClick={() => navigate(`/review/${id}?ply=${line.length - 1}`)}>
                        <span className={`result-chip ${o === 'w' ? 'win' : o === 'l' ? 'loss' : 'draw'}`}>
                          {o === 'w' ? 'W' : o === 'l' ? 'L' : '½'}
                        </span>
                        <span>
                          vs {opp.name}
                          {opp.elo ? ` (${opp.elo})` : ''}
                        </span>
                        <span className="faint">{new Date(x.game.createdAt).toLocaleDateString()}</span>
                      </button>
                    );
                  })}
              </>
            )}
          </>
        )}

        {view === 'highlights' &&
          (highlights ? (
            <>
              {table.best.length > 0 && <div className="ex-head">Going well</div>}
              {table.best.map((n) => (
                <LineRow key={n.key} n={n} good onClick={() => show(n.line)} />
              ))}
              {table.worst.length > 0 && <div className="ex-head">Going badly</div>}
              {table.worst.map((n) => (
                <LineRow key={n.key} n={n} good={false} onClick={() => show(n.line)} />
              ))}
              {leaks.length > 0 && <div className="ex-head">Moves that cost you</div>}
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
            </>
          ) : (
            <p className="ex-empty">Play a few more games: a line needs 3 games before it counts.</p>
          ))}
      </div>
    </div>
  );
}

/** A move in the moves so far: its piece in its side's colour, then the square. */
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
    <span className="ex-mv ex-words">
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

/** How often you won, as a bar: the green part is the wins. */
function WinBar({ win }: { win: number }) {
  return (
    <span className="ex-winbar" aria-hidden>
      <span style={{ width: pct(win) }} />
    </span>
  );
}

function MoveRow({
  e,
  acc,
  color,
  best,
  next,
  onClick,
}: {
  e: ExplorerEdge;
  acc: number | null;
  color: 'w' | 'b';
  best: boolean;
  next: boolean;
  onClick: () => void;
}) {
  return (
    <button className={`ex-move ${next ? 'next' : ''}`} onClick={onClick} data-wdl={`${e.w} ${e.d} ${e.l}`}>
      <span className="ex-san">
        <Words san={e.san} color={color} />
        {best && <span className="ex-tag best">Stockfish’s pick</span>}
      </span>
      <span className={`ex-score ${e.win >= 0.5 ? 'good' : 'bad'}`}>{pct(e.win)}</span>
      <WinBar win={e.win} />
      <span className="ex-count">
        Won {e.w} of {e.games}
        {acc !== null ? ` · your accuracy ${Math.round(acc)}%` : ''}
      </span>
      {e.mine && e.errors > 0 && (
        <span className="ex-warn">
          A mistake in {e.errors} of {e.reviewed} reviewed game{e.reviewed === 1 ? '' : 's'}
        </span>
      )}
    </button>
  );
}

/** A line from the highlights: the moves, how often you won with it, and your accuracy. */
function LineRow({ n, good, onClick }: { n: ExplorerNode; good: boolean; onClick: () => void }) {
  return (
    <button className={`ex-move ex-open ${good ? 'good' : 'bad'}`} onClick={onClick}>
      <span className="ex-san">
        <Line moves={n.line} />
      </span>
      <span className={`ex-score ${good ? 'good' : 'bad'}`}>{pct(n.win)}</span>
      <WinBar win={n.win} />
      <span className="ex-count">
        Won {n.w} of {n.games}
        {n.acc !== null ? ` · your accuracy ${Math.round(n.acc)}%` : ''}
      </span>
    </button>
  );
}

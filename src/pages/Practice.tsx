import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { Chess } from 'chess.js';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { Board, type PromotionPiece } from '../components/Board';
import { ClassIcon } from '../components/ClassIcon';
import { deletePuzzle, getGame, getReview, savePuzzle, type Puzzle } from '../lib/storage/db';
import { usePracticePuzzles } from '../state/practice';
import { getAnalysisEngine } from '../lib/engine/manager';
import { scoreToCp } from '../lib/engine/uci';
import { cpToExpected } from '../lib/review/winprob';
import { epd, formatLine, legalDests, moveToUci, playUci } from '../lib/chess/utils';
import { navigate } from '../lib/router';
import { playSound, soundForSan } from '../lib/sound';
import type { Classification } from '../lib/review/types';
import { hintsFor, refutationText } from '../lib/review/hints';
import { acceptsAlternative } from '../lib/learn/judge';
import { PageHead } from '../components/ui';
import { Moves, Rich, San } from '../components/Rich';
import { useLearn } from '../state/learn';
import { teachMoment } from '../lib/coach/teach';
import { useTeach } from '../components/Teach';
import type { GameReview } from '../lib/review/types';

const DAY = 86_400_000;
const INTERVALS = [DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY, 90 * DAY];

type Phase = 'solve' | 'checking' | 'correct' | 'wrong' | 'revealed';

export function PracticePage() {
  // Only the mistakes from the games chosen on the coach screen (your last 20).
  const puzzles = usePracticePuzzles();
  const [current, setCurrent] = useState<Puzzle | null>(null);
  const [phase, setPhase] = useState<Phase>('solve');
  const [tried, setTried] = useState<string | null>(null);
  const [streak, setStreak] = useState(0);
  const [firstTry, setFirstTry] = useState(true);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [hintLevel, setHintLevel] = useState(0);
  const [refutation, setRefutation] = useState<string | null>(null);
  /** Which check is current: an answer that arrives after you've moved on to another position is dropped. */
  const checking = useRef(0);

  const allDue = useMemo(() => (puzzles ?? []).filter((p) => p.due <= Date.now()).sort((a, b) => a.due - b.due), [puzzles]);
  const due = useMemo(() => allDue.filter((p) => !skipped.includes(p.id)), [allDue, skipped]);

  useEffect(() => {
    if (!current && due.length) {
      setCurrent(due[0]);
      setPhase('solve');
      setTried(null);
      setFirstTry(true);
    }
  }, [due, current]);

  const chess = useMemo(() => (current ? new Chess(current.fen) : null), [current]);

  // The opponent's move just before the mistake, highlighted like a last move. Older puzzles
  // didn't store it, so it is looked up in the game (and only used if it leads to this position).
  const [prev, setPrev] = useState<string | null>(null);
  useEffect(() => {
    setPrev(current?.prev ?? null);
    if (!current || current.prev || current.ply < 1) return;
    let alive = true;
    void getGame(current.gameId).then((g) => {
      const u = g?.moves[current.ply - 1];
      if (!alive || !g || !u) return;
      const c = new Chess(g.startFen);
      for (const m of g.moves.slice(0, current.ply)) if (!playUci(c, m)) return;
      if (c.fen().split(' ').slice(0, 4).join(' ') === current.fen.split(' ').slice(0, 4).join(' ')) setPrev(u);
    });
    return () => {
      alive = false;
    };
  }, [current]);
  // The game's review, for the engine's lines at this moment (what your move allowed, and why the better move works).
  const [review, setReview] = useState<{ gameId: string; review: GameReview | null } | null>(null);
  useEffect(() => {
    if (!current) return;
    let alive = true;
    void getReview(current.gameId).then((r) => alive && setReview({ gameId: current.gameId, review: r ?? null }));
    return () => {
      alive = false;
    };
  }, [current?.gameId]); // eslint-disable-line react-hooks/exhaustive-deps
  const answered = phase === 'correct' || phase === 'revealed';
  const lesson = useMemo(() => {
    if (!current || !answered || review?.gameId !== current.gameId) return null;
    let played: string | null = null;
    try {
      played = moveToUci(new Chess(current.fen).move(current.playedSan));
    } catch {
      return null;
    }
    const r = review.review;
    const before = r?.positions[current.ply];
    const afterPos = r?.positions[current.ply + 1];
    const sameBefore = before && epd(before.fen) === epd(current.fen) && before.lines[0]?.pv[0] === current.solution[0];
    const c = new Chess(current.fen);
    c.move(current.playedSan);
    const sameAfter = afterPos && epd(afterPos.fen) === epd(c.fen()) && afterPos.lines[0]?.pv.length;
    return teachMoment({
      fen: current.fen,
      you: current.color,
      played,
      best: sameBefore ? { pv: before.lines[0].pv, score: before.lines[0].score } : { pv: current.solution },
      reply: sameAfter ? { pv: afterPos.lines[0].pv, score: afterPos.lines[0].score } : undefined,
      fallbackRule: current.lesson?.rule,
    });
    // Built once per position and answer: the puzzle's own record changes when it's graded.
  }, [current?.id, answered, review]); // eslint-disable-line react-hooks/exhaustive-deps
  const teach = useTeach(lesson, current?.color ?? 'w');
  const teaching = !!lesson && !!teach.view;

  const hints = useMemo(
    () =>
      current?.solution[0] && current.solutionSan[0]
        ? hintsFor(current.fen, current.solution[0], current.solutionSan[0], { line: current.solutionSan })
        : null,
    [current],
  );
  const view = useMemo(() => {
    if (!current || !chess) return null;
    if (phase === 'revealed' || phase === 'correct') {
      const c = new Chess(current.fen);
      const u = phase === 'correct' && tried ? tried : current.solution[0];
      playUci(c, u);
      return { fen: c.fen(), lastMove: [u.slice(0, 2), u.slice(2, 4)] as [string, string], check: c.inCheck() };
    }
    // Your move stays on the board while it's checked, and after if it was wrong.
    if ((phase === 'wrong' || phase === 'checking') && tried) {
      const c = new Chess(current.fen);
      playUci(c, tried);
      return { fen: c.fen(), lastMove: [tried.slice(0, 2), tried.slice(2, 4)] as [string, string], check: c.inCheck() };
    }
    return { fen: current.fen, lastMove: prev ? ([prev.slice(0, 2), prev.slice(2, 4)] as [string, string]) : undefined, check: chess.inCheck() };
  }, [current, chess, phase, tried, prev]);

  const hintHighlights = useMemo(
    () => (phase === 'solve' && hintLevel >= 2 && hints ? new Map([[hints.square, 'hl-key']]) : undefined),
    [phase, hintLevel, hints],
  );
  const dests = useMemo(() => (chess && phase === 'solve' ? legalDests(chess) : undefined), [chess, phase]);
  const shapes = useMemo<DrawShape[]>(() => {
    if (!current || phase !== 'revealed') return [];
    const u = current.solution[0];
    return [{ orig: u.slice(0, 2) as Key, dest: u.slice(2, 4) as Key, brush: 'green' }];
  }, [current, phase]);

  const grade = async (p: Puzzle, ok: boolean) => {
    const box = ok ? (firstTry ? Math.min(INTERVALS.length - 1, p.box + 1) : p.box) : 0;
    const next: Puzzle = {
      ...p,
      attempts: p.attempts + 1,
      solved: p.solved + (ok ? 1 : 0),
      box,
      due: Date.now() + (ok ? INTERVALS[box] : 10 * 60_000),
    };
    await savePuzzle(next);
    useLearn.getState().notePractice();
    setCurrent((c) => (c?.id === next.id ? next : c));
  };

  const onMove = async (from: string, to: string, promotion?: PromotionPiece) => {
    if (!current || !chess || phase !== 'solve') return;
    const c = new Chess(current.fen);
    const mv = playUci(c, from + to + (promotion ?? ''));
    if (!mv) return;
    const uci = moveToUci(mv);
    playSound(soundForSan(mv.san));
    setTried(uci);
    let ok = uci === current.solution[0] || c.isCheckmate();
    let replyLine: string[] = [];
    let ep = 1;
    let epBest: number | undefined;
    if (!ok) {
      const ticket = ++checking.current;
      setPhase('checking');
      // Accept alternatives the engine rates as (practically) equal to the solution.
      const e = getAnalysisEngine();
      const sol = new Chess(current.fen);
      playUci(sol, current.solution[0]);
      const [a, b] = await Promise.all([
        e.analyse({ fen: c.fen(), limits: { depth: 14, movetime: 2500 } }),
        e.analyse({ fen: sol.fen(), limits: { depth: 14, movetime: 2500 } }),
      ]);
      if (ticket !== checking.current) return;
      const sign = current.color === 'w' ? 1 : -1;
      if (!a.lines[0] || !b.lines[0]) {
        // The engine couldn't check it (it gave up): don't guess, let you try again.
        playSound('wrong');
        setRefutation("That isn't the move from your game's review, and the engine couldn't check it just now.");
        setPhase('wrong');
        setFirstTry(false);
        return;
      }
      ok = acceptsAlternative({
        solver: current.color,
        mine: a.lines[0]?.score ?? null,
        best: b.lines[0]?.score ?? null,
        mates: false,
        answerMates: sol.isCheckmate(),
        firstMove: true,
      });
      replyLine = a.lines[0]?.pv ?? [];
      ep = cpToExpected(a.lines[0] ? sign * scoreToCp(a.lines[0].score) : -99999);
      epBest = cpToExpected(sign * scoreToCp(b.lines[0].score));
    }
    playSound(ok ? 'correct' : 'wrong');
    setPhase(ok ? 'correct' : 'wrong');
    if (ok) {
      setStreak((s) => (firstTry ? s + 1 : s));
      await grade(current, true);
    } else {
      setStreak(0);
      setRefutation(refutationText(c.fen(), replyLine, ep, epBest));
      if (firstTry) await grade(current, false);
      setFirstTry(false);
    }
  };

  const next = () => {
    checking.current++;
    setHintLevel(0);
    setCurrent(null);
    setPhase('solve');
    setTried(null);
  };

  const total = puzzles?.length ?? 0;
  const mastered = (puzzles ?? []).filter((p) => p.box >= 3).length;

  if (puzzles === null) return <div className="page muted">Loading…</div>;

  if (!current) {
    const upcoming = [...puzzles].sort((a, b) => a.due - b.due)[0];
    return (
      <div className="page narrow">
        <PageHead title="Your mistakes" back="/" />
        <p className="muted">
          Every blunder, mistake and missed chance from your reviewed games becomes a puzzle here. Solve them on a spaced-repetition schedule until
          the right idea is automatic.
        </p>
        <div className="row" style={{ gap: 30, margin: '18px 0' }}>
          <div className="stat">
            <span className="v">{total}</span>
            <span className="k">Positions</span>
          </div>
          <div className="stat">
            <span className="v">{mastered}</span>
            <span className="k">Mastered</span>
          </div>
          <div className="stat">
            <span className="v">{due.length}</span>
            <span className="k">Due now</span>
          </div>
        </div>
        <div className="card empty">
          {total === 0 ? (
            <>
              <p>No practice positions yet. As your games are reviewed, your mistakes show up here.</p>
              <button className="btn primary" onClick={() => navigate('/')}>
                Back to your coach
              </button>
            </>
          ) : (
            <p>All caught up. {upcoming ? `Next position due ${new Date(upcoming.due).toLocaleString()}.` : ''}</p>
          )}
        </div>
      </div>
    );
  }

  const side = current.color === 'w' ? 'White' : 'Black';
  return (
    <div className="game-layout focus-screen practice-screen">
      <div className="board-column">
        <div className="player-bar only-desktop" style={{ minHeight: 30 }}>
          <b>Find the best move for {side}</b>
        </div>
        <div className="player-bar only-mobile" style={{ minHeight: 30 }}>
          <button className="icon-btn" onClick={() => navigate('/')} aria-label="Back to your coach">
            <ChevronLeft size={20} />
          </button>
          <b>Practice</b>
          <span className="spacer" />
          <span className="faint">
            {allDue.length} due · streak {streak}
          </span>
        </div>
        <div className="board-row">
          {teaching ? (
            <Board
              fen={teach.view!.fen}
              orientation={current.color === 'w' ? 'white' : 'black'}
              movableColor={teach.view!.movable ? (current.color === 'w' ? 'white' : 'black') : undefined}
              dests={teach.view!.dests}
              lastMove={teach.view!.lastMove}
              check={teach.view!.check}
              shapes={teach.view!.shapes}
              onMove={teach.onMove}
              viewOnly={!teach.view!.movable}
            />
          ) : (
            view && (
              <Board
                highlights={hintHighlights}
                fen={view.fen}
                orientation={current.color === 'w' ? 'white' : 'black'}
                movableColor={phase === 'solve' ? (current.color === 'w' ? 'white' : 'black') : undefined}
                dests={dests}
                lastMove={view.lastMove}
                check={view.check}
                shapes={shapes}
                onMove={onMove}
                viewOnly={phase !== 'solve'}
              />
            )
          )}
        </div>
      </div>
      <div className="side-panel">
        <div className="panel-head only-desktop">
          <b>Practice</b>
          <span className="spacer" />
          <span className="faint">
            {allDue.length} due · streak {streak}
          </span>
        </div>
        <div className="panel-body">
          <div className="coach-card">
            {!teaching && (
              <div className="coach-top">
                <span className="coach-step">{side} to move</span>
                <ClassIcon cls={current.classification as Classification} size={18} />
              </div>
            )}
            <h3 className="coach-title">
              {phase === 'solve' && 'Find the stronger move'}
              {phase === 'checking' && 'Checking…'}
              {phase === 'correct' && (
                <>
                  <ClassIcon cls="best" /> Correct!
                </>
              )}
              {phase === 'wrong' && (
                <>
                  <ClassIcon cls="mistake" /> Not this time
                </>
              )}
              {phase === 'revealed' && `The move was ${current.solutionSan[0]}`}
            </h3>
            {phase === 'solve' && (
              <>
                <p className="coach-text">
                  In your game you played <San san={current.playedSan} chip /> here. What should you have played?
                </p>
                {hints && hintLevel >= 1 && (
                  <p className="coach-hint">
                    <Rich text={hints.idea} />
                  </p>
                )}
                {hints && hintLevel >= 2 && (
                  <p className="coach-hint">
                    <Rich text={hints.piece} />
                  </p>
                )}
                {hints && hintLevel < 2 && (
                  <div className="row">
                    <button className="btn small" onClick={() => (setHintLevel((h) => h + 1), setFirstTry(false))}>
                      {hintLevel === 0 ? 'Hint' : 'Another hint'}
                    </button>
                  </div>
                )}
              </>
            )}
            {phase === 'wrong' && (
              <p className="coach-text">
                <Rich text={`${refutation ?? 'That move doesn’t solve the position.'} Try again, or reveal the solution.`} />
              </p>
            )}
            {answered && teaching && teach.panel}
            {answered && !teaching && (
              <>
                <div className="coach-section">
                  <div className="coach-label">The line</div>
                  <p className="coach-line moves-line">
                    <Moves line={formatLine(current.fen, current.solutionSan)} />
                  </p>
                </div>
                <div className="coach-section">
                  <div className="coach-label">What happened in your game</div>
                  <p className="coach-text">
                    <San san={current.playedSan} chip />: <Rich text={current.comment} />
                  </p>
                </div>
                {current.lesson && (
                  <div className="lesson-box">
                    <div className="lesson-head">
                      <span>
                        <span className="coach-label">Lesson</span>
                        <b>{current.lesson.title}</b>
                      </span>
                    </div>
                    <p>{current.lesson.rule}</p>
                  </div>
                )}
              </>
            )}
          </div>
          <div className="faint" style={{ fontSize: '0.8rem', marginTop: 10 }}>
            Box {current.box + 1}/{INTERVALS.length} · solved {current.solved}/{current.attempts} · from{' '}
            <a href={`#/review/${current.gameId}`}>this game</a>
          </div>
        </div>
        <div className="panel-foot">
          {phase === 'wrong' && (
            <button className="btn" onClick={() => (setPhase('solve'), setTried(null))}>
              Try again
            </button>
          )}
          {(phase === 'solve' || phase === 'wrong') && (
            <button
              className="btn"
              onClick={async () => {
                setPhase('revealed');
                if (firstTry) await grade(current, false);
              }}
            >
              Show solution
            </button>
          )}
          <span className="spacer" />
          <button
            className="btn ghost small"
            title="Remove this position from practice"
            onClick={async () => {
              await deletePuzzle(current.id);
              next();
            }}
          >
            Remove
          </button>
          {(phase === 'correct' || phase === 'revealed') && (
            <button className="btn primary" onClick={next}>
              {teaching ? 'Next position ▶' : 'Next ▶'}
            </button>
          )}
          {phase === 'solve' && (
            <button className="btn ghost" onClick={() => (setSkipped((s) => [...s, current.id]), next())}>
              Skip
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// `#/coach/<game>`: the coach takes you through a game. Press play and it
// runs on its own: the board goes to each key moment, plays your move with
// its badge, shows what it allowed, then plays the better move, while the
// coach says what's happening (in Michael's voice once it's switched on).
// Tap pause any time; skip back and forward between moments.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Color } from 'chess.js';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { Pause, Play, RotateCcw, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react';
import { Board } from '../components/Board';
import { boardBadge } from '../components/ClassIcon';
import { playUci } from '../lib/chess/utils';
import { buildScript, scriptLines, type Step } from '../lib/coach/walkthrough';
import { focusHabit } from '../lib/coach/debrief';
import { navigate } from '../lib/router';
import { playSound, soundForSan } from '../lib/sound';
import { getGame, getReview, type GameRecord } from '../lib/storage/db';
import type { GameReview } from '../lib/review/types';
import { prepareLines, say, startVoice, unlockAudio, useVoice } from '../lib/voice/coachVoice';
import { useRecentReviews } from '../state/summaries';
import { useSync } from '../state/sync';

interface View {
  fen: string;
  lastMove?: [string, string];
  shapes: DrawShape[];
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    });
  });

export function WalkthroughPage({ gameId, from }: { gameId: string; from?: number }) {
  const [data, setData] = useState<{ game: GameRecord; review: GameReview } | null | undefined>(undefined);
  useEffect(() => {
    void Promise.all([getGame(gameId), getReview(gameId)]).then(([g, r]) => setData(g && r ? { game: g, review: r } : null));
  }, [gameId]);
  if (data === undefined) return <div className="page narrow">Loading…</div>;
  if (data === null)
    return (
      <div className="page narrow">
        <p className="muted">This game hasn't been reviewed yet.</p>
        <button className="btn primary" onClick={() => navigate(`/review/${gameId}`)}>
          Open it
        </button>
      </div>
    );
  return <Walkthrough game={data.game} review={data.review} from={from} />;
}

function Walkthrough({ game, review, from }: { game: GameRecord; review: GameReview; from?: number }) {
  const color: Color = game.userColor ?? 'w';
  const recent = useRecentReviews(12);
  const habit = useMemo(() => (recent?.length ? focusHabit(recent)?.title : undefined), [recent]);
  const script = useMemo(() => buildScript(game, review, color, { habit, from }), [game, review, color, habit, from]);
  const voice = useVoice();
  const markDebriefed = useSync((s) => s.markDebriefed);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [muted, setMuted] = useState(false);
  const [caption, setCaption] = useState('');
  const [view, setView] = useState<View>(() => ({ fen: game.startFen, shapes: [] }));
  const shown = useRef<{ ply: number; fen: string }>({ ply: 0, fen: game.startFen });
  const done = idx >= script.steps.length;

  // Get the voice ready and its lines made while you look at the start screen.
  useEffect(() => {
    if (voice.enabled) void startVoice().then(() => prepareLines(scriptLines(script)));
  }, [voice.enabled, script]);

  const fenAt = (ply: number) =>
    ply < review.moves.length ? review.moves[ply].fenBefore : (review.moves[review.moves.length - 1]?.fenAfter ?? game.startFen);

  const momentOf = (i: number) => {
    let m = -1;
    for (let k = 0; k <= Math.min(i, script.steps.length - 1); k++) {
      const s = script.steps[k];
      if (s.kind === 'goto' && s.moment !== undefined) m = s.moment;
    }
    return m;
  };

  /** Does what a step says on the board, in time with the coach. */
  const act = async (step: Step, signal: AbortSignal) => {
    if (step.kind === 'goto') {
      const from = shown.current.ply;
      // Walk forward through a few moves; jump if it's far or backwards.
      if (step.ply > from && step.ply - from <= 8) {
        for (let p = from; p < step.ply && !signal.aborted; p++) {
          const m = review.moves[p];
          setView({ fen: m.fenAfter, lastMove: [m.uci.slice(0, 2), m.uci.slice(2, 4)], shapes: [] });
          playSound(soundForSan(m.san));
          await wait(260, signal);
        }
      } else {
        const prev = review.moves[step.ply - 1];
        setView({ fen: fenAt(step.ply), lastMove: prev ? [prev.uci.slice(0, 2), prev.uci.slice(2, 4)] : undefined, shapes: [] });
      }
      shown.current = { ply: step.ply, fen: fenAt(step.ply) };
      return;
    }
    if (step.kind === 'play') {
      const c = new Chess(shown.current.fen);
      const m = playUci(c, step.uci);
      if (!m) return;
      await wait(350, signal);
      playSound(soundForSan(m.san));
      setView({
        fen: c.fen(),
        lastMove: [m.from, m.to],
        shapes: step.cls ? [{ orig: m.to as Key, customSvg: { html: boardBadge(step.cls) } }] : [],
      });
      return;
    }
    if (step.kind === 'line') {
      const c = new Chess(fenAt(step.ply));
      const first = step.ucis[0];
      const brush = step.tone === 'good' ? 'green' : 'red';
      setView({ fen: c.fen(), shapes: first ? [{ orig: first.slice(0, 2) as Key, dest: first.slice(2, 4) as Key, brush }] : [] });
      await wait(900, signal);
      for (const u of step.ucis) {
        if (signal.aborted) return;
        const m = playUci(c, u);
        if (!m) break;
        playSound(soundForSan(m.san));
        setView({ fen: c.fen(), lastMove: [m.from, m.to], shapes: [] });
        await wait(850, signal);
      }
    }
  };

  /** The coach's line: spoken when the voice is on, otherwise shown long enough to read. */
  const talk = async (text: string | undefined, signal: AbortSignal) => {
    if (!text) return;
    setCaption(text);
    if (!muted && voice.enabled && voice.status === 'ready') {
      try {
        await say(text, signal);
        return;
      } catch {
        // Fall back to reading time.
      }
    }
    await wait(Math.max(1400, text.split(/\s+/).length * 330), signal);
  };

  useEffect(() => {
    if (!playing) return;
    if (idx >= script.steps.length) {
      setPlaying(false);
      markDebriefed(game.id);
      return;
    }
    const ctrl = new AbortController();
    const step = script.steps[idx];
    void (async () => {
      await Promise.all([talk(step.say, ctrl.signal), act(step, ctrl.signal)]);
      if (!ctrl.signal.aborted) {
        await wait(350, ctrl.signal);
        if (!ctrl.signal.aborted) setIdx((i) => i + 1);
      }
    })();
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, idx]);

  const jumpToMoment = (m: number) => {
    const k = script.steps.findIndex((s) => s.kind === 'goto' && s.moment === m);
    if (k >= 0) {
      setIdx(k);
      setPlaying(true);
    }
  };
  const moment = momentOf(idx);
  const opp = color === 'w' ? game.black : game.white;
  const me = color === 'w' ? review.white : review.black;
  const o = game.result === '1/2-1/2' ? 'Draw' : (game.result === '1-0') === (color === 'w') ? 'Win' : 'Loss';

  return (
    <div className="game-layout focus-screen walk-screen">
      <div className="board-column">
        <div className="walk-top">
          <button className="icon-btn" onClick={() => (history.length > 1 ? history.back() : navigate('/'))} aria-label="Close">
            <X size={20} />
          </button>
          <span className="walk-title">
            vs {opp.name}
            {opp.elo ? ` (${opp.elo})` : ''}
          </span>
          <span className="walk-dots" aria-label={`Moment ${moment + 1} of ${script.moments.length}`}>
            {script.moments.map((m, i) => (
              <button
                key={m.ply}
                className={`walk-dot ${m.cls} ${i === moment ? 'on' : i < moment ? 'past' : ''}`}
                onClick={() => jumpToMoment(i)}
                aria-label={`Moment ${i + 1}`}
              />
            ))}
          </span>
          {voice.enabled && (
            <button className="icon-btn" onClick={() => setMuted((x) => !x)} aria-label={muted ? 'Unmute the coach' : 'Mute the coach'}>
              {muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
            </button>
          )}
        </div>
        <div className="board-row">
          <Board fen={view.fen} orientation={color === 'w' ? 'white' : 'black'} viewOnly lastMove={view.lastMove} shapes={view.shapes} />
        </div>
      </div>
      <div className="side-panel walk-panel">
        <div className="panel-body">
          {!started ? (
            <div className="walk-intro">
              <div className="walk-score">
                <span className={`result-chip ${o === 'Win' ? 'win' : o === 'Loss' ? 'loss' : 'draw'}`}>
                  {o === 'Win' ? 'W' : o === 'Loss' ? 'L' : '½'}
                </span>
                <b>{Math.round(me.accuracy)}% accuracy</b>
                <span className="faint">
                  {script.moments.length} moment{script.moments.length === 1 ? '' : 's'} to go over
                </span>
              </div>
              {!voice.enabled ? (
                <button className="walk-voice" onClick={() => voice.setEnabled(true)}>
                  <Volume2 size={18} /> Turn on the coach's voice <span className="faint">(90 MB, once)</span>
                </button>
              ) : voice.status === 'downloading' ? (
                <div className="walk-voice">
                  Downloading the coach's voice… {Math.round(voice.progress * 100)}%
                  <div className="progress">
                    <div style={{ width: `${voice.progress * 100}%` }} />
                  </div>
                </div>
              ) : voice.status === 'loading' ? (
                <div className="walk-voice faint">Getting the coach's voice ready…</div>
              ) : voice.status === 'error' ? (
                <button className="walk-voice" onClick={() => void startVoice()}>
                  Couldn't get the voice ({voice.error}). Tap to try again.
                </button>
              ) : null}
            </div>
          ) : (
            <div className="walk-say">
              <span className="walk-face" aria-hidden>
                🥷
              </span>
              <p>{done ? "That's the game." : caption}</p>
            </div>
          )}
        </div>
        <div className="walk-controls">
          {!started ? (
            <button
              className="btn primary big walk-go"
              onClick={() => {
                unlockAudio();
                setStarted(true);
                setPlaying(true);
              }}
            >
              <Play size={20} /> Play
            </button>
          ) : done ? (
            <>
              <button
                className="btn"
                onClick={() => {
                  setIdx(0);
                  shown.current = { ply: 0, fen: game.startFen };
                  setPlaying(true);
                }}
              >
                <RotateCcw size={18} /> Again
              </button>
              <span className="spacer" />
              <button className="btn primary" onClick={() => navigate(`/review/${game.id}`)}>
                Full review
              </button>
            </>
          ) : (
            <>
              <button className="ctl-round" onClick={() => jumpToMoment(Math.max(0, moment - 1))} aria-label="Previous moment">
                <SkipBack size={22} />
              </button>
              <button className="ctl-round big" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'}>
                {playing ? <Pause size={28} /> : <Play size={28} />}
              </button>
              <button
                className="ctl-round"
                onClick={() => jumpToMoment(moment + 1 < script.moments.length ? moment + 1 : moment)}
                aria-label="Next moment"
              >
                <SkipForward size={22} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

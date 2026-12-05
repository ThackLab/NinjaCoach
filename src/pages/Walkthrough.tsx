// `#/coach/<game>`: the coach takes you through a game. Press play and it runs
// on its own: for each key moment the board goes there, plays your move with
// its badge, plays out what it allowed and then the better move, while the
// coach says what's happening. Every step sets the board itself, so pausing,
// skipping or replaying never leaves it half-way.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Color } from 'chess.js';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { Pause, Play, RotateCcw, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react';
import { Board } from '../components/Board';
import { ClassIcon, boardBadge } from '../components/ClassIcon';
import { playUci } from '../lib/chess/utils';
import { buildScript, scriptLines, type Step } from '../lib/coach/walkthrough';
import { focusHabit } from '../lib/coach/debrief';
import { navigate } from '../lib/router';
import { playSound, soundForSan } from '../lib/sound';
import { getGame, getReview, type GameRecord } from '../lib/storage/db';
import type { GameReview } from '../lib/review/types';
import { prefetch, prepareLines, say, startVoice, stopSpeaking, unlockAudio, useVoice } from '../lib/voice/coachVoice';
import { useRecentReviews } from '../state/summaries';
import { useSync } from '../state/sync';

interface View {
  fen: string;
  lastMove?: [string, string];
  shapes: DrawShape[];
  animate: boolean;
}

const MOVE_MS = 950;

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done);
  });
}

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
  const [view, setView] = useState<View>(() => ({ fen: script.steps[0]?.fen ?? game.startFen, shapes: [], animate: false }));
  const talking = useRef(false);
  const done = idx >= script.steps.length;
  const step: Step | undefined = script.steps[Math.min(idx, script.steps.length - 1)];
  const canTalk = voice.enabled && voice.status === 'ready' && !muted;

  // While you look at the start screen: load the voice and make its first lines.
  useEffect(() => {
    if (!voice.enabled) return;
    void startVoice()
      .then(() => {
        prefetch(scriptLines(script).slice(0, 3), 1);
        void prepareLines(scriptLines(script));
      })
      .catch(() => undefined);
  }, [voice.enabled, script]);

  /** One step: set its board, then talk and play its moves together. */
  useEffect(() => {
    if (!playing) return;
    if (idx >= script.steps.length) {
      setPlaying(false);
      markDebriefed(game.id);
      return;
    }
    const s = script.steps[idx];
    const ctrl = new AbortController();
    const signal = ctrl.signal;
    // What comes next starts being made now, so there's no gap.
    if (canTalk)
      prefetch(
        script.steps.slice(idx + 1, idx + 4).map((x) => x.say),
        1,
      );

    const arrow: DrawShape[] = s.arrow
      ? [{ orig: s.arrow.uci.slice(0, 2) as Key, dest: s.arrow.uci.slice(2, 4) as Key, brush: s.arrow.tone === 'good' ? 'green' : 'red' }]
      : [];
    setView({ fen: s.fen, lastMove: s.lastMove, shapes: arrow, animate: false });

    const board = async () => {
      if (!s.moves?.length) return;
      const c = new Chess(s.fen);
      await wait(s.arrow ? 1100 : 600, signal);
      for (let k = 0; k < s.moves.length; k++) {
        if (signal.aborted) return;
        const m = playUci(c, s.moves[k]);
        if (!m) return;
        playSound(soundForSan(m.san));
        const badge: DrawShape[] = k === 0 && s.badge ? [{ orig: m.to as Key, customSvg: { html: boardBadge(s.badge) } }] : [];
        setView({ fen: c.fen(), lastMove: [m.from, m.to], shapes: badge, animate: true });
        await wait(MOVE_MS, signal);
      }
    };
    const talk = async () => {
      if (canTalk) {
        talking.current = true;
        try {
          await say(s.say, signal);
          return;
        } catch {
          // The voice failed: give time to read instead.
        } finally {
          talking.current = false;
        }
      }
      await wait(Math.max(1600, s.say.split(/\s+/).length * 340), signal);
    };
    void (async () => {
      await Promise.all([board(), talk()]);
      await wait(500, signal);
      if (!signal.aborted) setIdx((i) => i + 1);
    })();
    return () => {
      ctrl.abort();
      stopSpeaking();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, idx, canTalk]);

  const momentNow = step?.moment ?? (idx === 0 ? -1 : script.moments.length);
  const jump = (m: number) => {
    const k = m < 0 ? 0 : m >= script.moments.length ? script.steps.length - 1 : script.steps.findIndex((s) => s.moment === m);
    if (k >= 0) {
      setIdx(k);
      setPlaying(true);
    }
  };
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
          <span className="walk-dots" aria-label={`Moment ${Math.max(0, momentNow) + 1} of ${script.moments.length}`}>
            {script.moments.map((m, i) => (
              <button
                key={m.ply}
                className={`walk-dot ${m.cls} ${i === momentNow ? 'on' : i < momentNow ? 'past' : ''}`}
                onClick={() => jump(i)}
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
          <Board
            fen={view.fen}
            orientation={color === 'w' ? 'white' : 'black'}
            viewOnly
            lastMove={view.lastMove}
            shapes={view.shapes}
            animate={view.animate}
            animationMs={320}
          />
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
                <button className="walk-voice" onClick={() => void startVoice().catch(() => undefined)}>
                  Couldn't get the voice ({voice.error}). Tap to try again.
                </button>
              ) : (
                <div className="walk-voice faint">
                  <Volume2 size={18} /> The coach will talk you through it.
                </div>
              )}
            </div>
          ) : (
            <div className="walk-card">
              <div className="walk-head">
                {step?.head?.cls && <ClassIcon cls={step.head.cls} size={22} />}
                <b>{done ? "That's the game" : step?.head?.text}</b>
              </div>
              <div className="walk-say">
                <span className="walk-face" aria-hidden>
                  🥷
                </span>
                <p>{done ? 'Tap Again to watch it once more, or Full review for every move.' : step?.say}</p>
              </div>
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
              <button className="ctl-round" onClick={() => jump(momentNow - 1)} aria-label="Previous moment">
                <SkipBack size={22} />
              </button>
              <button
                className="ctl-round big"
                onClick={() => {
                  unlockAudio();
                  setPlaying((p) => !p);
                }}
                aria-label={playing ? 'Pause' : 'Play'}
              >
                {playing ? <Pause size={28} /> : <Play size={28} />}
              </button>
              <button className="ctl-round" onClick={() => jump(momentNow + 1)} aria-label="Next moment">
                <SkipForward size={22} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

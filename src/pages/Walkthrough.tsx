// `#/coach/<game>`: your game's key moments, one card per tap. Tap ▶ (or swipe)
// for the next card, ◀ to go back: each card sets the board, plays its move,
// draws what it's about and shows the coach's note. The voice is optional: with
// the speaker on, it reads each card as you get to it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Color } from 'chess.js';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { ChevronLeft, ChevronRight, Loader2, RotateCcw, Volume2, VolumeX, X } from 'lucide-react';
import { Board } from '../components/Board';
import { ClassIcon, boardBadge } from '../components/ClassIcon';
import { Rich } from '../components/Rich';
import { playUci } from '../lib/chess/utils';
import { buildScript, scriptLines, voiceLine, type Step } from '../lib/coach/walkthrough';
import type { Tone } from '../lib/coach/teach';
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

const MOVE_MS = 750;
const BRUSH: Record<Tone, string> = { good: 'green', bad: 'red', info: 'blue' };
const READ_KEY = 'ninjacoach.readAloud';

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

const arrowsOf = (xs: Step['arrows']): DrawShape[] => (xs ?? []).map((a) => ({ orig: a.from as Key, dest: a.to as Key, brush: BRUSH[a.tone] }));
const marksOf = (xs: Step['marks']): DrawShape[] => (xs ?? []).map((m) => ({ orig: m.square as Key, brush: BRUSH[m.tone] }));

function readPref(): boolean {
  try {
    return localStorage.getItem(READ_KEY) === '1';
  } catch {
    return false;
  }
}
function savePref(on: boolean) {
  try {
    localStorage.setItem(READ_KEY, on ? '1' : '0');
  } catch {
    // Not kept: it's only a preference.
  }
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
  const [idx, setIdx] = useState(script.start);
  const [readAloud, setReadAloud] = useState(readPref);
  const [view, setView] = useState<View>(() => ({ fen: script.steps[script.start]?.fen ?? game.startFen, shapes: [], animate: false }));
  const last = script.steps.length - 1;
  const step = script.steps[Math.min(idx, last)];
  const talking = readAloud && voice.enabled && voice.status === 'ready';

  // Each card: set its board, play its moves, then draw what the note is about.
  useEffect(() => {
    const s = script.steps[idx];
    if (!s) return;
    const ctrl = new AbortController();
    const signal = ctrl.signal;
    setView({ fen: s.fen, lastMove: s.lastMove, shapes: arrowsOf(s.lead), animate: false });
    void (async () => {
      let shapes: DrawShape[] = [];
      let at = s.fen;
      let lastMove = s.lastMove;
      if (s.moves?.length) {
        await wait(s.lead?.length ? 650 : 300, signal);
        const c = new Chess(s.fen);
        for (let k = 0; k < s.moves.length; k++) {
          if (signal.aborted) return;
          const m = playUci(c, s.moves[k]);
          if (!m) break;
          playSound(soundForSan(m.san));
          if (k === 0 && s.badge) shapes = [{ orig: m.to as Key, customSvg: { html: boardBadge(s.badge) } }];
          at = c.fen();
          lastMove = [m.from, m.to];
          setView({ fen: at, lastMove, shapes, animate: true });
          if (k < s.moves.length - 1) await wait(MOVE_MS, signal);
        }
        await wait(350, signal);
      }
      if (signal.aborted) return;
      setView({ fen: at, lastMove, shapes: [...shapes, ...arrowsOf(s.arrows), ...marksOf(s.marks)], animate: false });
    })();
    if (s.kind === 'end') markDebriefed(game.id);
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, script]);

  // The voice, when it's on: reads the card, and gets the next ones ready.
  useEffect(() => {
    if (!talking) return;
    const s = script.steps[idx];
    if (!s) return;
    const ctrl = new AbortController();
    prefetch(script.steps.slice(idx + 1, idx + 3).map(voiceLine), 1);
    void say(voiceLine(s), ctrl.signal).catch(() => undefined);
    return () => {
      ctrl.abort();
      stopSpeaking();
    };
  }, [idx, talking, script]);
  useEffect(() => {
    if (voice.enabled && readAloud)
      void startVoice().then(
        () => void prepareLines(scriptLines(script)),
        () => undefined,
      );
  }, [voice.enabled, readAloud, script]);

  const go = (i: number) => setIdx(Math.max(0, Math.min(last, i)));
  const next = () => go(idx + 1);
  const back = () => go(idx - 1);
  const toggleVoice = () => {
    unlockAudio();
    const on = !readAloud;
    setReadAloud(on);
    savePref(on);
    if (on && !voice.enabled) voice.setEnabled(true);
    if (!on) stopSpeaking();
  };

  // Arrow keys, and swipes across the screen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setIdx((i) => Math.min(last, i + 1));
      if (e.key === 'ArrowLeft') setIdx((i) => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [last]);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY });
  const onTouchEnd = (e: React.TouchEvent) => {
    const t = touch.current;
    touch.current = null;
    if (!t) return;
    const dx = e.changedTouches[0].clientX - t.x;
    const dy = e.changedTouches[0].clientY - t.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? next : back)();
  };

  const momentNow = step?.moment ?? (step?.kind === 'end' ? script.moments.length : -1);
  const opp = color === 'w' ? game.black : game.white;
  const check = useMemo(() => {
    try {
      return new Chess(view.fen).inCheck();
    } catch {
      return false;
    }
  }, [view.fen]);
  const loadingVoice = readAloud && voice.enabled && (voice.status === 'downloading' || voice.status === 'loading');

  return (
    <div className="game-layout focus-screen walk-screen" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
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
                onClick={() => go(script.steps.findIndex((s) => s.moment === i))}
                aria-label={`Moment ${i + 1}`}
              />
            ))}
          </span>
          <button
            className={`icon-btn walk-voice-btn ${readAloud ? 'on' : ''}`}
            onClick={toggleVoice}
            aria-label={readAloud ? 'Stop reading the notes aloud' : 'Read the notes aloud'}
            aria-pressed={readAloud}
          >
            {loadingVoice ? <Loader2 size={18} className="spin" /> : readAloud ? <Volume2 size={20} /> : <VolumeX size={20} />}
          </button>
        </div>
        <div className="board-row">
          <Board
            fen={view.fen}
            orientation={color === 'w' ? 'white' : 'black'}
            viewOnly
            lastMove={view.lastMove}
            check={check}
            shapes={view.shapes}
            animate={view.animate}
            animationMs={280}
          />
        </div>
      </div>
      <div className="side-panel walk-panel">
        <div className="panel-body">
          <div className="walk-card" aria-live="polite">
            <div className="walk-head">
              {step?.head?.cls && <ClassIcon cls={step.head.cls} size={20} />}
              <b>{step?.head?.text}</b>
              <span className="walk-count faint">
                {idx + 1}/{script.steps.length}
              </span>
            </div>
            {step?.head?.sub && (
              <div className="walk-sub">
                <Rich text={step.head.sub} />
              </div>
            )}
            <p className="walk-note">
              <Rich text={step?.say ?? ''} />
            </p>
            {loadingVoice && (
              <p className="faint walk-voice-note">
                Getting the voice ready{voice.status === 'downloading' ? ` (${Math.round(voice.progress * 100)}%)` : ''}…
              </p>
            )}
          </div>
        </div>
        <div className="walk-controls">
          {step?.kind === 'end' ? (
            <>
              <button className="btn walk-tap" onClick={() => go(0)}>
                <RotateCcw size={18} /> Again
              </button>
              <button className="btn primary walk-tap" onClick={() => navigate(`/review/${game.id}`)}>
                Every move
              </button>
            </>
          ) : (
            <>
              <button className="btn walk-tap" onClick={back} disabled={idx === 0} aria-label="Back">
                <ChevronLeft size={22} />
              </button>
              <button className="btn primary walk-tap" onClick={next} aria-label="Next">
                <ChevronRight size={22} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

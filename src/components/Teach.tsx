// A lesson stepped through on the board: each step moves the pieces and draws
// what it talks about, the line plays one move at a time with a word on each,
// and the "your turn" step waits for you to find the move.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Color } from 'chess.js';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { ChevronLeft, ChevronRight, RotateCcw, Square as StopIcon, Volume2 } from 'lucide-react';
import { quizAccepts, type Lesson, type Tone } from '../lib/coach/teach';
import { sayable } from '../lib/coach/walkthrough';
import { legalDests, moveToUci, playUci } from '../lib/chess/utils';
import { playSound, soundForSan } from '../lib/sound';
import { say, startVoice, stopSpeaking, unlockAudio, useVoice } from '../lib/voice/coachVoice';
import type { PromotionPiece } from './Board';
import { Rich, San } from './Rich';

const BRUSH: Record<Tone, string> = { good: 'green', bad: 'red', info: 'blue' };

interface QuizState {
  tries: number;
  /** The move that answered it (yours, or the answer once shown). */
  played?: string;
  revealed: boolean;
  /** A wrong try, shown on the board for a moment. */
  wrong?: string;
}
const FRESH: QuizState = { tries: 0, revealed: false };

export interface TeachView {
  fen: string;
  lastMove?: [string, string];
  check: boolean;
  shapes: DrawShape[];
  /** Your turn: the board takes a move. */
  movable: boolean;
  dests?: Map<string, string[]>;
}

/** Drives the board through a lesson. `view` goes to the board; `panel` is the words and buttons. */
export function useTeach(lesson: Lesson | null, you: Color) {
  const [idx, setIdx] = useState(0);
  const [shown, setShown] = useState(0);
  const [replay, setReplay] = useState(0);
  const [quiz, setQuiz] = useState<QuizState>(FRESH);
  const wrongTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => setIdx(0), [lesson]);
  const steps = lesson?.steps ?? [];
  const step = steps[Math.min(idx, steps.length - 1)];

  // Each step starts from its position and plays its moves one after another.
  useEffect(() => {
    setShown(0);
    setQuiz(FRESH);
    if (!step?.moves.length) return;
    let n = 0;
    const t = setInterval(
      () => {
        n++;
        setShown(n);
        const m = step.moves[n - 1];
        if (m) playSound(soundForSan(m.san));
        if (n >= step.moves.length) clearInterval(t);
      },
      step.kind === 'line' ? 1400 : 550,
    );
    return () => clearInterval(t);
  }, [step, replay]);
  useEffect(() => () => void (wrongTimer.current && clearTimeout(wrongTimer.current)), []);

  const view = useMemo<TeachView | null>(() => {
    if (!step) return null;
    const c = new Chess(step.from);
    let last: [string, string] | undefined;
    const put = (u: string) => {
      if (playUci(c, u)) last = [u.slice(0, 2), u.slice(2, 4)];
    };
    step.moves.slice(0, shown).forEach((m) => put(m.uci));
    if (step.quiz && quiz.played) put(quiz.played);
    else if (step.quiz && quiz.wrong) put(quiz.wrong);
    const done = shown >= step.moves.length;
    const shapes: DrawShape[] = [];
    if (done && !step.quiz) {
      for (const a of step.arrows) shapes.push({ orig: a.from as Key, dest: a.to as Key, brush: BRUSH[a.tone] });
      for (const m of step.marks) shapes.push({ orig: m.square as Key, brush: BRUSH[m.tone] });
    }
    const movable = !!step.quiz && !quiz.played && !quiz.wrong;
    return { fen: c.fen(), lastMove: last, check: c.inCheck(), shapes, movable, dests: movable ? legalDests(c) : undefined };
  }, [step, shown, quiz]);

  const onMove = (from: string, to: string, promotion?: PromotionPiece) => {
    if (!step?.quiz || quiz.played || quiz.wrong) return;
    const c = new Chess(step.from);
    const mv = playUci(c, from + to + (promotion ?? ''));
    if (!mv) return;
    const uci = moveToUci(mv);
    playSound(soundForSan(mv.san));
    if (quizAccepts(step.from, step.quiz, uci)) {
      setQuiz((q) => ({ ...q, played: uci }));
      setTimeout(() => playSound('correct'), 150);
      return;
    }
    setQuiz((q) => ({ ...q, tries: q.tries + 1, wrong: uci }));
    setTimeout(() => playSound('wrong'), 150);
    wrongTimer.current = setTimeout(() => setQuiz((q) => ({ ...q, wrong: undefined })), 1000);
  };

  const reveal = () => setQuiz((q) => ({ ...q, revealed: true, played: step!.quiz!.answer, wrong: undefined }));

  let text = step?.text ?? '';
  if (step?.quiz) {
    if (quiz.played) text = quiz.revealed ? `It's ${step.quiz.answerSan}. ${step.quiz.done.replace(/^\S+! /, '')}` : step.quiz.done;
    else if (quiz.tries) text = `Not that one. ${step.quiz.hint}`;
  }
  const spoken = step ? [step.title + '.', text, ...(step.kind === 'line' ? step.moves.map((m) => `${m.san}. ${m.caption}`) : [])].join(' ') : '';

  const panel = step ? (
    <div className="teach">
      <div className="teach-head">
        <span className="coach-label">{step.title}</span>
        <span className="faint teach-count">
          {idx + 1} / {steps.length}
        </span>
        <span className="spacer" />
        <Hear text={sayable(spoken)} />
      </div>
      <p className="coach-text teach-text">
        <Rich text={text} />
      </p>
      {step.kind === 'line' && shown > 0 && (
        <ol className="teach-moves">
          {step.moves.slice(0, shown).map((m, i) => (
            <li key={i} className={i === shown - 1 ? 'now' : ''}>
              <San san={m.san} chip /> <span>{m.caption}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="teach-nav">
        <button className="btn small" disabled={idx === 0} onClick={() => setIdx((i) => i - 1)} aria-label="Back a step">
          <ChevronLeft size={16} /> Back
        </button>
        <span className="spacer" />
        {step.kind === 'line' && shown >= step.moves.length && (
          <button className="btn small ghost" onClick={() => setReplay((r) => r + 1)}>
            <RotateCcw size={14} /> Again
          </button>
        )}
        {step.quiz && !quiz.played && quiz.tries > 0 && (
          <button className="btn small" onClick={reveal}>
            Show me
          </button>
        )}
        {idx < steps.length - 1 && (
          <button className={`btn small ${!step.quiz || quiz.played ? 'primary' : ''}`} onClick={() => setIdx((i) => i + 1)} aria-label="Next step">
            {step.quiz && !quiz.played ? 'Skip' : 'Next'} <ChevronRight size={16} />
          </button>
        )}
      </div>
    </div>
  ) : null;

  return { view, panel, onMove, you, step };
}

/** Tap to hear the coach say it; tap again to stop. Stops when the words change. */
function Hear({ text }: { text: string }) {
  const voice = useVoice();
  const [talking, setTalking] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      ctrl.current?.abort();
      stopSpeaking();
      setTalking(false);
    },
    [text],
  );
  const hear = async () => {
    if (talking) {
      ctrl.current?.abort();
      stopSpeaking();
      setTalking(false);
      return;
    }
    unlockAudio();
    if (!voice.enabled) voice.setEnabled(true);
    const c = new AbortController();
    ctrl.current = c;
    setTalking(true);
    try {
      await startVoice();
      await say(text, c.signal);
    } catch {
      // No voice just now: the words are there to read.
    } finally {
      if (ctrl.current === c) setTalking(false);
    }
  };
  const getting = talking && (voice.status === 'downloading' || voice.status === 'loading');
  return (
    <button className="nc-mini" onClick={() => void hear()} aria-label={talking ? 'Stop' : 'Hear it'}>
      {talking && !getting ? <StopIcon size={12} /> : <Volume2 size={14} />}
      {getting ? (voice.status === 'downloading' ? ` ${Math.round(voice.progress * 100)}%` : ' …') : talking ? ' Stop' : ' Hear it'}
    </button>
  );
}

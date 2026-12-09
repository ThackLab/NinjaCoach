// `#/`: the coach, on one screen. What it's doing (only while it works), the
// game to go over next, your numbers for the games you've chosen (kind and
// how many), the moves that matter, and four ways to train.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Crosshair, Dumbbell, Map as MapIcon, Square, Volume2 } from 'lucide-react';
import { ClassIcon } from '../components/ClassIcon';
import { focusHabit } from '../lib/coach/debrief';
import { formReport, ratingFor } from '../lib/coach/form';
import { computeStats } from '../lib/stats';
import { prepareLines, say, startVoice, stopSpeaking, unlockAudio, useVoice } from '../lib/voice/coachVoice';
import { sentences } from '../lib/voice/text';
import { useStatGames } from '../state/statGames';
import { askBatteryExempt, canWorkLocked, isBatteryExempt } from '../lib/platform';
import { navigate } from '../lib/router';
import type { GameRecord } from '../lib/storage/db';
import { CLASS_META, type Classification } from '../lib/review/types';
import { useReviewer } from '../state/reviewer';
import { useRecentReviews, useSummaries } from '../state/summaries';
import { TYPE_LABEL, reviewBacklog, reviewable, useBacklog, useLibrary, useSync } from '../state/sync';
import { timeClassOf } from '../lib/stats';
import { Modal } from '../components/Widgets';
import { GamePickers } from '../components/Pickers';
import { usePracticeDue } from '../state/practice';
import { useSettings } from '../state/settings';
import { useSensei } from '../state/sensei';
import { useMateDrill } from '../state/mates';

/** The moves worth counting at a glance; the full breakdown is on Stats. */
const KEY: Classification[] = ['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder'];
const MOMENT_KIND: Partial<Record<Classification, string>> = {
  brilliant: 'brilliant',
  great: 'great',
  mistake: 'mistake',
  miss: 'miss',
  blunder: 'blunder',
};
const opp = (g: GameRecord) => (g.userColor === 'w' ? g.black : g.white);
const outcome = (g: GameRecord) => (g.result === '1/2-1/2' ? 'd' : (g.result === '1-0') === (g.userColor === 'w') ? 'w' : 'l');

/** The games the numbers on the coach screen come from, newest first, to check against chess.com. */
function CountedGames({ games, onClose }: { games: GameRecord[]; onClose: () => void }) {
  const { keep, gameType } = useSync();
  const r = { w: 0, d: 0, l: 0 };
  for (const g of games) r[outcome(g)]++;
  const kind = gameType === 'all' ? '' : `${TYPE_LABEL[gameType].toLowerCase()} `;
  return (
    <Modal onClose={onClose}>
      <h2 style={{ margin: '0 0 4px' }}>{keep ? `Your last ${games.length} ${kind}games` : `All your ${kind}games`}</h2>
      <p className="muted" style={{ margin: '0 0 10px', fontSize: '0.86rem' }}>
        {r.w} won, {r.d} drawn, {r.l} lost, newest first, with chess.com's results.
        {gameType !== 'all' && ` Only ${kind}games: chess.com's history mixes every kind unless you filter it.`}
      </p>
      <div className="nc-counted">
        {games.map((g) => {
          const o = outcome(g);
          const them = opp(g);
          return (
            <button key={g.id} className="nc-counted-row" onClick={() => g.reviewedAt && navigate(`/review/${g.id}`)}>
              <span className={`result-chip ${o === 'w' ? 'win' : o === 'l' ? 'loss' : 'draw'}`}>{o === 'w' ? 'W' : o === 'l' ? 'L' : '½'}</span>
              <span className="nc-counted-who">
                vs {them.name}
                {them.elo ? ` (${them.elo})` : ''}
              </span>
              <span className="faint">
                {gameType === 'all' ? `${TYPE_LABEL[timeClassOf(g) as keyof typeof TYPE_LABEL] ?? ''} · ` : ''}
                {new Date(g.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
              </span>
            </button>
          );
        })}
      </div>
      <button className="btn" style={{ marginTop: 10, width: '100%' }} onClick={onClose}>
        Close
      </button>
    </Modal>
  );
}

/** Your newest games as one row of small squares: reviewed (with the result), being reviewed, or waiting. */
function GameTally({ games }: { games: GameRecord[] }) {
  const jobs = useReviewer((s) => s.jobs);
  return (
    <div className="nc-strip" aria-label="Your newest games">
      {games.map((g) => {
        const job = jobs[g.id];
        const running = job?.status === 'running';
        const o = outcome(g);
        const state = g.reviewedAt || !reviewable(g) ? 'done' : running ? 'now' : 'todo';
        return (
          <button
            key={g.id}
            className={`nc-dot ${state} ${o}`}
            aria-label={`${o === 'w' ? 'Won' : o === 'l' ? 'Lost' : 'Drew'} vs ${opp(g).name}: ${state === 'done' ? 'reviewed' : state === 'now' ? 'being reviewed' : 'waiting'}`}
            onClick={() => g.reviewedAt && navigate(`/review/${g.id}`)}
            style={running ? ({ '--p': `${Math.round((100 * job.done) / Math.max(1, job.total))}%` } as React.CSSProperties) : undefined}
          />
        );
      })}
    </div>
  );
}

/** The coach's few words on how your chosen games are going, with a button to hear him say it. */
function CoachWord({ text, prepare, habit }: { text: string; prepare: boolean; habit: boolean }) {
  const voice = useVoice();
  const [talking, setTalking] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      ctrl.current?.abort();
      stopSpeaking();
    },
    [],
  );
  // Its first sentence is made ahead (once the reviews are done), so it starts at once; the rest is
  // made while that plays. Only the first, so it doesn't hold up the voice for the game walkthroughs.
  useEffect(() => {
    if (prepare && voice.status === 'ready') void prepareLines(sentences(text).slice(0, 1));
  }, [prepare, voice.status, text]);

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
  const label = !talking
    ? 'Hear it'
    : voice.status === 'downloading'
      ? `Getting the voice… ${Math.round(voice.progress * 100)}%`
      : voice.status === 'loading'
        ? 'Getting the voice…'
        : 'Stop';
  return (
    <section className="nc-word">
      <span className="nc-word-face" aria-hidden>
        🥷
      </span>
      <p>{text}</p>
      <div className="nc-word-foot">
        {habit && (
          <button className="nc-mini" onClick={() => navigate('/practice')}>
            Practise it <ChevronRight size={14} />
          </button>
        )}
        <button className="nc-mini" onClick={() => void hear()}>
          {talking && label === 'Stop' ? <Square size={12} /> : <Volume2 size={14} />} {label}
        </button>
      </div>
    </section>
  );
}

export function HomePage() {
  const sync = useSync();
  const { games, reviewed } = useLibrary();
  const summaries = useSummaries();
  const recent = useRecentReviews(12);
  const job = useReviewer((s) => Object.values(s.jobs).find((j) => j.status === 'running'));
  const due = usePracticeDue();
  const locked = useSettings((st) => st.lockedReviews) && canWorkLocked;
  const [exempt, setExempt] = useState(isBatteryExempt);
  const [counted, setCounted] = useState(false);
  const senseiGame = useSensei((st) => st.game);
  const mates = useMateDrill();

  const total = games?.length ?? 0;
  const latest = games?.find((g) => g.reviewedAt && !sync.debriefed[g.id]);
  const done = useMemo(() => (games ?? []).filter((g) => summaries?.has(g.id)), [games, summaries]);
  const sums = useMemo(() => {
    const t: Partial<Record<Classification, number>> = {};
    let acc = 0;
    for (const g of done) {
      const s = summaries!.get(g.id)!;
      for (const [k, v] of Object.entries(s.counts)) t[k as Classification] = (t[k as Classification] ?? 0) + (v ?? 0);
      acc += s.accuracy;
    }
    // Results are chess.com's, for every chosen game: reviewed or not, however short.
    const r = { w: 0, d: 0, l: 0 };
    for (const g of games ?? []) r[outcome(g)]++;
    return { t, acc: done.length ? acc / done.length : null, r };
  }, [games, done, summaries]);
  const habit = useMemo(() => (recent?.length ? focusHabit(recent) : null), [recent]);
  // The same numbers as the Stats screen, for the coach's word and the rating.
  const statGames = useStatGames();
  const stats = useMemo(() => (statGames?.length ? computeStats(statGames) : null), [statGames]);
  const word = useMemo(
    () => (stats ? formReport(stats, { keep: sync.keep, type: sync.gameType }, habit) : null),
    [stats, sync.keep, sync.gameType, habit],
  );
  const r = stats ? ratingFor(stats, sync.gameType) : null;
  const rating = r?.now ?? null;
  const ratingChange = r && r.series.length > 1 ? r.change : null;
  const backlog = useBacklog((st) => st.active);
  const failed = useReviewer((st) => Object.values(st.jobs).find((j) => j.status === 'error'));
  const pending = total > 0 && reviewed < total;
  // Games still to review but nothing working on them (a review failed): say so, and let you carry on.
  const idle = pending && !sync.syncing && !backlog && !job;
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (!idle) return setStalled(false);
    const t = setTimeout(() => setStalled(true), 2500);
    return () => clearTimeout(t);
  }, [idle]);
  const working = sync.syncing || (pending && !stalled);
  const reviewedSoFar = done.length + (games ?? []).filter((g) => !reviewable(g)).length;

  return (
    <div className="page narrow nc-home nc-dash">
      {working && (
        <section className="nc-work">
          <div className="nc-work-top">
            <b>
              {sync.syncing
                ? sync.fetched
                  ? `Fetching games… ${sync.fetched.games} found`
                  : 'Fetching games…'
                : `Reviewing ${reviewed + 1} of ${total}${job ? ` · ${Math.round((100 * job.done) / Math.max(1, job.total))}%` : ''}`}
            </b>
            {locked && !exempt && !sync.syncing && (
              <button
                className="nc-mini"
                onClick={() => {
                  askBatteryExempt();
                  setTimeout(() => setExempt(isBatteryExempt()), 4000);
                }}
              >
                Keep going when locked
              </button>
            )}
          </div>
          {!sync.syncing && <GameTally games={(games ?? []).slice(0, 20)} />}
        </section>
      )}
      {stalled && !sync.lastError && (
        <button className="nc-work warn" onClick={() => void reviewBacklog()}>
          <b>Reviews stopped</b>
          {failed?.error ? ` (${failed.error.replace(/\.$/, '')})` : ''}. Tap to carry on.
        </button>
      )}
      {sync.lastError && !sync.syncing && (
        <button className="nc-work warn" onClick={() => void sync.sync(true)}>
          <b>Couldn't reach chess.com.</b> Tap to try again.
        </button>
      )}

      {latest ? (
        <button className="nc-next" onClick={() => navigate(`/coach/${latest.id}`)}>
          <span className={`result-chip ${outcome(latest) === 'w' ? 'win' : outcome(latest) === 'l' ? 'loss' : 'draw'}`}>
            {outcome(latest) === 'w' ? 'W' : outcome(latest) === 'l' ? 'L' : '½'}
          </span>
          <span className="nc-next-body">
            <span className="faint">Go over your game</span>
            <b>
              vs {opp(latest).name}
              {opp(latest).elo ? ` (${opp(latest).elo})` : ''}
            </b>
          </span>
          <span className="nc-next-go">
            Debrief <ChevronRight size={16} />
          </span>
        </button>
      ) : (
        total > 0 && !working && <p className="faint nc-caught">All caught up. Your next chess.com game will be ready here.</p>
      )}

      {word && <CoachWord text={word} prepare={!working} habit={!!habit} />}

      <section className="card-box nc-sum">
        <div className="nc-sum-head">
          <GamePickers />
          <span className="spacer" />
          <a className="nc-more" href="#/stats">
            Stats <ChevronRight size={14} />
          </a>
        </div>
        {counted && games && <CountedGames games={games} onClose={() => setCounted(false)} />}
        <div className="nc-tiles">
          <div>
            <span className="k">Accuracy</span>
            <b>{sums.acc !== null ? sums.acc.toFixed(1) : '–'}</b>
          </div>
          <button
            className="nc-res"
            onClick={() => setCounted(true)}
            aria-label={`Results: ${sums.r.w} won, ${sums.r.d} drawn, ${sums.r.l} lost. Show the games`}
          >
            <span className="k">Results ›</span>
            <b>
              <span className="w">{sums.r.w}W</span>
              {sums.r.d > 0 && <> {sums.r.d}D</>} <span className="l">{sums.r.l}L</span>
            </b>
          </button>
          <div>
            <span className="k">Rating</span>
            <b>
              {rating ?? '–'}
              {ratingChange ? (
                <small className={ratingChange > 0 ? 'up' : 'down'}>{ratingChange > 0 ? ` +${ratingChange}` : ` ${ratingChange}`}</small>
              ) : null}
            </b>
          </div>
        </div>
        <div className="nc-keys">
          {KEY.map((c) => (
            <button
              key={c}
              className="nc-key"
              title={CLASS_META[c].label}
              onClick={() => MOMENT_KIND[c] && navigate(`/moments?kind=${MOMENT_KIND[c]}`)}
              aria-label={`${CLASS_META[c].label}: ${sums.t[c] ?? 0}`}
            >
              <ClassIcon cls={c} size={18} />
              <b>{sums.t[c] ?? 0}</b>
            </button>
          ))}
        </div>
        {reviewedSoFar < total && (
          <p className="faint nc-sum-note">
            Accuracy and moves from {done.length} of {total} games so far.
          </p>
        )}
      </section>

      <div className="nc-grid">
        <button className="nc-tile sensei" onClick={() => navigate('/sensei')}>
          <span className="nc-tile-ico" aria-hidden>
            🥷
          </span>
          <b>{senseiGame && !senseiGame.result ? 'Back to Sensei' : 'Play Sensei'}</b>
          <span className="faint">Coached game</span>
        </button>
        <button className="nc-tile" onClick={() => navigate('/practice')}>
          <span className="nc-tile-ico">
            <Dumbbell size={20} />
          </span>
          <b>Practice</b>
          <span className="faint">{due ? `${due} due` : 'Your mistakes'}</span>
        </button>
        <button className="nc-tile" onClick={() => navigate('/mates')}>
          <span className="nc-tile-ico">
            <Crosshair size={20} />
          </span>
          <b>Mate drill</b>
          <span className="faint">{mates?.queue.length ? `${mates.queue.length} today` : mates?.all.length ? 'Done today' : 'None yet'}</span>
        </button>
        <button className="nc-tile" onClick={() => navigate('/openings')}>
          <span className="nc-tile-ico">
            <MapIcon size={20} />
          </span>
          <b>Openings</b>
          <span className="faint">Where they go wrong</span>
        </button>
      </div>

      {habit && !word && (
        <button className="nc-habit" onClick={() => navigate('/practice')}>
          <span aria-hidden>{habit.icon}</span>
          <span>
            <span className="faint">Work on</span> <b>{habit.title}</b>
          </span>
          <ChevronRight size={16} />
        </button>
      )}
    </div>
  );
}

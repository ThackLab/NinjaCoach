// `#/stats`: everything worth counting in your last 20 games, the kind of
// numbers chess.com keeps behind its paywall. Results every which way, how
// games end, streaks and rating, accuracy and game rating, move quality next
// to your opponents', phases, pieces, time use, openings, tactics, castling
// and style, and the mistakes that keep coming back.
import { useMemo, useState, type ReactNode } from 'react';
import { ClassIcon } from '../components/ClassIcon';
import { Meter, PageHead, SectionTitle } from '../components/ui';
import { navigate } from '../lib/router';
import { CLASS_META } from '../lib/review/types';
import { computeStats, type Bucket, type Stats, type WDL } from '../lib/stats';
import { useStatGames } from '../state/statGames';
import { GamePickers, typeWord } from '../components/Pickers';
import { useSync } from '../state/sync';

const pct = (x: number) => `${Math.round(x * 100)}%`;
/** The win rate: games won out of games played, the same on every screen. */
const winPct = (x: WDL) => pct(x.games ? x.w / x.games : 0);
const one = (x: number | null | undefined) => (x === null || x === undefined ? '–' : x.toFixed(1));
const signed = (x: number) => (x > 0 ? `+${x}` : `${x}`);
const ENDING: Record<string, string> = {
  checkmate: 'Checkmate',
  resignation: 'Resignation',
  timeout: 'Time',
  abandonment: 'Abandoned',
  agreement: 'Agreement',
  stalemate: 'Stalemate',
  'threefold repetition': 'Repetition',
  'insufficient material': 'Insufficient material',
  'timeout vs insufficient material': 'Time vs insufficient material',
  '50-move rule': '50-move rule',
  other: 'Other',
};

/** Wins, draws and losses as one bar, with the counts written beside it. */
export function WdlBar({ wdl }: { wdl: WDL }) {
  const seg = (n: number, cls: string, label: string) =>
    n > 0 ? <span className={`st-seg ${cls}`} style={{ flexGrow: n }} title={`${n} ${label}`} /> : null;
  return (
    <span className="st-wdl" aria-label={`${wdl.w} won, ${wdl.d} drawn, ${wdl.l} lost`}>
      <span className="st-bar">
        {seg(wdl.w, 'w', 'won')}
        {seg(wdl.d, 'd', 'drawn')}
        {seg(wdl.l, 'l', 'lost')}
      </span>
      <span className="st-wdl-n">
        <b>{wdl.w}</b>W <b>{wdl.d}</b>D <b>{wdl.l}</b>L
      </span>
    </span>
  );
}

function Tile({ k, v, sub, onClick }: { k: string; v: ReactNode; sub?: ReactNode; onClick?: () => void }) {
  return (
    <div className={`st-tile ${onClick ? 'link' : ''}`} onClick={onClick} role={onClick ? 'button' : undefined}>
      <span className="k">{k}</span>
      <span className="v num-display">{v}</span>
      {sub && <span className="s">{sub}</span>}
    </div>
  );
}

function Buckets({ rows, accuracy }: { rows: Bucket[]; accuracy?: boolean }) {
  if (!rows.length) return null;
  return (
    <div className="st-rows">
      {rows.map((b) => (
        <div key={b.key} className="st-row">
          <span className="st-label">
            {b.label}
            <span className="faint">
              {' '}
              · {b.wdl.games} game{b.wdl.games === 1 ? '' : 's'}
              {accuracy && b.accuracy !== null && b.accuracy !== undefined ? ` · ${b.accuracy.toFixed(1)} accuracy` : ''}
            </span>
          </span>
          <WdlBar wdl={b.wdl} />
          <span className="st-score">{winPct(b.wdl)}</span>
        </div>
      ))}
    </div>
  );
}

/** A line through your games, oldest to newest; tap a point to read it. */
function Trend({ values, unit = '', label }: { values: number[]; unit?: string; label: string }) {
  const [at, setAt] = useState<number | null>(null);
  if (values.length < 2) return null;
  const w = 300;
  const h = 70;
  const pad = 6;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (i: number) => pad + (i / (values.length - 1)) * (w - 2 * pad);
  const y = (v: number) => h - pad - ((v - min) / span) * (h - 2 * pad);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const pick = (clientX: number, el: SVGSVGElement) => {
    const r = el.getBoundingClientRect();
    const i = Math.round(((clientX - r.left) / r.width) * (values.length - 1));
    setAt(Math.max(0, Math.min(values.length - 1, i)));
  };
  return (
    <div className="st-trend">
      {at !== null && (
        <div className="st-trend-read faint">
          Game {at + 1} of {values.length}: <b>{values[at].toFixed(unit ? 1 : 0)}</b>
          {unit}
        </div>
      )}
      <svg
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        style={{ width: '100%', height: h }}
        onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
        onPointerMove={(e) => e.buttons && pick(e.clientX, e.currentTarget)}
        aria-label={label}
      >
        <polyline points={pts} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {at !== null && (
          <>
            <line x1={x(at)} x2={x(at)} y1={0} y2={h} stroke="var(--line-strong)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            <circle
              cx={x(at)}
              cy={y(values[at])}
              r="4.5"
              fill="var(--accent)"
              stroke="var(--surface)"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
      </svg>
    </div>
  );
}

function Endings({ title, counts }: { title: string; counts: Record<string, number> }) {
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((a, [, n]) => a + n, 0);
  if (!total) return null;
  return (
    <div className="st-end">
      <div className="st-end-head">
        <b>{title}</b>
        <span className="faint">{total}</span>
      </div>
      {rows.map(([k, n]) => (
        <div key={k} className="st-end-row">
          <span>{ENDING[k] ?? k}</span>
          <Meter value={n / total} />
          <span className="st-num">{n}</span>
        </div>
      ))}
    </div>
  );
}

const open = (id: string) => () => navigate(`/review/${id}`);

type StatTab = 'overview' | 'results' | 'accuracy' | 'moves' | 'time' | 'openings';
const STAT_TABS: [StatTab, string][] = [
  ['overview', 'Overview'],
  ['results', 'Results'],
  ['accuracy', 'Accuracy'],
  ['moves', 'Moves'],
  ['time', 'Time'],
  ['openings', 'Openings'],
];

export function StatsPage() {
  const all = useStatGames();
  const keep = useSync((st) => st.keep);
  const gameType = useSync((st) => st.gameType);
  const syncing = useSync((st) => st.syncing);
  const [tab, setTab] = useState<StatTab>('overview');
  const list = useMemo(() => all ?? [], [all]);
  const s: Stats | null = useMemo(() => (list.length ? computeStats(list) : null), [list]);

  if (!all) return <div className="page narrow">Loading…</div>;
  if (!s) {
    return (
      <div className="page narrow">
        <PageHead title="Stats" />
        <p className="muted">Your stats appear here as soon as your games come in from chess.com.</p>
      </div>
    );
  }

  return (
    <div className="page narrow stats">
      <div className="st-top">
        <h1>Stats</h1>
        <GamePickers />
      </div>
      <p className="faint st-sub-line">
        {`${keep ? `Your last ${s.games}` : `All ${s.games} of your`} ${typeWord(gameType)}game${s.games === 1 ? '' : 's'}`}
        {syncing ? ' · fetching…' : s.reviewed < s.games ? ` · move stats from the ${s.reviewed} reviewed so far` : ''}
      </p>

      <div className="rv-tabs st-tabs" role="tablist">
        {STAT_TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'overview' && (
        <>
          {/* ------------------------------------------------ overview */}
          <section className="card-box st-hero">
            <div className="st-hero-top">
              <div>
                <span className="k">Win rate</span>
                <span className="num-display st-big">{winPct(s.overall)}</span>
              </div>
              <WdlBar wdl={s.overall} />
            </div>
            <div className="st-tiles">
              <Tile k="Games" v={s.overall.games} sub={`${s.overall.w} won · ${s.overall.l} lost`} />
              <Tile k="Accuracy" v={one(s.accuracy?.avg)} sub={s.accuracy ? `them ${s.accuracy.opponents.toFixed(1)}` : 'once reviewed'} />
              <Tile k="Game rating" v={s.accuracy?.gameRating ?? '–'} sub="how you played" />
              <Tile k="Opponents" v={s.opponents.avgRating ?? '–'} sub="average rating" />
            </div>
          </section>

          {/* ------------------------------------------------ rating */}
          {s.ratings.length > 0 && (
            <>
              <SectionTitle>chess.com rating</SectionTitle>
              {s.ratings.map((r) => (
                <section key={r.timeClass} className="card-box st-card">
                  <div className="st-card-head">
                    <b>{r.label}</b>
                    <span className="num-display st-mid">{r.now}</span>
                    <span className={r.change >= 0 ? 'st-up' : 'st-down'}>{signed(r.change)}</span>
                  </div>
                  <div className="st-rating-sub">
                    Peak <b>{r.peak}</b> · low <b>{r.low}</b> · <b>{r.series.length}</b> game{r.series.length === 1 ? '' : 's'}
                  </div>
                </section>
              ))}
            </>
          )}

          {/* ------------------------------------------------ streaks */}
          <SectionTitle>Streaks</SectionTitle>
          <div className="st-tiles">
            <Tile
              k="Current"
              v={s.streaks.current ? `${s.streaks.current.n}` : '–'}
              sub={
                s.streaks.current
                  ? s.streaks.current.kind === 'w'
                    ? 'wins in a row'
                    : s.streaks.current.kind === 'l'
                      ? 'losses in a row'
                      : 'draws in a row'
                  : undefined
              }
            />
            <Tile k="Best win streak" v={s.streaks.longestWin} />
            <Tile k="Unbeaten run" v={s.streaks.longestUnbeaten} sub="wins and draws" />
            <Tile k="Worst losing run" v={s.streaks.longestLoss} />
          </div>
        </>
      )}
      {tab === 'results' && (
        <>
          {/* ------------------------------------------------ results */}
          <SectionTitle>Results by colour</SectionTitle>
          <Buckets rows={s.byColor} accuracy />
          {s.byTimeClass.length > 1 && (
            <>
              <SectionTitle>Results by time control</SectionTitle>
              <Buckets rows={s.byTimeClass} accuracy />
            </>
          )}
          <SectionTitle>Results by opponent</SectionTitle>
          <Buckets rows={s.byOpponent} />
          <div className="st-tiles two">
            {s.opponents.bestWin && (
              <Tile k="Best win" v={s.opponents.bestWin.elo} sub={`vs ${s.opponents.bestWin.name}`} onClick={open(s.opponents.bestWin.gameId)} />
            )}
            {s.opponents.worstLoss && (
              <Tile
                k="Toughest loss"
                v={s.opponents.worstLoss.elo}
                sub={`to ${s.opponents.worstLoss.name}`}
                onClick={open(s.opponents.worstLoss.gameId)}
              />
            )}
          </div>

          <SectionTitle>How your games end</SectionTitle>
          <div className="st-ends">
            <Endings title="You won by" counts={s.endings.wins} />
            <Endings title="You lost by" counts={s.endings.losses} />
            <Endings title="Drawn by" counts={s.endings.draws} />
          </div>
        </>
      )}
      {tab === 'accuracy' && (
        <>
          {/* ------------------------------------------------ accuracy */}
          {s.accuracy && (
            <>
              <SectionTitle>Accuracy</SectionTitle>
              <section className="card-box st-card">
                <div className="st-tiles">
                  <Tile k="Average" v={s.accuracy.avg.toFixed(1)} sub={`opponents ${s.accuracy.opponents.toFixed(1)}`} />
                  <Tile k="Best game" v={s.accuracy.best.value.toFixed(1)} sub="tap to open" onClick={open(s.accuracy.best.gameId)} />
                  <Tile k="Worst game" v={s.accuracy.worst.value.toFixed(1)} sub="tap to open" onClick={open(s.accuracy.worst.gameId)} />
                  <Tile k="Avg centipawn loss" v={Math.round(s.accuracy.acpl)} sub={`opponents ${Math.round(s.accuracy.opponentsAcpl)}`} />
                </div>
                <div className="st-tiles three">
                  <Tile k="In wins" v={one(s.accuracy.inWins)} />
                  <Tile k="In draws" v={one(s.accuracy.inDraws)} />
                  <Tile k="In losses" v={one(s.accuracy.inLosses)} />
                </div>

                <Trend values={s.accuracy.series} unit="%" label="Accuracy" />
              </section>
            </>
          )}

          {/* ------------------------------------------------ phases */}
          {s.phases && (
            <>
              <SectionTitle>By phase</SectionTitle>
              <div className="st-table">
                <div className="st-tr head">
                  <span />
                  <span>Accuracy</span>
                  <span>Points lost</span>
                </div>
                {(['opening', 'middlegame', 'endgame'] as const).map((ph) => (
                  <div key={ph} className="st-tr">
                    <span>{ph[0].toUpperCase() + ph.slice(1)}</span>
                    <span className="st-num">{one(s.phases!.accuracy[ph])}</span>
                    <span className="st-meter">
                      <Meter value={s.phases!.lostShare[ph]} /> {pct(s.phases!.lostShare[ph])}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* ------------------------------------------------ tactics */}
          {s.reviewed > 0 && (
            <>
              <SectionTitle>Tactics</SectionTitle>
              <div className="st-tiles">
                <Tile k="Brilliant moves" v={s.tactics.brilliant} sub={`great moves ${s.tactics.great}`} />
                <Tile k="Missed wins" v={s.tactics.missedWins} sub={`mates missed ${s.tactics.matesMissed}`} />
                <Tile
                  k="Blunders a game"
                  v={(s.tactics.blunders / s.reviewed).toFixed(1)}
                  sub={`mistakes ${(s.tactics.mistakes / s.reviewed).toFixed(1)} · inaccuracies ${(s.tactics.inaccuracies / s.reviewed).toFixed(1)}`}
                />
                <Tile
                  k="Winning positions won"
                  v={s.tactics.winning ? `${s.tactics.converted} of ${s.tactics.winning}` : '–'}
                  sub={s.tactics.losing ? `lost positions saved ${s.tactics.saved} of ${s.tactics.losing}` : undefined}
                />
              </div>
            </>
          )}
        </>
      )}
      {tab === 'moves' && (
        <>
          {/* ------------------------------------------------ move quality */}
          {s.quality.length > 0 && (
            <>
              <SectionTitle>Move quality (per game)</SectionTitle>
              <div className="st-table q">
                <div className="st-tr head">
                  <span />
                  <span>You</span>
                  <span>Opponents</span>
                  <span>Total</span>
                </div>
                {s.quality
                  .filter((q) => q.cls !== 'book')
                  .map((q) => (
                    <div key={q.cls} className="st-tr">
                      <span className="st-cls">
                        <ClassIcon cls={q.cls} size={16} /> {CLASS_META[q.cls].label}
                      </span>
                      <span
                        className={`st-num ${q.you > q.opponents ? (['inaccuracy', 'mistake', 'miss', 'blunder'].includes(q.cls) ? 'worse' : 'better') : ''}`}
                      >
                        {q.you.toFixed(1)}
                      </span>
                      <span className="st-num faint">{q.opponents.toFixed(1)}</span>
                      <span className="st-num faint">{q.total}</span>
                    </div>
                  ))}
              </div>
            </>
          )}

          {/* ------------------------------------------------ pieces */}
          {s.pieces.length > 0 && (
            <>
              <SectionTitle>By piece</SectionTitle>
              <div className="st-table p">
                <div className="st-tr head">
                  <span />
                  <span>Moves</span>
                  <span>Accuracy</span>
                  <span>Best</span>
                  <span>Errors</span>
                </div>
                {s.pieces.map((p) => (
                  <div key={p.piece} className="st-tr">
                    <span>{p.piece}</span>
                    <span className="st-num faint">{p.moves}</span>
                    <span className="st-num">{p.accuracy.toFixed(1)}</span>
                    <span className="st-num faint">{p.best}</span>
                    <span className={`st-num ${p.errors ? 'worse' : 'faint'}`}>{p.errors}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
      {tab === 'time' && (
        <>
          {/* ------------------------------------------------ time */}
          {s.time && (
            <>
              <SectionTitle>Time</SectionTitle>
              <div className="st-tiles">
                <Tile k="Per move" v={`${s.time.secondsPerMove.toFixed(1)}s`} sub="on average" />
                <Tile k="Time left at the end" v={pct(s.time.leftAtEnd)} sub="of your clock" />
                <Tile k="Lost on time" v={s.time.lostOnTime} sub={`won on time ${s.time.wonOnTime}`} />
                <Tile
                  k="Errors in time trouble"
                  v={`${s.time.troubleErrors} of ${s.time.errors}`}
                  sub={`${pct(s.time.troubleMoves)} of moves under 10% clock`}
                />
              </div>
              <div className="st-table">
                <div className="st-tr head">
                  <span />
                  <span>Seconds a move</span>
                </div>
                {(['opening', 'middlegame', 'endgame'] as const).map((ph) => (
                  <div key={ph} className="st-tr">
                    <span>{ph[0].toUpperCase() + ph.slice(1)}</span>
                    <span className="st-num">{s.time!.byPhase[ph] === null ? '–' : `${s.time!.byPhase[ph]!.toFixed(1)}s`}</span>
                  </div>
                ))}
              </div>
              {s.time.longestThink && (
                <button
                  className="nc-link st-think"
                  onClick={() => navigate(`/review/${s.time!.longestThink!.gameId}?ply=${s.time!.longestThink!.ply}`)}
                >
                  <b>
                    Longest think: {Math.round(s.time.longestThink.seconds)}s on {s.time.longestThink.san}
                  </b>
                  <span className="faint">Tap to see the position</span>
                </button>
              )}
            </>
          )}

          {/* ------------------------------------------------ when and how long */}
          <SectionTitle>Game length</SectionTitle>
          <div className="st-tiles three">
            <Tile k="Average" v={Math.round(s.length.avgMoves)} sub="moves" />
            <Tile
              k="Quickest win"
              v={s.length.shortestWin?.moves ?? '–'}
              sub="moves"
              onClick={s.length.shortestWin ? open(s.length.shortestWin.gameId) : undefined}
            />
            <Tile
              k="Longest game"
              v={s.length.longestGame?.moves ?? '–'}
              sub="moves"
              onClick={s.length.longestGame ? open(s.length.longestGame.gameId) : undefined}
            />
          </div>

          <SectionTitle>When you play</SectionTitle>
          <div className="st-sub">Time of day</div>
          <Buckets rows={s.byTimeOfDay} />
        </>
      )}
      {tab === 'openings' && (
        <>
          {/* ------------------------------------------------ openings */}
          {s.openings.length > 0 && (
            <>
              <SectionTitle action={{ label: 'Opening explorer', href: '#/openings' }}>Your first moves</SectionTitle>
              <p className="st-hint">Tap a row to see the games it counts.</p>
              {(['w', 'b'] as const).map((c) => {
                const rows = s.openings.filter((o) => o.color === c);
                if (!rows.length) return null;
                return (
                  <div key={c} className="st-rows">
                    <div className="st-sub">As {c === 'w' ? 'White' : 'Black'}</div>
                    {rows.slice(0, 5).map((o) => (
                      <button
                        key={o.name}
                        className="st-row st-open"
                        onClick={() => navigate(`/openings?c=${c}&line=${encodeURIComponent(o.name.replace('1.', '').split(' ').join(','))}&games=1`)}
                      >
                        <span className="st-label">
                          {o.name}
                          <span className="faint">
                            {' '}
                            · {o.wdl.games} game{o.wdl.games === 1 ? '' : 's'}
                            {o.accuracy !== null ? ` · ${o.accuracy.toFixed(1)} accuracy` : ''}
                          </span>
                        </span>
                        <WdlBar wdl={o.wdl} />
                        <span className="st-score">{winPct(o.wdl)}</span>
                      </button>
                    ))}
                  </div>
                );
              })}
            </>
          )}

          {/* ------------------------------------------------ castling and style */}
          <SectionTitle>Castling and style</SectionTitle>
          <div className="st-tiles">
            <Tile
              k="You castled"
              v={`${s.castling.castled} of ${s.games}`}
              sub={`kingside ${s.castling.kingside} · queenside ${s.castling.queenside}`}
            />
            <Tile k="Castled on move" v={s.castling.avgMove ? Math.round(s.castling.avgMove) : '–'} sub="on average" />
            <Tile k="Checks a game" v={s.style.checksPerGame.toFixed(1)} />
            <Tile k="Captures a game" v={s.style.capturesPerGame.toFixed(1)} />
          </div>
        </>
      )}
    </div>
  );
}

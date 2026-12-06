// The coach's few words on how your recent games are going: results and
// rating, the best thing about your play, what's costing you most, and the
// one thing to do about it. Straight talk, short enough to read at a glance
// (and for the coach to say). Everything comes from the same numbers as the
// Stats screen, so the two always agree.
import type { Stats } from '../stats';
import { habitTrend, type Habit } from './debrief';

export interface FormScope {
  /** How many of your latest games are chosen (0 = all of them). */
  keep: number;
  /** 'all', or one kind: 'rapid', 'blitz', 'bullet', 'daily'. */
  type: string;
}

/** What each habit is, as the cause of your losses ("...and X is the biggest reason"). */
const REASON: Record<string, string> = {
  kingSafety: "your king's safety",
  backRank: 'a weak back rank',
  hanging: 'leaving pieces hanging',
  exchanges: 'miscounting trades',
  fork: 'walking into forks',
  pin: 'getting pinned',
  skewer: 'getting skewered',
  discovered: 'missing discovered attacks',
  missedMate: 'missing mates',
  missedRecapture: 'forgetting to take back',
  missedChance: 'not spotting their mistakes',
  earlyQueen: 'bringing the queen out early',
  kingWalk: 'moving the king early',
  samePieceTwice: 'moving the same piece twice in the opening',
  flankPawns: 'slow pawn moves in the opening',
  fPawn: 'weakening your king with the f-pawn',
  development: 'slow development',
  endgameKing: 'leaving your king out of the endgame',
  passedPawn: 'passed pawns',
  positional: 'loose quiet moves',
  conversion: 'letting winning positions slip',
  time: 'running short on the clock',
  castling: 'castling late',
};

/** The one thing to do about it, in a sentence. */
const FIX: Record<string, string> = {
  kingSafety: 'Before every move, look at every check they could give you.',
  backRank: 'Give your king an escape square (h3 or h6) when things are quiet.',
  hanging: "Before every move, check what's attacked.",
  exchanges: 'Count attackers and defenders before you start trading on a square.',
  fork: 'Watch where their knights can jump next, and keep your big pieces apart.',
  pin: 'Keep your king and queen off lines their bishops and rooks can reach.',
  skewer: 'Keep your king and queen off the same line as their bishops, rooks and queen.',
  discovered: 'When one of their pieces blocks a line to your king or queen, expect it to move with a threat.',
  missedMate: 'Look at every check first, even ones that give something up.',
  missedRecapture: 'When they take, first ask how you take back.',
  missedChance: 'After every move they make, look for checks, captures and threats first.',
  earlyQueen: 'Get your knights and bishops out before the queen.',
  kingWalk: 'Castle early and keep your king out of the middle.',
  samePieceTwice: 'In the opening, bring a new piece out every move.',
  flankPawns: 'In the opening, push the centre pawns and get your pieces out.',
  fPawn: 'Leave the f-pawn at home early on: it guards your king.',
  development: 'Get your pieces out and castle in the first ten moves.',
  endgameKing: 'Once the queens are off, march your king into the game.',
  passedPawn: 'Push your passed pawns, and block theirs with your king or a knight.',
  positional: 'When there is nothing to take, find your worst piece and improve it.',
  conversion: "When you're ahead, trade pieces, shut down their threats, and only then grab more.",
  time: 'Play the simple moves quickly and save your time for the big moments.',
  castling: 'Castle in the first ten moves.',
};

/** The rating to talk about: for the kind of game chosen, or the kind you play most. */
export const ratingFor = (stats: Stats, type: string) => stats.ratings.find((r) => r.timeClass === type) ?? stats.ratings[0] ?? null;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

/**
 * A few sentences on how your games are going, or null with too few games to
 * say anything worth hearing.
 */
export function formReport(stats: Stats, scope: FormScope, habit: Habit | null): string | null {
  const n = stats.overall.games;
  if (n < 3) return null;
  const { w, l } = stats.overall;
  const kind = scope.type === 'all' ? '' : ` ${scope.type}`;
  const of = scope.keep && n <= scope.keep ? `your last ${n}${kind ? `${kind} games` : ''}` : `your ${n}${kind} games`;

  // 1. Results and rating.
  const rating = ratingFor(stats, scope.type);
  const good = w >= l;
  let first = good ? `You've won ${w} of ${of}` : `You've lost ${l} of ${of}`;
  if (rating) {
    const c = rating.change;
    if (c >= 10)
      first += good
        ? ` and your rating's up ${c} to ${rating.now}, so it's heading the right way`
        : `, but your rating's still up ${c} to ${rating.now}`;
    else if (c <= -10) first += good ? `, but your rating's down ${-c} to ${rating.now}` : ` and your rating's down ${-c} to ${rating.now}`;
    else first += ` and your rating's steady at ${rating.now}`;
  }
  first += '.';

  const streak = stats.streaks.current;
  const run =
    streak && streak.n >= 3 && streak.kind !== 'd'
      ? streak.kind === 'w'
        ? `You're on a ${streak.n}-game winning streak.`
        : `That's ${streak.n} losses in a row, so take a breather between games.`
      : '';

  // 2. The best thing about your play lately.
  const t = stats.tactics;
  const acc = stats.accuracy;
  const series = acc?.series ?? [];
  const half = Math.floor(series.length / 2);
  const older = half >= 4 ? avg(series.slice(0, half)) : 0;
  const newer = half >= 4 ? avg(series.slice(half)) : 0;
  let strength = '';
  if (half >= 4 && newer - older >= 4)
    strength = `Your accuracy's climbing: ${Math.round(older)} in the older games, ${Math.round(newer)} in the newest.`;
  else if (t.brilliant + t.great >= 2) {
    const sharp =
      t.brilliant && t.great
        ? `${t.brilliant} brilliant and ${plural(t.great, 'great move')}`
        : t.brilliant
          ? plural(t.brilliant, 'brilliant move')
          : plural(t.great, 'great move');
    strength = `You can find the sharp stuff: ${sharp}.`;
  } else if (t.winning >= 3 && t.converted / t.winning >= 0.8)
    strength = `When you get ahead you finish it: you won ${t.converted} of the ${t.winning} games you were winning.`;
  else if (t.losing >= 3 && t.saved >= 2) strength = `You don't give up: you saved ${t.saved} games you were losing.`;
  else if (stats.phases) {
    const best = (Object.entries(stats.phases.accuracy) as [string, number | null][])
      .filter((e): e is [string, number] => e[1] !== null)
      .sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] >= 70) strength = `Your ${best[0]} is the strongest part of your game (${Math.round(best[1])} accuracy).`;
  }

  // 3. What's costing you, and the one thing to do about it.
  const made = [t.blunders && `made ${plural(t.blunders, 'blunder')}`, t.missedWins && `missed ${plural(t.missedWins, 'chance')}`].filter(Boolean);
  const madeThem = made.length ? `In those games you ${made.join(' and ')}` : '';
  const reason = habit ? (REASON[habit.key] ?? habit.title.toLowerCase()) : '';
  let cost = '';
  if (madeThem && reason) cost = `${madeThem}, and ${reason} is the biggest reason.`;
  else if (reason) cost = `What's costing you most is ${reason}.`;
  else if (madeThem) cost = `${madeThem}.`;
  const trend = habit ? habitTrend(habit) : null;
  const lately = trend === 'better' ? "It's coming up less lately, so keep at it." : trend === 'worse' ? "It's been coming up more lately." : '';
  const thrown =
    habit?.key !== 'conversion' && t.winning >= 3 && t.winning - t.converted >= 3 && t.converted / t.winning < 0.7
      ? `You were winning ${t.winning} games and only won ${t.converted}.`
      : habit?.key !== 'time' && (stats.time?.lostOnTime ?? 0) >= 3
        ? `${plural(stats.time!.lostOnTime, 'game')} went on the clock.`
        : '';
  const fix = habit ? (FIX[habit.key] ?? '') : '';

  // Short enough to read at a glance: drop the extras first if it runs long.
  const parts = [first, run, strength, cost, lately, thrown, fix];
  const order = [5, 4, 1, 2]; // thrown, lately, streak, strength
  let text = parts.filter(Boolean).join(' ');
  for (const k of order) {
    if (text.length <= 340) break;
    parts[k] = '';
    text = parts.filter(Boolean).join(' ');
  }
  return text;
}

import { describe, expect, it } from 'vitest';
import type { Stats } from '../stats';
import type { Habit } from './debrief';
import { formReport } from './form';

/** Just the parts of the Stats screen's numbers the coach reads. */
function stats(o: {
  w: number;
  d: number;
  l: number;
  change?: number;
  now?: number;
  streak?: { kind: 'w' | 'd' | 'l'; n: number };
  series?: number[];
  t?: Partial<Stats['tactics']>;
  lostOnTime?: number;
}): Stats {
  const games = o.w + o.d + o.l;
  return {
    overall: { w: o.w, d: o.d, l: o.l, games, score: (o.w + o.d / 2) / games },
    ratings: o.now
      ? [{ timeClass: 'blitz', label: 'Blitz', now: o.now, first: o.now - (o.change ?? 0), change: o.change ?? 0, peak: o.now, low: 0, series: [] }]
      : [],
    streaks: { current: o.streak ?? null, longestWin: 0, longestLoss: 0, longestUnbeaten: 0 },
    accuracy: { series: o.series ?? [] },
    phases: null,
    time: { lostOnTime: o.lostOnTime ?? 0 },
    tactics: {
      brilliant: 0,
      great: 0,
      missedWins: 0,
      matesMissed: 0,
      blunders: 0,
      mistakes: 0,
      inaccuracies: 0,
      winning: 0,
      converted: 0,
      losing: 0,
      saved: 0,
      ...o.t,
    },
  } as unknown as Stats;
}

const hanging: Habit = { key: 'hanging', icon: '🎯', title: 'Hanging pieces', rule: '', recent: 2, before: 2, games: 12 };

describe("the coach's word on your last 20", () => {
  it('reads like a coach, from your numbers', () => {
    const text = formReport(
      stats({ w: 11, d: 1, l: 8, change: 40, now: 199, t: { brilliant: 3, great: 10, blunders: 21, missedWins: 37 } }),
      { keep: 20, type: 'all' },
      hanging,
    );
    expect(text).toBe(
      "You've won 11 of your last 20 and your rating's up 40 to 199, so it's heading the right way. " +
        'You can find the sharp stuff: 3 brilliant and 10 great moves. ' +
        'In those games you made 21 blunders and missed 37 chances, and leaving pieces hanging is the biggest reason. ' +
        "Before every move, check what's attacked.",
    );
  });

  it('is straight about a bad run', () => {
    const text = formReport(
      stats({ w: 5, d: 0, l: 15, change: -60, now: 340, streak: { kind: 'l', n: 4 }, t: { blunders: 30 } }),
      { keep: 20, type: 'blitz' },
      { ...hanging, key: 'fork', recent: 3, before: 1 },
    )!;
    expect(text).toContain("You've lost 15 of your last 20 blitz games and your rating's down 60 to 340.");
    expect(text).toContain("That's 4 losses in a row");
    expect(text).toContain('walking into forks is the biggest reason');
    expect(text).toContain("It's been coming up more lately.");
  });

  it('notices when your accuracy is climbing', () => {
    const text = formReport(stats({ w: 10, d: 0, l: 10, series: [55, 58, 60, 57, 66, 70, 68, 72] }), { keep: 20, type: 'all' }, null)!;
    expect(text).toContain("Your accuracy's climbing: 58 in the older games, 69 in the newest.");
  });

  it('names a habit of throwing away won games, without saying it twice', () => {
    const text = formReport(
      stats({ w: 6, d: 0, l: 14, change: -18, now: 410, t: { blunders: 44, missedWins: 57, winning: 12, converted: 2, losing: 6, saved: 5 } }),
      { keep: 20, type: 'all' },
      { ...hanging, key: 'conversion', recent: 1, before: 2 },
    )!;
    expect(text).toContain('and letting winning positions slip is the biggest reason.');
    expect(text).not.toContain('You were winning 12 games');
    expect(text).toMatch(/When you're ahead, trade pieces/);
  });

  it('says nothing with too few games', () => {
    expect(formReport(stats({ w: 1, d: 0, l: 1 }), { keep: 20, type: 'all' }, null)).toBeNull();
  });

  it('stays short enough to read at a glance', () => {
    const text = formReport(
      stats({
        w: 4,
        d: 0,
        l: 16,
        change: -80,
        now: 300,
        streak: { kind: 'l', n: 6 },
        lostOnTime: 5,
        t: { brilliant: 2, great: 4, blunders: 40, missedWins: 50, winning: 9, converted: 3 },
      }),
      { keep: 20, type: 'all' },
      { ...hanging, key: 'discovered', recent: 3, before: 1 },
    )!;
    expect(text.length).toBeLessThanOrEqual(340);
    expect(text).toContain('biggest reason');
  });
});

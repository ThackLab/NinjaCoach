import { describe, expect, it } from 'vitest';
import type { GameRecord } from '../lib/storage/db';
import { windowGames } from './sync';

let n = 0;
const g = (white: string, black: string, extra: Partial<GameRecord> = {}): GameRecord =>
  ({
    id: `imp-chesscom-${++n}`,
    createdAt: n,
    source: 'import',
    white: { name: white },
    black: { name: black },
    result: '1-0',
    moves: ['e2e4'],
    timeControl: 'blitz',
    userColor: white.toLowerCase() === 'me' || white === 'Old' ? 'w' : 'b',
    url: `https://chess.com/game/${n}`,
    ...extra,
  }) as GameRecord;

describe('the games the coach counts', () => {
  it("keeps only the current account's chess.com games, newest first", () => {
    const list = [g('Me', 'x'), g('y', 'me'), g('Old', 'z')];
    expect(windowGames(list, 20, 'all', 'me').map((x) => x.white.name)).toEqual(['y', 'Me']);
  });

  it('counts a game brought in twice once', () => {
    const a = g('Me', 'x');
    const list = [a, { ...a, id: 'imp-chesscom-dupe' }, g('Me', 'w')];
    expect(windowGames(list, 20, 'all', 'me')).toHaveLength(2);
  });

  it('takes the newest ones up to the window', () => {
    const list = Array.from({ length: 30 }, () => g('Me', 'x'));
    const w = windowGames(list, 20, 'all', 'me');
    expect(w).toHaveLength(20);
    expect(w[0].createdAt).toBeGreaterThan(w[19].createdAt);
  });
});

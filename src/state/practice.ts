// Your practice positions: the mistakes from the games you've chosen on the
// coach screen (your last 20, of the kind picked there). Positions from older
// games are kept, just not asked, and come back if you choose more games.
import { useEffect, useState } from 'react';
import { listGames, listPuzzles, onDbChange, type Puzzle } from '../lib/storage/db';
import { useSync, windowGames } from './sync';

export function usePracticePuzzles(): Puzzle[] | null {
  const keep = useSync((s) => s.keep);
  const type = useSync((s) => s.gameType);
  const [puzzles, setPuzzles] = useState<Puzzle[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      void Promise.all([listPuzzles(), listGames()]).then(([ps, games]) => {
        const ids = new Set(windowGames(games, keep, type).map((g) => g.id));
        if (alive) setPuzzles(ps.filter((p) => ids.has(p.gameId)));
      });
    load();
    const off = onDbChange(load);
    return () => {
      alive = false;
      off();
    };
  }, [keep, type]);
  return puzzles;
}

/** How many of those are due now. */
export function usePracticeDue() {
  const puzzles = usePracticePuzzles();
  return puzzles?.filter((p) => p.due <= Date.now()).length ?? 0;
}

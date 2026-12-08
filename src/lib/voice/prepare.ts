// When the reviews are done and the voice is on, the coach prepares what he'll
// say about your newest games you haven't gone over yet, so the walkthrough
// talks straight away.
import { buildScript, scriptLines } from '../coach/walkthrough';
import { getReview, listGames } from '../storage/db';
import { useSync } from '../../state/sync';
import { prepareLines, voiceReady } from './coachVoice';

let running = false;

/** Whether you've turned on reading the notes aloud (the speaker on a game's notes). */
function readingAloud(): boolean {
  try {
    return localStorage.getItem('ninjacoach.readAloud') === '1';
  } catch {
    return false;
  }
}

export async function prepareRecentWalkthroughs(n = 3) {
  if (running || !voiceReady() || !readingAloud()) return;
  running = true;
  try {
    const seen = useSync.getState().debriefed;
    const games = (await listGames())
      .filter((g) => g.userColor && g.reviewedAt && g.source !== 'bot' && !seen[g.id])
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, n);
    for (const g of games) {
      const r = await getReview(g.id);
      if (r) await prepareLines(scriptLines(buildScript(g, r, g.userColor!)));
    }
  } finally {
    running = false;
  }
}

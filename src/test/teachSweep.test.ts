// Runs the step-by-step lesson over every mistake in a set of reviewed games and
// prints them, to read through for wording that's wrong or unclear.
// Run with TEACH=1 BENCH_DIR=<folder with games.json and deep.json from reviewSpeed>.
import { it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildReview } from '../lib/review/review';
import type { PositionEval } from '../lib/review/types';
import { START_FEN } from '../lib/chess/utils';
import { quizAccepts, teachMoment } from '../lib/coach/teach';

it.skipIf(!process.env.TEACH)('lessons for every mistake', () => {
  const dir = process.env.BENCH_DIR!;
  const games: string[][] = JSON.parse(readFileSync(`${dir}/games.json`, 'utf8'));
  const deep: PositionEval[][] = JSON.parse(readFileSync(`${dir}/deep.json`, 'utf8'));
  let n = 0;
  const kinds: Record<string, number> = {};
  for (let g = 0; g < games.length; g++) {
    const review = buildReview({ startFen: START_FEN, moves: games[g] }, deep[g], { depth: 20 });
    for (const m of review.moves) {
      if (!(process.env.KINDS ?? 'mistake,blunder,miss').split(',').includes(m.classification)) continue;
      const before = deep[g][m.ply];
      const afterPos = deep[g][m.ply + 1];
      if (!before?.lines[0] || before.lines[0].pv[0] === m.uci) continue;
      const lesson = teachMoment({
        fen: m.fenBefore,
        you: m.color,
        played: m.uci,
        best: { pv: before.lines[0].pv, score: before.lines[0].score },
        reply: afterPos?.lines[0] ? { pv: afterPos.lines[0].pv, score: afterPos.lines[0].score } : undefined,
      });
      if (!lesson) throw new Error(`no lesson at game ${g} ply ${m.ply}`);
      for (const t of lesson.tags) kinds[t] = (kinds[t] ?? 0) + 1;
      const quiz = lesson.steps.find((s) => s.quiz);
      if (quiz && !quizAccepts(quiz.from, quiz.quiz!, quiz.quiz!.answer)) throw new Error('quiz rejects its own answer');
      n++;
      if (process.env.TEACH === 'all' || n <= +(process.env.SHOW ?? 12)) {
        console.log(`\n=== game ${g} ply ${m.ply} ${m.classification} ${m.san} (best ${m.bestSan}) ${m.fenBefore}`);
        for (const s of lesson.steps)
          console.log(
            `  [${s.title}] ${s.text}${s.moves.length > 1 ? `\n     ${s.moves.map((x) => `${x.san}: ${x.caption}`).join(' | ')}` : ''}${s.quiz ? `\n     answer ${s.quiz.answerSan}; hint: ${s.quiz.hint}; done: ${s.quiz.done}` : ''}`,
          );
      }
    }
  }
  console.log(`\n${n} lessons`, JSON.stringify(kinds));
});

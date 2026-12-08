import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { quizAccepts, teachMoment } from './teach';
import { playUci } from '../chess/utils';

const uci = (fen: string, sans: string[]) => {
  const c = new Chess(fen);
  return sans.map((s) => {
    const m = c.move(s);
    return m.from + m.to + (m.promotion ?? '');
  });
};

describe('teachMoment', () => {
  // From a real game: Black played Ne3 (the bishop on c1 just takes it); Bg7 gangs up on d4.
  const FEN = 'r2qkb1r/p4p1p/4p1pn/1N1p1bN1/3P1P1Q/1B6/PPn3PP/1RB2RK1 b kq - 0 17';
  const best = uci(FEN, ['Bg7', 'Bd2', 'a6', 'Nc3', 'Nxd4', 'Ba4+', 'Nb5', 'Rbd1', 'O-O', 'Be3', 'Qa5', 'Bxb5']);
  const afterNe3 = new Chess(FEN);
  afterNe3.move('Ne3');
  const reply = uci(afterNe3.fen(), ['Bxe3', 'Bg7', 'Rbc1', 'O-O', 'Nc3', 'Kh8']);
  const lesson = teachMoment({
    fen: FEN,
    you: 'b',
    played: 'c2e3',
    best: { pv: best, score: { type: 'cp', value: -195 } },
    reply: { pv: reply, score: { type: 'cp', value: 367 } },
  })!;

  it('says why the move was bad and what the piece was doing', () => {
    const s = lesson.steps[0];
    expect(s.kind).toBe('mistake');
    // Worded one of several ways; the facts are the same.
    expect(s.text).toMatch(/knight on e3/);
    expect(s.text).toMatch(/their bishop on c1 can (simply )?take it|can be taken by their bishop on c1/);
    expect(s.text).toMatch(/[Nn]othing (of yours )?guards|is loose/);
    expect(s.text).toContain('On c2 it was safe (your bishop on f5 guarded it), and it was hitting the pawn on d4.');
    expect(s.arrows).toContainEqual({ from: 'c1', to: 'e3', tone: 'bad' });
  });

  it('counts attackers and defenders for the better move', () => {
    const s = lesson.steps[1];
    expect(s.title).toBe('Why Bg7 is better');
    expect(s.text).toMatch(
      /the pawn on d4 is attacked twice \(your knight on c2 and bishop on g7\) and guarded only once \(their knight on b5\)|two attackers on the pawn on d4 \(your knight on c2 and bishop on g7\) against one guard \(their knight on b5\)/,
    );
    expect(s.text).toMatch(/threatening to win it|falls unless|set to win it/);
    expect(s.text).toContain('(Nxd4, and if their knight takes back, Bxd4+ wins it with check.)');
    // Nothing about losing material: the line wins the pawn.
    expect(s.text).not.toMatch(/drop|lose|down/);
    expect(s.text).toContain('clears the way for you to castle');
    expect(s.arrows).toContainEqual({ from: 'b5', to: 'd4', tone: 'bad' });
    expect(s.arrows).toContainEqual({ from: 'g7', to: 'd4', tone: 'good' });
  });

  it('plays the line up to your turn, then has you find the win', () => {
    const line = lesson.steps[2];
    expect(line.kind).toBe('line');
    expect(line.moves.map((m) => m.san)).toEqual(['Bd2', 'a6', 'Nc3']);
    const quiz = lesson.steps[3];
    expect(quiz.kind).toBe('quiz');
    expect(quiz.quiz!.answerSan).toBe('Nxd4');
    // Taking it with the bishop wins the same pawn, so that counts too; a random move doesn't.
    expect(quizAccepts(quiz.from, quiz.quiz!, uci(quiz.from, ['Bxd4'])[0])).toBe(true);
    expect(quizAccepts(quiz.from, quiz.quiz!, uci(quiz.from, ['O-O'])[0])).toBe(false);
  });

  it('ends with the rules for the mistake and the idea', () => {
    const rule = lesson.steps.at(-1)!;
    expect(rule.kind).toBe('rule');
    expect(rule.text).toContain('check what of theirs can take it on its new square');
    expect(rule.text).toContain('Count attackers and defenders');
  });

  it('every step starts from a legal position and its moves play', () => {
    for (const s of lesson.steps) {
      const c = new Chess(s.from);
      for (const m of s.moves) expect(playUci(c, m.uci)).toBeTruthy();
    }
  });
});

describe('teachMoment: a piece left under attack', () => {
  it('says the piece was already attacked and the move did nothing about it', () => {
    const fen = 'rnbqkbnr/pp1p2pp/5p2/2p1p3/2PP3P/8/PP2PPP1/RNBQKBNR w KQkq - 0 4';
    const c = new Chess(fen);
    c.move('Qd2');
    const lesson = teachMoment({
      fen,
      you: 'w',
      played: 'd1d2',
      best: { pv: uci(fen, ['d5', 'd6', 'Nc3']), score: { type: 'cp', value: 60 } },
      reply: { pv: uci(c.fen(), ['cxd4']), score: { type: 'cp', value: -60 } },
    })!;
    expect(lesson.steps[0].text).toMatch(/pawn on d4/);
    expect(lesson.steps[0].text).toMatch(/their pawn on c5/);
    expect(lesson.steps[0].text).toMatch(/does nothing about it|ignores the attack/);
    expect(lesson.steps[0].text).toMatch(/cxd4 takes it\./);
    // The pawn it loses is said plainly; no filler about the evaluation after it.
    expect(lesson.steps[0].text).not.toMatch(/costs you a little/);
    expect(lesson.steps[1].text).toContain('gets your pawn out of danger');
    expect(lesson.steps.at(-1)!.text).toContain('deal with it first');
  });
});

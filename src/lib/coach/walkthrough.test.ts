import { describe, expect, it } from 'vitest';
import { sayable, spokenSan } from './walkthrough';

describe('the coach says moves in words', () => {
  it('reads SAN', () => {
    expect(spokenSan('Bxf7+')).toBe('bishop takes f7, check');
    expect(spokenSan('Nf3')).toBe('knight f3');
    expect(spokenSan('exd5')).toBe('e takes d5');
    expect(spokenSan('e4')).toBe('e4');
    expect(spokenSan('O-O')).toBe('castles');
    expect(spokenSan('O-O-O+')).toBe('castles queenside, check');
    expect(spokenSan('e8=Q#')).toBe('e8, promoting to a queen, checkmate');
    expect(spokenSan('Nbd7')).toBe('knight b d7');
    expect(spokenSan('Qxh7#')).toBe('queen takes h7, checkmate');
  });
  it('makes review sentences sayable', () => {
    expect(sayable('This allows Qh5, which forks the king. After 3... Kxf7 4. d4 you lose 55% of your chances.')).toBe(
      'This allows queen h5, which forks the king. After king takes f7 d4 you lose 55 percent of your chances.',
    );
  });
});

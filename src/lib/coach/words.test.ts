import { describe, expect, it } from 'vitest';
import { Phrases, materialOf, pickerFor, swing, whereYouStand } from './words';

describe("the coach's words", () => {
  it('hands out every wording once before repeating any', () => {
    const p = new Phrases('game-1');
    const opts = ['a', 'b', 'c', 'd'];
    const first = Array.from({ length: 4 }, () => p.pick('k', opts));
    expect(new Set(first).size).toBe(4);
    // Another book with the same seed says the same things (stable from one render to the next).
    const q = new Phrases('game-1');
    expect(Array.from({ length: 4 }, () => q.pick('k', opts))).toEqual(first);
  });

  it('counts material in plain words', () => {
    expect(materialOf('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', 'w')).toEqual({ delta: 5, what: 'a rook' });
    expect(materialOf('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', 'b').delta).toBe(-5);
    expect(materialOf('4k3/8/8/3n4/8/8/8/R3K3 w - - 0 1', 'w').what).toBe('the exchange');
    expect(materialOf('4k3/8/8/8/8/8/PP6/4K3 w - - 0 1', 'w').what).toBe('two pawns');
    expect(materialOf('4k3/pp6/8/8/8/8/PP6/4K3 w - - 0 1', 'w')).toEqual({ delta: 0, what: '' });
  });

  it('says the material first, and the engine only when it adds something', () => {
    const pick = pickerFor(undefined, 'x');
    // A rook up and winning: the count says it all.
    expect(whereYouStand('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', 'w', { type: 'cp', value: 600 }, pick)).toBe("You're a rook up.");
    // Level material but much better: say both.
    expect(whereYouStand('4k3/pp6/8/8/8/8/PP6/4K3 w - - 0 1', 'w', { type: 'cp', value: 250 }, pick)).toMatch(
      /^(Material is level|Material is even|No one is ahead on material), but /,
    );
    expect(whereYouStand('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', 'w', { type: 'mate', value: 3 }, pick)).toMatch(/mate in 3/);
  });

  it('says what a move changed, and nothing when nothing did', () => {
    const pick = pickerFor(undefined, 'y');
    expect(swing(0.6, 0.58, pick)).toBe('');
    expect(swing(0.5, 0.2, pick)).not.toBe('');
    expect(swing(0.95, 0.1, pick)).toMatch(/win|lost|losing/i);
    for (let i = 0; i < 20; i++) expect(swing(0.99, 0.5 - i / 50, pickerFor(undefined, `s${i}`))).not.toMatch(/completely/);
  });
});

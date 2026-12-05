// Small text helpers for the voice, kept apart from the engine so the app
// doesn't load the (big) speech-sounds library until the voice is used.
export const SAMPLE_RATE = 24000;

/** Splits a coach line into sentences, so the first can play while the next is made. */
export function sentences(text: string): string[] {
  return (text.match(/[^.!?…]+[.!?…]+["')\]]*|[^.!?…]+$/g) ?? [text]).map((s) => s.trim()).filter(Boolean);
}

/**
 * Language — native-tongue emergence, grown from prelinguistic
 * phoneme construction rules rather than Earth-language templates,
 * starting from pointing/showing gestures and standardizing into a
 * full lexicon and grammar over simulated generations.
 *
 * NPCs are fluent in both their native tongue and English; this module
 * only models the native side. English narration/translation is a
 * separate concern (see npc/ once testimony is designed).
 *
 * Not implemented yet — stub only.
 */

import type { RngStream } from "@core/rng";

export interface Phoneme {
  readonly symbol: string;
  readonly generation: number;
}

export interface LexiconEntry {
  readonly word: string;
  readonly meaning: string;
  readonly coinedAt: number; // in-world tick
}

export interface LanguageState {
  readonly phonemes: readonly Phoneme[];
  readonly lexicon: readonly LexiconEntry[];
}

export function createEmptyLanguage(): LanguageState {
  return { phonemes: [], lexicon: [] };
}

export interface EvolveLanguageOptions {
  readonly rng: RngStream;
}

/** Placeholder — will evolve phonemes/lexicon forward one step. */
export function evolveLanguage(
  current: LanguageState,
  _options: EvolveLanguageOptions,
): LanguageState {
  return current;
}

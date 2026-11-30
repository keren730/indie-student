// A seeded random number generator. The same seed always produces the same sequence,
// so a question set can be re-created later (to check answers) and tests can be exact.
// Math.random() cannot do that.

export interface Rng {
  /** A whole number from min to max, both included. */
  int(min: number, max: number): number;
}

// Turns any text seed into a 32-bit number (FNV-1a hash).
function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// mulberry32: a tiny, fast generator that is good enough for exercises (not for security).
export function createRng(seed: string): Rng {
  let state = hashSeed(seed);
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
  };
}

// A small seeded PRNG that is easy to reproduce exactly in other languages (e.g. GDScript).
//
// State: one unsigned 32-bit integer. Each step:
//   state = (state + 0x9E3779B9) mod 2^32
//   z = state
//   z = z XOR (z >> 16);  z = (z * 0x045D9F3B) mod 2^32
//   z = z XOR (z >> 16);  z = (z * 0x045D9F3B) mod 2^32
//   z = z XOR (z >> 16)
//   output z
// The multiplier is below 2^31, so a 64-bit integer language can compute (z * M) & 0xFFFFFFFF
// without overflow. In JS, Math.imul gives the same low 32 bits.

export interface Rng {
  /** Unsigned 32-bit state. Plain data: copy it to save or restore a generator. */
  state: number;
}

const GOLDEN = 0x9e3779b9;
const MIX = 0x045d9f3b;

function mix(x: number): number {
  let z = x >>> 0;
  z = Math.imul(z ^ (z >>> 16), MIX) >>> 0;
  z = Math.imul(z ^ (z >>> 16), MIX) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

/**
 * Create a generator from a seed (any integer; taken mod 2^32) and an optional stream number,
 * so independent uses of one seed (draft, enemy choice, …) do not share numbers.
 */
export function createRng(seed: number, stream = 0): Rng {
  return { state: mix(((seed >>> 0) ^ mix(stream >>> 0)) >>> 0) };
}

/** Next unsigned 32-bit integer. */
export function nextU32(rng: Rng): number {
  rng.state = (rng.state + GOLDEN) >>> 0;
  return mix(rng.state);
}

/** Integer in [0, n). n must be a positive integer. (Modulo; the bias is negligible for small n.) */
export function nextInt(rng: Rng, n: number): number {
  if (!Number.isInteger(n) || n <= 0) throw new Error('nextInt: n must be a positive integer');
  return nextU32(rng) % n;
}

/** Pick an index by integer weights (at least one positive). */
export function pickWeighted(rng: Rng, weights: readonly number[]): number {
  const total = weights.reduce((s, w) => s + w, 0);
  let roll = nextInt(rng, total);
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i]!;
    if (roll < 0) return i;
  }
  return weights.length - 1;
}

/** A shuffled copy (Fisher–Yates, from the end). */
export function shuffled<T>(rng: Rng, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = nextInt(rng, i + 1);
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

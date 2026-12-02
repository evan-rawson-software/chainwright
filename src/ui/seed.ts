// Run seeds. The UI layer is the one place allowed to use real randomness: the seed it picks is
// then the only source of chance in a run (draft offers, enemy choice, battle).

const MAX_SEED = 0xffffffff;

/** The `seed` query parameter as an unsigned 32-bit integer, or null if absent or invalid. */
export function parseSeedParam(search: string): number | null {
  const raw = new URLSearchParams(search).get('seed');
  if (raw === null || !/^\d{1,10}$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return Number.isInteger(n) && n >= 0 && n <= MAX_SEED ? n : null;
}

/** A fresh random seed. */
export function randomSeed(): number {
  const c = globalThis.crypto;
  if (c?.getRandomValues) return c.getRandomValues(new Uint32Array(1))[0]!;
  return Math.floor(Math.random() * (MAX_SEED + 1));
}

/** A link (query string) that reproduces a run with this seed. */
export function seedHref(seed: number): string {
  return `?seed=${seed}`;
}

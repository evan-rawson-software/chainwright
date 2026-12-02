// npm run balance — draft many seeded 6-card decks per character, fight every scripted enemy of
// floor 1 (an opening deck is a floor-1 deck; FLOOR=2, FLOOR=3 or FLOOR=all for the others), and
// print win rates and average fight length. Used to tune enemy health and enemy decks only; the
// whole three-floor run is measured by npm run balance:run.
//
// Pickers: "first" takes the first offered card; "greedy" takes the rarest card offered (ties: first).
// Orders: "random" is a seeded shuffle; "sensible" is the best of 40 seeded shuffles by forecastPass
// (fewest fizzles, most conditional lines met).

import {
  createRng,
  defaultContent,
  draftOffers,
  enemyCombatant,
  getCard,
  shuffled,
  simulateBattle,
  type EnemyDef,
} from '../src/sim';
import { CHARACTERS, forecastOrder } from './lib/bots';

const DECKS_PER_CHARACTER = Number(process.env.DECKS ?? 300);
const RARITY_SCORE = { common: 1, uncommon: 2, rare: 3 } as const;

type Picker = 'first' | 'greedy';
type Order = 'random' | 'sensible';

function draftDeck(seed: number, character: (typeof CHARACTERS)[number], picker: Picker): string[] {
  return draftOffers(seed, character).map((offer) => {
    if (picker === 'first') return offer[0]!;
    let best = offer[0]!;
    for (const id of offer) if (RARITY_SCORE[getCard(id).rarity] > RARITY_SCORE[getCard(best).rarity]) best = id;
    return best;
  });
}

function orderDeck(deck: string[], seed: number, order: Order): string[] {
  const rng = createRng(seed, 100);
  if (order === 'random') return shuffled(rng, deck);
  return forecastOrder(deck, rng, 40);
}

interface Tally {
  wins: number;
  fights: number;
  totalMs: number;
  safety: number;
}
const newTally = (): Tally => ({ wins: 0, fights: 0, totalMs: 0, safety: 0 });

const combos: [Picker, Order][] = [
  ['first', 'random'],
  ['first', 'sensible'],
  ['greedy', 'random'],
  ['greedy', 'sensible'],
];
const key = (p: Picker, o: Order): string => `${p}/${o}`;

// tallies[combo][enemyId] and byChar[combo][character]
const tallies = new Map<string, Map<string, Tally>>();
const byChar = new Map<string, Map<string, Tally>>();
const byCard = new Map<string, Map<string, Tally>>();
const bump = (m: Map<string, Map<string, Tally>>, k1: string, k2: string, won: boolean, ms: number, safe: boolean): void => {
  if (!m.has(k1)) m.set(k1, new Map());
  const inner = m.get(k1)!;
  if (!inner.has(k2)) inner.set(k2, newTally());
  const t = inner.get(k2)!;
  t.fights++;
  t.totalMs += ms;
  if (won) t.wins++;
  if (safe) t.safety++;
};

const FLOOR = process.env.FLOOR ?? '1';
const enemies: EnemyDef[] = defaultContent.enemies.filter((e) => FLOOR === 'all' || String(e.floor ?? 1) === FLOOR);
if (enemies.length === 0) throw new Error(`no enemies on floor ${FLOOR}`);
for (const character of CHARACTERS) {
  const health = defaultContent.characterById.get(character)!.startingHealth;
  for (let i = 0; i < DECKS_PER_CHARACTER; i++) {
    const seed = (i * 7919 + character.length * 104729) >>> 0;
    for (const [picker, order] of combos) {
      const deck = orderDeck(draftDeck(seed, character, picker), seed, order);
      for (const enemy of enemies) {
        const r = simulateBattle({
          seed,
          a: { deck, health, maxHealth: health },
          b: enemyCombatant(enemy), // includes an elite's or boss's starting bonus
        });
        const won = r.winner === 'a';
        const safe = r.endReason === 'safetyStop';
        bump(tallies, key(picker, order), enemy.id, won, r.endMs, safe);
        bump(tallies, key(picker, order), '*', won, r.endMs, safe);
        bump(byChar, key(picker, order), character, won, r.endMs, safe);
        if (order === 'random') for (const id of new Set(deck)) bump(byCard, 'card', id, won, r.endMs, safe);
      }
    }
  }
}

const pct = (t: Tally | undefined): string => (t ? `${((100 * t.wins) / t.fights).toFixed(1)}%` : '-');
const secs = (t: Tally | undefined): string => (t ? `${(t.totalMs / t.fights / 1000).toFixed(1)}s` : '-');
const pad = (s: string, n: number): string => s.padEnd(n);
const LABEL = 30;
const padL = (s: string, n: number): string => s.padStart(n);

console.log(
  `Chainwright balance: ${DECKS_PER_CHARACTER} seeded drafts x ${CHARACTERS.length} characters x ${enemies.length} enemies per column (floor ${FLOOR})`,
);
console.log('Win rate of the player (draws count as losses); avg = average fight length.\n');
const header =
  pad('enemy', LABEL) +
  padL('hp', 4) +
  combos.map(([p, o]) => padL(key(p, o), 17)).join('') +
  padL('avg (first/rnd)', 17) +
  padL('avg (all)', 11);
console.log(header);
console.log('-'.repeat(header.length));
const rowFor = (label: string, hp: string, id: string): string => {
  const all = combos.map(([p, o]) => tallies.get(key(p, o))!.get(id)!);
  const sumMs = all.reduce((s, t) => s + t.totalMs, 0);
  const sumN = all.reduce((s, t) => s + t.fights, 0);
  return (
    pad(label, LABEL) +
    padL(hp, 4) +
    all.map((t) => padL(pct(t), 17)).join('') +
    padL(secs(all[0]), 17) +
    padL(`${(sumMs / sumN / 1000).toFixed(1)}s`, 11)
  );
};
for (const e of enemies) console.log(rowFor(`${e.name} (${e.tier ?? e.kind})`, String(e.health), e.id));
console.log('-'.repeat(header.length));
console.log(rowFor('OVERALL', '', '*'));
console.log('');
console.log(pad('character', 20) + combos.map(([p, o]) => padL(key(p, o), 17)).join(''));
for (const c of CHARACTERS) {
  console.log(pad(c, 20) + combos.map(([p, o]) => padL(pct(byChar.get(key(p, o))!.get(c)), 17)).join(''));
}
const safetyTotal = [...tallies.values()].reduce((s, m) => s + m.get('*')!.safety, 0);
const fightsTotal = [...tallies.values()].reduce((s, m) => s + m.get('*')!.fights, 0);
console.log(`\nFights reaching the 120s safety stop: ${safetyTotal} of ${fightsTotal}`);

// Win rate of random-order decks containing each card (both pickers): a rough strength signal.
const cardRows = [...byCard.get('card')!.entries()]
  .filter(([, t]) => t.fights >= 200)
  .map(([id, t]) => ({ id, rate: t.wins / t.fights, n: t.fights }))
  .sort((x, y) => y.rate - x.rate);
const fmtCard = (r: { id: string; rate: number; n: number }): string =>
  `  ${pad(r.id, 16)} ${padL((100 * r.rate).toFixed(1) + '%', 6)}  (${r.n} fights)`;
console.log('\nStrongest cards (win rate of random-order decks containing the card):');
cardRows.slice(0, 6).forEach((r) => console.log(fmtCard(r)));
console.log('Weakest cards:');
cardRows.slice(-6).forEach((r) => console.log(fmtCard(r)));

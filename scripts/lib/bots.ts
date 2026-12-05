// Bot players for the balance scripts. Pure and deterministic: every choice comes from the run's
// state and a generator seeded from the run's seed, never from Math.random or the clock.
//
// Ordering helpers (orderScore, forecastOrder) are shared with scripts/balance.ts (single fights);
// the bots below play whole runs through the real run module (src/run) for scripts/balance-run.ts.
//
// Bot policies (BotName):
//
// - "sensible": a player who knows the game's rules and the enemy pools but not which enemy a node
//   holds.
//   * Practice fights: a deck order is judged by simulated fights at full health, with the player's
//     real starting bonus and reload, against a panel of opponents: the floor's three normal
//     enemies of the tier ahead plus the floor's boss, counted twice (the map shows the boss's name;
//     which enemy a node holds is never used); at the last row, the boss alone. A practice fight
//     scores health kept, the opponent's health removed, and winning.
//   * Picks (opening draft, rewards, event card offers): tries each offered card in several
//     positions of the current order (all of them for short decks), skipping positions that
//     forecastPass says add a fizzle, and, after a fight, also skipping the card; takes whatever
//     scores best.
//   * Card order: after each pick, improves the order by trying moves (take one card, put it
//     elsewhere) and keeping a move when the practice score goes up.
//   * Valuation (shops, rest sites, events) in one currency, "health now" (see the Valuation
//     section): health 1 per point (more when low); a deck change or permanent bonus is its
//     practice-score gain times the fights it will still help in; gold 0.08 per gold while a shop
//     is still reachable, else nothing; a fight is simulated against the tier's enemies at the
//     current health, and each loss in it costs 120.
//   * Rest sites: heals or upgrades the best card, whichever is worth more.
//   * Shops: repeatedly buys the card (at its best position), the removal or the card upgrade
//     (Part B) that is worth most net of the gold's value, while one gains practice score by a
//     margin; then leaves.
//   * Events: values each available choice's effects (gold, health, maximum health, cards,
//     upgrades, removals, duplicates, transforms, duration changes, permanent bonuses and reload by
//     practice fights, odds-weighted gambles, simulated event fights) and takes the best; on a tie,
//     the choice that does nothing. Card choices inside an event are judged by practice fights.
//   * Path: looks ahead over every route to the boss with rough health estimates (combat -10,
//     elite -18, rest +18, event -3) and projected gold (about 20 a fight, 40 an elite), and picks
//     the route with the most card rewards, upgrades, events and shops it can buy in while
//     arriving at the boss healthy. It only enters an elite at 70% health or more. A Rival node
//     (DESIGN.md 6.1) is treated exactly like an elite (same estimate, gain and health threshold).
//
// Runs are given the bundled rival pool (defaultRivals) as their rivals unless told otherwise.
// - "naive": takes the first offered card every time (and every reward), keeps the deck in pick
//   order, chooses a random reachable node, always heals at rest sites, never buys anything in a
//   shop, takes the first available event choice and the first eligible card of every event step.
// - "ordered" (diagnostic, not run by default): the naive bot, except that after every pick it
//   reorders the deck by forecastPass alone (forecastOrder). The gap between it and the naive bot
//   is what card order is worth; the gap to the sensible bot is picks, path, rests, shops and events.

import {
  applyAction,
  bossOf,
  currentEvent,
  enemiesOnFloor,
  getNode,
  pendingCardChoice,
  pendingCardOffer,
  playerExtras,
  restHealAmount,
  selectableNodes,
  shopView,
  tierForRow,
  upgradeableSlots,
  createRun,
  addBonus,
  defaultRivals,
  shareableSnapshots,
  battleOf,
  type FightNodeType,
  type NodeType,
  type RivalPools,
  type RivalSnapshot,
  drawCard,
  eligibleSlots,
  type CardOp,
  type EventEffect,
  type MapNode,
  type RunAction,
  type RunState,
} from '../../src/run';
import {
  changeInstanceDuration,
  createRng,
  defaultContent,
  enemyCombatant,
  forecastPass,
  getCard,
  instanceCardId,
  instanceKey,
  isUpgraded,
  nextInt,
  shuffled,
  simulateBattle,
  upgradeInstance,
  type BattleResult,
  type CharacterId,
  type CombatantExtras,
  type Content,
  type DeckEntry,
  type EnemyDef,
  type Rng,
  type StartingBonus,
} from '../../src/sim';

export type BotName = 'sensible' | 'naive' | 'ordered';
/** The bots balance:run plays by default ("ordered" is a diagnostic: BOTS=sensible,naive,ordered). */
export const BOTS: BotName[] = ['sensible', 'naive'];
export const ALL_BOTS: BotName[] = ['sensible', 'naive', 'ordered'];
export const CHARACTERS: CharacterId[] = ['kessa', 'orrin', 'nettle', 'vex', 'brakka', 'odalys'];

// ---------------------------------------------------------------------------
// Ordering by forecast (shared with scripts/balance.ts)
// ---------------------------------------------------------------------------

/** A first-pass quality score from forecastPass: fizzles are bad, met conditions are good. */
export function orderScore(deck: readonly DeckEntry[], content: Content = defaultContent, extras: CombatantExtras = {}): number {
  const f = forecastPass(deck, extras, content);
  let s = 0;
  for (const c of f.cards) {
    if (c.fizzles) s -= 10;
    else if (c.conditionMet === true) s += 3;
    else if (c.conditionMet === false) s -= 1;
  }
  return s;
}

/** The best of `tries` seeded shuffles (and the given order) by orderScore. */
export function forecastOrder<T extends DeckEntry>(deck: readonly T[], rng: Rng, tries = 40, content: Content = defaultContent): T[] {
  let best = [...deck];
  let bestScore = orderScore(deck, content);
  for (let i = 0; i < tries; i++) {
    const cand = shuffled(rng, deck);
    const s = orderScore(cand, content);
    if (s > bestScore) {
      best = cand;
      bestScore = s;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Practice fights
// ---------------------------------------------------------------------------

/** Final health of both sides of a battle. */
export function finalHealth(r: BattleResult): { a: number; b: number } {
  let a: number | null = null;
  let b: number | null = null;
  for (let i = r.events.length - 1; i >= 0 && (a === null || b === null); i--) {
    const e = r.events[i]!;
    if (e.side === 'a' && a === null) a = e.after.health;
    if (e.side === 'b' && b === null) b = e.after.health;
  }
  return { a: a ?? r.initial.a.health, b: b ?? r.initial.b.health };
}

const PRACTICE_SEED = 7;
const PRACTICE_HEALTH = 60;
/**
 * Which automated player plays (DESIGN.md 4.10, "How the new characters are measured"). The
 * sensible bot judges deck orders, picks, upgrades and removals by practice fights; the two players
 * differ only in the health they practise at, and neither knows which character it plays:
 *
 * - `plain` (HURT_PRACTICE=0): every deck is practised at full health only.
 * - `careful` (HURT_PRACTICE=all): every deck is also practised at half health, and scores the
 *   average of the two.
 *
 * With no HURT_PRACTICE the mode is `frozen`, which is NOT a third yardstick: it exists only so that
 * what is already frozen stays exactly as it was. Kessa, Orrin and Nettle (whose runs must replay
 * byte for byte), Vex and Odalys are played plain; a character whose own cards can read health
 * (Brakka) is played careful. That is how the bundled rival decks are generated (4.10) and what the
 * pinned balance tests run. Balance targets are measured with `plain` and `careful` explicitly.
 */
export type PracticeMode = 'plain' | 'careful' | 'frozen';
export const PRACTICE_MODE: PracticeMode = (() => {
  const v = typeof process === 'undefined' ? undefined : process.env.HURT_PRACTICE;
  if (v === undefined || v === '') return 'frozen';
  if (v === '0') return 'plain';
  if (v === 'all') return 'careful';
  throw new Error(`HURT_PRACTICE must be unset, "0" (plain player) or "all" (careful player); got "${v}"`);
})();

/**
 * The cards that read the player's health (Bloodied, or health you are missing: DESIGN.md 3.3, 3.4).
 * Only Brakka's cards do.
 */
const healthReaders = new WeakMap<Content, Set<string>>();
function healthReaderIds(content: Content): Set<string> {
  let ids = healthReaders.get(content);
  if (!ids) {
    ids = new Set(
      content.cards
        .filter((c) => {
          const all = [c, ...(c.upgrade ? [{ ...c, ...c.upgrade }] : [])];
          return all.some((x) => x.conditional?.condition.kind === 'bloodied' || JSON.stringify([x.effect, x.conditional ?? null]).includes('"missingHealth"'));
        })
        .map((c) => c.id),
    );
    healthReaders.set(content, ids);
  }
  return ids;
}

/**
 * Whether this run's player also practises at half health (PRACTICE_MODE). Decided once per run, never
 * per deck, so every deck the player compares is scored the same way. In the frozen mode it is true
 * for a character whose own pool (its cards and the neutral ones) holds a card that reads health.
 */
function practisesHurt(character: CharacterId, content: Content): boolean {
  if (PRACTICE_MODE === 'plain') return false;
  if (PRACTICE_MODE === 'careful') return true;
  const ids = healthReaderIds(content);
  return content.cards.some((c) => (c.owner === character || c.owner === 'neutral') && ids.has(c.id));
}

/** One practice fight's score at a given health. */
function practiceFight(deck: readonly DeckEntry[], enemy: EnemyDef, content: Content, extras: CombatantExtras, health: number): number {
  const r = simulateBattle(
    { seed: PRACTICE_SEED, a: { deck: [...deck], health, maxHealth: PRACTICE_HEALTH, ...extras }, b: enemyCombatant(enemy) },
    content,
  );
  const h = finalHealth(r);
  const enemyLeft = Math.max(0, h.b) / enemy.health;
  return r.winner === 'a' ? 40 + Math.max(0, h.a) : -60 * enemyLeft + Math.max(0, h.a) * 0.25;
}

/**
 * How well a deck order does against a panel of opponents at full health (higher is better). With
 * `hurt` (the careful player: practisesHurt) every deck is also
 * practised at half health and scores the average: a run spends much of its time hurt, which is when
 * those cards are strong, and a full-health practice alone would never see Bloodied trigger early in
 * a fight.
 */
function practiceScore(deck: readonly DeckEntry[], panel: readonly EnemyDef[], content: Content, extras: CombatantExtras, hurt: boolean): number {
  let s = 0;
  for (const enemy of panel) {
    s += practiceFight(deck, enemy, content, extras, PRACTICE_HEALTH);
    if (hurt) s = s - practiceFight(deck, enemy, content, extras, PRACTICE_HEALTH) / 2 + practiceFight(deck, enemy, content, extras, PRACTICE_HEALTH / 2) / 2;
  }
  return s / panel.length;
}

/** The practice panel for the next fights: the floor's tier-ahead normal enemies plus its boss. */
function panelFor(state: RunState, content: Content): EnemyDef[] {
  // At the last row only the boss is left to fight.
  if ((lastRow(state) ?? 0) >= content.rules.run.rows) return [bossOf(state, content)];
  const row = Math.min(Math.max(1, (lastRow(state) ?? 0) + 1), content.rules.run.rows);
  const nextRow = Math.min(row, content.rules.run.tierRows.late.to);
  const tier = tierForRow(nextRow, content);
  const normals = enemiesOnFloor(state.floor, content).filter((e) => e.kind === 'normal' && e.tier === tier);
  // The boss is the run's biggest test, so it counts twice.
  const boss = bossOf(state, content);
  return [...normals, boss, boss];
}

function lastRow(state: RunState): number | null {
  const id = state.path[state.path.length - 1];
  return id === undefined ? null : getNode(state, id).row;
}

const keyOf = (deck: readonly DeckEntry[]): string => deck.map(instanceKey).join(',');

/** Hill-climb a deck order by moving single cards, scored by practice fights. */
function improveOrder(
  ctx: Ctx,
  deck: readonly DeckEntry[],
  panel: readonly EnemyDef[],
  moves: number,
  startScore?: number,
): { deck: DeckEntry[]; score: number } {
  let best = [...deck];
  let bestScore = startScore ?? practiceScore(best, panel, ctx.content, ctx.extras, ctx.hurt);
  if (best.length < 2) return { deck: best, score: bestScore };
  for (let i = 0; i < moves; i++) {
    const from = nextInt(ctx.rng, best.length);
    let to = nextInt(ctx.rng, best.length - 1);
    if (to >= from) to++;
    const cand = [...best];
    const [card] = cand.splice(from, 1);
    cand.splice(to, 0, card!);
    const s = practiceScore(cand, panel, ctx.content, ctx.extras, ctx.hurt);
    if (s > bestScore) {
      best = cand;
      bestScore = s;
    }
  }
  return { deck: best, score: bestScore };
}

/** The best deck with `card` inserted somewhere in `deck` (all positions, or a sample of them). */
function bestInsertion(ctx: Ctx, deck: readonly DeckEntry[], card: DeckEntry, panel: readonly EnemyDef[]): { deck: DeckEntry[]; score: number } {
  const { content, extras } = ctx;
  let positions = Array.from({ length: deck.length + 1 }, (_, i) => i);
  if (positions.length > 6) positions = [0, deck.length, ...shuffled(ctx.rng, positions.slice(1, -1)).slice(0, 4)];
  let best: DeckEntry[] = [];
  let bestScore = -Infinity;
  const endScore = orderScore([...deck, card], content, extras);
  for (const p of positions) {
    const cand = [...deck.slice(0, p), card, ...deck.slice(p)];
    if (orderScore(cand, content, extras) < endScore - 10) continue; // a new fizzle
    const s = practiceScore(cand, panel, content, extras, ctx.hurt);
    if (s > bestScore) {
      best = cand;
      bestScore = s;
    }
  }
  if (best.length === 0) {
    best = [...deck, card];
    bestScore = practiceScore(best, panel, content, extras, ctx.hurt);
  }
  return { deck: best, score: bestScore };
}

// ---------------------------------------------------------------------------
// Path planning (sensible)
// ---------------------------------------------------------------------------

const EST = { combat: 10, elite: 18, rest: 18, event: 3 } as const;
const ELITE_MIN = 0.7;

/**
 * Value of continuing from `node` with estimated health h and gold g (the node not yet entered).
 * Gold is projected (a fight pays about 20, an elite 40), so a shop is worth visiting once the
 * route has earned enough to buy something there.
 */
function routeValue(state: RunState, node: MapNode, h: number, g: number, memo: Map<string, number>): number {
  const key = `${node.id}:${h}:${Math.min(g, 200)}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const max = state.maxHealth;
  let v: number;
  let after = h;
  let gold = g;
  if (node.type === 'boss') {
    v = h / 6; // arriving at the boss healthy matters most
  } else {
    let gain = 0;
    switch (node.type) {
      case 'combat':
        after = h - EST.combat;
        gold += 20;
        gain = 1;
        break;
      case 'elite':
      case 'rival': // a Rival node is planned like an elite
        after = h - EST.elite;
        gold += 40;
        gain = h >= max * ELITE_MIN ? 2.5 : -100;
        break;
      case 'rest':
        after = Math.min(max, h + EST.rest);
        gain = h >= max - 10 ? 1 : 0; // a full-health rest is an upgrade
        break;
      case 'event':
        after = h - EST.event;
        gain = 0.8;
        break;
      case 'shop':
        // About one purchase per 60 gold, worth about a card reward each.
        gain = g >= 35 ? Math.min(3, g / 40) : 0;
        gold = g >= 35 ? g % 50 : g;
        break;
    }
    if (after <= 5) gain -= 100;
    let next = -Infinity;
    for (const id of node.next) next = Math.max(next, routeValue(state, getNode(state, id), after, gold, memo));
    v = gain + next;
  }
  memo.set(key, v);
  return v;
}

function chooseNodeSensible(state: RunState): string {
  const memo = new Map<string, number>();
  let best = '';
  let bestV = -Infinity;
  for (const id of selectableNodes(state)) {
    const v = routeValue(state, getNode(state, id), state.health, state.gold, memo);
    if (v > bestV) {
      best = id;
      bestV = v;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Valuation (sensible): shops, rest sites and events in one currency, "health now"
// ---------------------------------------------------------------------------
//
// - Health: 1 per point, 1.2 below 60% health, 1.5 below 40% (judged at the health after the change).
// - A deck change (card added, removed, upgraded, duplicated, transformed or retimed) and a permanent
//   bonus (starting Block/Might/Thorns/energy, reload): its practice-score gain, which is roughly
//   health kept per fight, times the fights it will still help in (`horizon`: 3 at the start of the
//   floor, falling to 1 for the boss alone).
// - Gold: GOLD_VALUE health per gold while a shop is still reachable (on this floor or a later
//   one), half that while the bot holds RICH_GOLD or more, else nothing.
// - Risk: a fight is simulated against the tier's enemies (with the event's enemy bonus) at the
//   current health; each loss in that panel costs DEATH_COST.

/** Health-equivalent value of one gold while a shop is still reachable. */
const GOLD_VALUE = 0.08;
/** Health-equivalent cost of the run ending. */
const DEATH_COST = 120;
/** A purchase or deck change must gain at least this much practice score to be worth making. */
const MIN_GAIN = 0.3;

function hpWeight(state: RunState, healthAfter: number): number {
  const f = healthAfter / state.maxHealth;
  return f < 0.4 ? 1.5 : f < 0.6 ? 1.2 : 1;
}

/** Floors still to play after the current one. */
function floorsAfter(state: RunState, content: Content): number {
  return Math.max(0, content.rules.run.floors - state.floor);
}

/**
 * Fights (weighted) a permanent deck change will still help in: 3 at the start of a floor, falling
 * to 1 for the boss alone, plus FLOOR_HORIZON for each floor still to come (judged against this
 * floor's enemies, so later floors count for less than their fights).
 */
const FLOOR_HORIZON = 1;
function horizon(state: RunState, content: Content): number {
  const left = content.rules.run.rows - (lastRow(state) ?? 0);
  return Math.min(3, Math.max(1, 1 + 0.25 * left)) + FLOOR_HORIZON * floorsAfter(state, content);
}

/** Whether a shop can still be reached after the current node (on this floor, or on a later one). */
function shopAhead(state: RunState, content: Content = defaultContent): boolean {
  if (floorsAfter(state, content) > 0) return true;
  const seen = new Set<string>();
  const cur = state.path[state.path.length - 1];
  const stack = cur === undefined ? selectableNodes(state) : [...getNode(state, cur).next];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const n = getNode(state, id);
    if (n.type === 'shop') return true;
    stack.push(...n.next);
  }
  return false;
}

/** Gold above this is worth half as much: a rich bot spends instead of hoarding for later floors. */
const RICH_GOLD = 150;
const goldValue = (state: RunState, content: Content = defaultContent): number =>
  shopAhead(state, content) ? (state.gold >= RICH_GOLD ? GOLD_VALUE / 2 : GOLD_VALUE) : 0;

type Change = (deck: DeckEntry[], slot: number) => DeckEntry[];

function changeFor(ctx: Ctx, state: RunState, op: CardOp, amountMs: number): Change {
  const { content } = ctx;
  return (d, i) => {
    switch (op) {
      case 'removeCard':
        d.splice(i, 1);
        return d;
      case 'transformCard': {
        const c = drawCard(ctx.rng, state.characterId, {}, new Set([instanceCardId(d[i]!)]), content);
        if (c) d[i] = c;
        return d;
      } // a single sample: changeGain averages several for a transform
      case 'upgradeCard':
        if (!isUpgraded(d[i]!)) d[i] = upgradeInstance(d[i]!, content);
        return d;
      case 'duplicateCard':
        d.splice(i + 1, 0, d[i]!);
        return d;
      case 'changeDuration':
        d[i] = changeInstanceDuration(d[i]!, amountMs, content);
        return d;
    }
  };
}

/** Practice gain of the best (or, for random targets, the average) slot for a deck change. */
function changeGain(ctx: Ctx, state: RunState, slots: readonly number[], change: Change, mode: 'choose' | 'random', transform = false): number {
  if (slots.length === 0) return 0;
  const panel = panelFor(state, ctx.content);
  const base = practiceOfCurrent(ctx, state.deck, panel);
  const gains: number[] = [];
  const seen = new Set<string>();
  for (const slot of slots) {
    const k = instanceKey(state.deck[slot]!);
    if (mode === 'choose' && seen.has(k)) continue;
    seen.add(k);
    const samples = transform ? 3 : 1;
    let g = 0;
    for (let k = 0; k < samples; k++) g += practiceScore(change([...state.deck], slot), panel, ctx.content, ctx.extras, ctx.hurt) - base;
    gains.push(g / samples);
  }
  return mode === 'choose' ? Math.max(...gains) : gains.reduce((a, b) => a + b, 0) / gains.length;
}

/** Practice gain of adding a card at its best position. */
function addGain(ctx: Ctx, state: RunState, card: string): number {
  const panel = panelFor(state, ctx.content);
  return bestInsertion(ctx, state.deck, card, panel).score - practiceOfCurrent(ctx, state.deck, panel);
}

/** Practice gain of the player's permanent extras changing. */
function extrasGain(ctx: Ctx, state: RunState, extras: CombatantExtras): number {
  const panel = panelFor(state, ctx.content);
  return practiceScore(state.deck, panel, ctx.content, extras, ctx.hurt) - practiceOfCurrent(ctx, state.deck, panel);
}

/** Expected health lost, and the share of losses, of a fight of `kind` now (simulated against the panel). */
function fightRisk(ctx: Ctx, state: RunState, kind: 'normal' | 'elite', enemyBonus: StartingBonus | undefined): { lost: number; lossShare: number } {
  const { content } = ctx;
  const row = Math.min((lastRow(state) ?? 1), content.rules.run.tierRows.late.to);
  const pool = enemiesOnFloor(state.floor, content).filter((e) =>
    kind === 'elite' ? e.kind === 'elite' : e.kind === 'normal' && e.tier === tierForRow(row, content),
  );
  let lost = 0;
  let losses = 0;
  for (const enemy of pool) {
    const b = enemyCombatant(enemy);
    const r = simulateBattle(
      {
        seed: PRACTICE_SEED,
        a: { deck: [...state.deck], health: state.health, maxHealth: state.maxHealth, ...ctx.extras },
        b: { ...b, bonus: addBonus(b.bonus, enemyBonus, content) },
      },
      content,
    );
    if (r.winner === 'a') lost += state.health - finalHealth(r).a;
    else losses++;
  }
  const wins = pool.length - losses;
  return { lost: wins ? lost / wins : state.health, lossShare: losses / pool.length };
}

/** A rough value of a list of event effects for the player now, in health-equivalent units. */
function effectsValue(ctx: Ctx, state: RunState, effects: readonly EventEffect[]): number {
  const { content } = ctx;
  const h = horizon(state, content);
  const gv = goldValue(state, content);
  let v = 0;
  let health = state.health;
  for (let i = 0; i < effects.length; i++) {
    const e = effects[i]!;
    switch (e.op) {
      case 'heal': {
        const healed = Math.min(e.amount, state.maxHealth - health);
        v += healed * hpWeight(state, health); // judged at the health before the heal
        health += healed;
        break;
      }
      case 'loseHealth':
        health -= e.amount;
        v -= e.amount * hpWeight(state, health);
        break;
      case 'changeMaxHealth':
        if (e.amount > 0) {
          v += e.amount * (hpWeight(state, health) + 0.3);
          health += e.amount;
        } else {
          const lost = Math.max(0, health - (state.maxHealth + e.amount));
          health -= lost;
          v -= lost * hpWeight(state, health) + -e.amount * 0.4;
        }
        break;
      case 'gainGold':
        v += e.amount * gv;
        break;
      case 'loseGold':
        v -= e.amount * gv;
        break;
      case 'addCard':
        v += addGain(ctx, state, e.card) * h;
        break;
      case 'addRandomCard': {
        // One sampled offer: the best card of it.
        const spec = { ...(e.rarity ? { rarity: e.rarity } : {}), ...(e.pool ? { pool: e.pool } : {}), ...(e.type ? { type: e.type } : {}) };
        const offer = new Set<string>();
        for (let k = 0; k < (e.choiceOf ?? 1); k++) {
          const c = drawCard(ctx.rng, state.characterId, spec, offer, content);
          if (c) offer.add(c);
        }
        const best = Math.max(...[...offer].map((c) => addGain(ctx, state, c)));
        v += (e.count ?? 1) * (offer.size ? best : 0) * h;
        break;
      }
      case 'removeCard':
      case 'upgradeCard':
      case 'duplicateCard':
      case 'transformCard':
      case 'changeDuration': {
        if (e.mode === 'same') break; // folded into the effect it follows
        // Fold the "same" effects that follow into one change of the slot.
        const changes: Change[] = [changeFor(ctx, state, e.op, e.op === 'changeDuration' ? e.amountMs : 0)];
        for (let j = i + 1; j < effects.length; j++) {
          const f = effects[j]!;
          if (!('mode' in f) || f.mode !== 'same') break;
          changes.push(changeFor(ctx, state, f.op as CardOp, f.op === 'changeDuration' ? f.amountMs : 0));
        }
        const change: Change = (d, slot) => {
          // Only removal changes the slot's position; the others keep the card at `slot`.
          for (const c of changes) d = c(d, slot);
          return d;
        };
        const slots = eligibleSlots(state.deck, e.op, e.filter, [], content);
        const count = 'count' in e ? (e.count ?? 1) : 1;
        v += changeGain(ctx, state, slots, change, e.mode, e.op === 'transformCard') * Math.min(count, slots.length) * h;
        break;
      }
      case 'startingBonus': {
        const { op: _op, ...bonus } = e;
        v += extrasGain(ctx, state, { ...ctx.extras, bonus: addBonus(ctx.extras.bonus, bonus, content) }) * h;
        break;
      }
      case 'changeReload': {
        const reloadMs = Math.max(content.rules.minReloadMs, (ctx.extras.reloadMs ?? content.rules.reloadMs) + e.amountMs);
        v += extrasGain(ctx, state, { ...ctx.extras, reloadMs }) * h;
        break;
      }
      case 'chance':
        v += e.outcomes.reduce((t, o) => t + (o.weight / 100) * effectsValue(ctx, { ...state, health }, o.effects), 0);
        break;
      case 'fight': {
        const { lost, lossShare } = fightRisk(ctx, { ...state, health }, e.kind, e.enemyBonus);
        const after = { ...state, health: Math.max(1, health - Math.round(lost)) };
        const rewards =
          (e.standardRewards ? (e.kind === 'elite' ? 2 : 1) * h + (e.kind === 'elite' ? 40 : 20) * gv : 0) +
          effectsValue(ctx, after, e.onWin ?? []);
        v += -lossShare * DEATH_COST + (1 - lossShare) * (rewards - lost * hpWeight(state, after.health));
        health = after.health;
        break;
      }
    }
  }
  return v;
}

/** The sensible bot's best shop purchase now (card, removal or upgrade), or null to leave. */
function shopChoice(
  ctx: Ctx,
  state: RunState,
): { action: RunAction; deck?: DeckEntry[]; score: number; kind: 'card' | 'removal' | 'upgrade'; price: number } | null {
  const { content } = ctx;
  const v = shopView(state, content)!;
  const panel = panelFor(state, content);
  const current = practiceOfCurrent(ctx, state.deck, panel);
  const h = horizon(state, content);
  const gv = goldValue(state, content);
  let best: ReturnType<typeof shopChoice> = null;
  let bestValue = 0;
  for (const it of v.items) {
    if (!it.canBuy) continue;
    const r = bestInsertion(ctx, state.deck, it.cardId, panel);
    const gain = r.score - current;
    const value = gain * h - it.price * gv;
    if (gain >= MIN_GAIN && value > bestValue) {
      bestValue = value;
      best = { action: { type: 'buyCard', index: it.index }, deck: r.deck, score: r.score, kind: 'card', price: it.price };
    }
  }
  if (v.removal.canBuy && state.deck.length >= 2) {
    const seen = new Set<string>();
    state.deck.forEach((e, i) => {
      if (seen.has(instanceKey(e))) return;
      seen.add(instanceKey(e));
      const sc = practiceScore(state.deck.filter((_, j) => j !== i), panel, content, ctx.extras, ctx.hurt);
      const gain = sc - current;
      const value = gain * h - v.removal.price * gv;
      if (gain >= MIN_GAIN && value > bestValue) {
        bestValue = value;
        best = { action: { type: 'buyRemoval', index: i }, score: sc, kind: 'removal', price: v.removal.price };
      }
    });
  }
  if (v.upgrade.canBuy) {
    const up: Change = (d, i) => ((d[i] = upgradeInstance(d[i]!, content)), d);
    const slot = bestSlot(ctx, state, upgradeableSlots(state), up);
    const sc = practiceScore(up([...state.deck], slot), panel, content, ctx.extras, ctx.hurt);
    const gain = sc - current;
    const value = gain * h - v.upgrade.price * gv;
    if (gain >= MIN_GAIN && value > bestValue) {
      bestValue = value;
      best = { action: { type: 'buyUpgrade', index: slot }, score: sc, kind: 'upgrade', price: v.upgrade.price };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Playing a run
// ---------------------------------------------------------------------------

export interface PickRecord {
  /** The cards offered (opening draft, reward or event offer). */
  offer: string[];
  /** The card taken, or null for a skip. */
  taken: string | null;
}

export interface FightSummary {
  floor: number;
  row: number;
  nodeType: FightNodeType;
  /** For a rival fight: the rival's character and display name; else null. */
  rival: { characterId: CharacterId; name: string } | null;
  /** The event that started the fight, or null for a fight node. */
  eventId: string | null;
  enemyId: string;
  healthBefore: number;
  healthAfter: number;
  won: boolean;
  endMs: number;
  /** The deck, in order, used in this fight, and the player's maximum health and permanent extras. */
  deck: DeckEntry[];
  maxHealth: number;
  bonus: StartingBonus;
  reloadMs: number;
  /** The opponent's deck size, and how many of its deck slots it played (each slot counted once). */
  oppDeckSize: number;
  oppSlotsPlayed: number;
}

/** One floor of a run, as the bot played it. */
export interface FloorSummary {
  floor: number;
  /** Whether the run reached this floor's boss, and beat it. */
  reachedBoss: boolean;
  cleared: boolean;
  /** The deck when the floor ended (at its boss fight, or when the run died on it). */
  deckSize: number;
  upgraded: number;
  /** Gold at the start of the floor, and when it ended (before the boss's gold). */
  goldStart: number;
  goldEnd: number;
  /** Shop activity on this floor. */
  shopVisits: number;
  cardsBought: number;
  removals: number;
  upgrades: number;
  spent: number;
  rests: { healed: number; upgraded: number };
  /** The types of the nodes entered on this floor, in order (the boss included when reached). */
  path: NodeType[];
  /** How many nodes of each type the floor's map has. */
  mapCounts: Partial<Record<NodeType, number>>;
}

export interface RunSummary {
  seed: number;
  character: CharacterId;
  bot: BotName;
  victory: boolean;
  /** The floor the run ended on. */
  floor: number;
  fights: FightSummary[];
  picks: PickRecord[];
  finalDeck: DeckEntry[];
  /** Gold at the end (a won boss's gold included), and gold unspent when the run reached the boss or died. */
  gold: number;
  goldUnspent: number;
  rests: { healed: number; upgraded: number };
  shops: { visits: number; cardsBought: number; removals: number; upgrades: number; spent: number; bought: string[] };
  /** Each event seen, the floor, the choices available and the choice taken. */
  events: { id: string; floor: number; available: number[]; choice: number }[];
  /** Card rewards offered after fights (the last boss's excluded) and how many were skipped. */
  rewards: { offered: number; skipped: number };
  /** Upgraded cards in the final deck (rest sites, shops, events and duplicates of upgraded cards). */
  upgradedAtEnd: number;
  /** The permanent extras at the end. */
  bonus: StartingBonus;
  reloadMs: number;
  /** Each floor the run reached, in order. */
  floors: FloorSummary[];
  /** The run's shareable rival snapshots (DESIGN.md 6.1), with an empty name (shown as "A rival"). */
  snapshots: RivalSnapshot[];
}

const BOT_STREAM = 9_000_000;

interface Ctx {
  content: Content;
  rng: Rng;
  bot: BotName;
  /** The player's extras (starting bonus, reload) for practice fights; refreshed each decision. */
  extras: CombatantExtras;
  /** Whether practice fights are also fought hurt (practisesHurt, for the run's character). */
  hurt: boolean;
  /** Cached practice score of the current deck order (sensible), keyed by the panel. */
  cache: { deck: string; panel: string; score: number } | null;
}

function practiceOfCurrent(ctx: Ctx, deck: readonly DeckEntry[], panel: readonly EnemyDef[]): number {
  const dk = keyOf(deck) + JSON.stringify(ctx.extras);
  const pk = panel.map((e) => e.id).join(',');
  if (ctx.cache && ctx.cache.deck === dk && ctx.cache.panel === pk) return ctx.cache.score;
  const score = practiceScore(deck, panel, ctx.content, ctx.extras, ctx.hurt);
  ctx.cache = { deck: dk, panel: pk, score };
  return score;
}

function remember(ctx: Ctx, deck: readonly DeckEntry[], panel: readonly EnemyDef[], score: number): void {
  ctx.cache = { deck: keyOf(deck) + JSON.stringify(ctx.extras), panel: panel.map((e) => e.id).join(','), score };
}

/** The sensible bot's pick from an offer: { deck } in its chosen order, or null to skip. */
function sensiblePick(ctx: Ctx, state: RunState, offer: readonly string[], mayskip: boolean): { index: number | null; deck: DeckEntry[] } {
  const panel = panelFor(state, ctx.content);
  let bestIndex: number | null = null;
  let bestDeck: DeckEntry[] = state.deck;
  let bestScore = -Infinity;
  if (mayskip && state.deck.length > 0) {
    bestScore = practiceOfCurrent(ctx, state.deck, panel) + 1; // a small bias towards a short deck
  }
  offer.forEach((card, i) => {
    if (offer.indexOf(card) !== i) return;
    const r = bestInsertion(ctx, state.deck, card, panel);
    if (r.score > bestScore) {
      bestIndex = i;
      bestDeck = r.deck;
      bestScore = r.score;
    }
  });
  const improved = improveOrder(ctx, bestDeck, panel, 10, bestScore);
  remember(ctx, improved.deck, panel, improved.score);
  return { index: bestIndex, deck: improved.deck };
}

/** For the "ordered" bot: follow a pick with a reorder by forecastPass. */
function withOrder(ctx: Ctx, deckAfter: DeckEntry[], actions: RunAction[]): RunAction[] {
  if (ctx.bot !== 'ordered') return actions;
  return [...actions, { type: 'reorderDeck', deck: forecastOrder(deckAfter, ctx.rng, 40, ctx.content) }];
}

/** The best deck slot for a change (by practice score of the changed deck), or the first if none scores. */
function bestSlot(ctx: Ctx, state: RunState, slots: readonly number[], change: (deck: DeckEntry[], slot: number) => DeckEntry[]): number {
  const panel = panelFor(state, ctx.content);
  let best = slots[0]!;
  let bestScore = -Infinity;
  const seen = new Set<string>();
  for (const slot of slots) {
    const k = instanceKey(state.deck[slot]!);
    if (seen.has(k)) continue;
    seen.add(k);
    const s = practiceScore(change([...state.deck], slot), panel, ctx.content, ctx.extras, ctx.hurt);
    if (s > bestScore) {
      best = slot;
      bestScore = s;
    }
  }
  return best;
}

type Rec = {
  picks: PickRecord[];
  rests: RunSummary['rests'];
  shops: RunSummary['shops'];
  events: RunSummary['events'];
  goldAtBoss: number | null;
  rewardsOffered: number;
  rewardsSkipped: number;
  floors: FloorSummary[];
};

/** The record of the floor the run is on (started on first use). */
function floorRec(rec: Rec, state: RunState): FloorSummary {
  let f = rec.floors[state.floor - 1];
  if (!f) {
    f = {
      floor: state.floor,
      reachedBoss: false,
      cleared: false,
      deckSize: 0,
      upgraded: 0,
      goldStart: state.gold,
      goldEnd: state.gold,
      shopVisits: 0,
      cardsBought: 0,
      removals: 0,
      upgrades: 0,
      spent: 0,
      rests: { healed: 0, upgraded: 0 },
      path: [],
      mapCounts: {},
    };
    for (const n of state.map.nodes) f.mapCounts[n.type] = (f.mapCounts[n.type] ?? 0) + 1;
    rec.floors[state.floor - 1] = f;
  }
  return f;
}

/** Note the deck and gold as the floor ends (its boss fight starts, or the run ends on it). */
function closeFloor(rec: Rec, state: RunState): void {
  const f = floorRec(rec, state);
  f.deckSize = state.deck.length;
  f.upgraded = state.deck.filter((e) => isUpgraded(e)).length;
  f.goldEnd = state.gold;
}

/** The bot's next action(s). Returns the action list to apply in order. */
function decide(ctx: Ctx, state: RunState, rec: Rec): RunAction[] {
  const { content, bot } = ctx;
  ctx.extras = playerExtras(state, content);
  const sensible = bot === 'sensible';
  switch (state.phase) {
    case 'draft': {
      const offer = state.draftOffers[state.deck.length]!;
      if (!sensible) {
        rec.picks.push({ offer: [...offer], taken: offer[0]! });
        return withOrder(ctx, [...state.deck, offer[0]!], [{ type: 'draftPick', index: 0 }]);
      }
      const { index, deck } = sensiblePick(ctx, state, offer, false);
      const i = index ?? 0;
      rec.picks.push({ offer: [...offer], taken: offer[i]! });
      return [{ type: 'draftPick', index: i }, { type: 'reorderDeck', deck }];
    }
    case 'map': {
      floorRec(rec, state); // starts the floor's record with its starting gold
      const options = selectableNodes(state);
      const nodeId = sensible ? chooseNodeSensible(state) : options[nextInt(ctx.rng, options.length)]!;
      floorRec(rec, state).path.push(getNode(state, nodeId).type);
      if (getNode(state, nodeId).type === 'shop') {
        rec.shops.visits++;
        floorRec(rec, state).shopVisits++;
      }
      return [{ type: 'chooseNode', nodeId }];
    }
    case 'encounter':
      if (getNode(state, state.path[state.path.length - 1]!).type === 'boss') {
        rec.goldAtBoss = state.gold;
        floorRec(rec, state).reachedBoss = true;
        closeFloor(rec, state);
      }
      return [{ type: 'startFight' }];
    case 'fight':
      return [{ type: 'finishFight' }];
    case 'reward': {
      const offer = state.reward!.offer;
      const atBoss = getNode(state, state.reward!.nodeId).type === 'boss';
      if (atBoss && state.floor >= content.rules.run.floors) {
        rec.picks.push({ offer: [...offer], taken: null });
        return [{ type: 'skipReward' }];
      }
      rec.rewardsOffered++;
      if (!sensible) {
        rec.picks.push({ offer: [...offer], taken: offer[0]! });
        return withOrder(ctx, [...state.deck, offer[0]!], [{ type: 'takeReward', index: 0 }]);
      }
      const { index, deck } = sensiblePick(ctx, state, offer, true);
      rec.picks.push({ offer: [...offer], taken: index === null ? null : offer[index]! });
      if (index === null) rec.rewardsSkipped++;
      return index === null
        ? [{ type: 'skipReward' }, { type: 'reorderDeck', deck }]
        : [{ type: 'takeReward', index }, { type: 'reorderDeck', deck }];
    }
    case 'rest': {
      // Heal, or upgrade the card whose upgrade gains most, whichever is worth more (see Valuation).
      const heal = restHealAmount(state, content);
      const slots = upgradeableSlots(state);
      let upgrade: { slot: number; value: number } | null = null;
      if (sensible && slots.length > 0) {
        const up: Change = (d, i) => ((d[i] = upgradeInstance(d[i]!, content)), d);
        const slot = bestSlot(ctx, state, slots, up);
        upgrade = { slot, value: changeGain(ctx, state, [slot], up, 'choose') * horizon(state, content) };
      }
      const healValue = heal * hpWeight(state, state.health) * (panelFor(state, content).length === 1 ? 1.3 : 1);
      if (!upgrade || healValue >= upgrade.value) {
        rec.rests.healed++;
        floorRec(rec, state).rests.healed++;
        return [{ type: 'restHeal' }];
      }
      rec.rests.upgraded++;
      floorRec(rec, state).rests.upgraded++;
      return [{ type: 'restUpgrade', index: upgrade.slot }];
    }
    case 'shop': {
      if (!sensible) return [{ type: 'leaveShop' }];
      const c = shopChoice(ctx, state);
      if (!c) return [{ type: 'leaveShop' }];
      const panel = panelFor(state, content);
      const fr = floorRec(rec, state);
      rec.shops.spent += c.price;
      fr.spent += c.price;
      if (c.kind === 'removal') {
        rec.shops.removals++;
        fr.removals++;
        return [c.action];
      }
      if (c.kind === 'upgrade') {
        rec.shops.upgrades++;
        fr.upgrades++;
        return [c.action];
      }
      fr.cardsBought++;
      const v = shopView(state, content)!;
      const item = v.items[(c.action as { index: number }).index]!;
      rec.shops.cardsBought++;
      rec.shops.bought.push(item.cardId);
      rec.picks.push({ offer: v.items.filter((i) => !i.bought).map((i) => i.cardId), taken: item.cardId });
      remember(ctx, c.deck!, panel, c.score);
      return [c.action, { type: 'reorderDeck', deck: c.deck! }];
    }
    case 'event': {
      const ev = currentEvent(state, content)!;
      if (ev.chosen === null) {
        const ok = ev.choices.filter((c) => c.available);
        let pick = ok[0]!.index;
        if (sensible) {
          let bestV = -Infinity;
          for (const c of ok) {
            const effects = ev.event.choices[c.index]!.effects;
            // On a tie, prefer the choice that does nothing.
            const val = effectsValue(ctx, state, effects) + (effects.length === 0 ? 0.01 : 0);
            if (val > bestV) {
              bestV = val;
              pick = c.index;
            }
          }
        }
        rec.events.push({ id: ev.event.id, floor: state.floor, available: ok.map((c) => c.index), choice: pick });
        return [{ type: 'chooseEventOption', index: pick }];
      }
      if (ev.done) return [{ type: 'leaveEvent' }];
      const step = ev.step!;
      if (step.kind === 'fight') return [{ type: 'startFight' }];
      if (step.kind === 'takeCard') {
        const offer = pendingCardOffer(state)!.offer;
        if (!sensible) {
          rec.picks.push({ offer, taken: offer[0]! });
          return [{ type: 'takeEventCard', index: 0 }];
        }
        const { index, deck } = sensiblePick(ctx, state, offer, false);
        const i = index ?? 0;
        rec.picks.push({ offer, taken: offer[i]! });
        // The card goes to the end; reorder afterwards (only when the order kept the same cards).
        const after = [...state.deck, offer[i]!];
        const sameCards = keyOf([...after].sort((x, y) => instanceKey(x).localeCompare(instanceKey(y)))) === keyOf([...deck].sort((x, y) => instanceKey(x).localeCompare(instanceKey(y))));
        return sameCards ? [{ type: 'takeEventCard', index: i }, { type: 'reorderDeck', deck }] : [{ type: 'takeEventCard', index: i }];
      }
      const choice = pendingCardChoice(state, content)!;
      if (!sensible) return [{ type: 'pickEventCard', index: choice.eligible[0]! }];
      const change = (d: DeckEntry[], i: number): DeckEntry[] => {
        switch (choice.op) {
          case 'removeCard':
          case 'transformCard':
            d.splice(i, 1);
            return d;
          case 'upgradeCard':
            d[i] = upgradeInstance(d[i]!, content);
            return d;
          case 'duplicateCard':
            d.splice(i + 1, 0, d[i]!);
            return d;
          case 'changeDuration':
            d[i] = changeInstanceDuration(d[i]!, choice.amountMs ?? 0, content);
            return d;
        }
      };
      // A removal of the last fitting card may leave too few to judge; any eligible slot is legal.
      const slot = choice.op === 'removeCard' && state.deck.length <= 1 ? choice.eligible[0]! : bestSlot(ctx, state, choice.eligible, change);
      return [{ type: 'pickEventCard', index: slot }];
    }
    case 'floorCleared':
      floorRec(rec, state).cleared = true;
      return [{ type: 'nextFloor' }];
    case 'over':
      return [];
  }
}

/**
 * Play one whole run with a bot through the real run module. `rivals` are the run's rivals
 * (default: the bundled pool; `{}` for none, when every Rival node fights an elite).
 */
export function playBotRun(
  seed: number,
  character: CharacterId,
  bot: BotName,
  content: Content = defaultContent,
  rivals: RivalPools = { bundled: defaultRivals },
): RunSummary {
  const ctx: Ctx = { content, rng: createRng(seed, BOT_STREAM + { naive: 1, sensible: 2, ordered: 3 }[bot]), bot, extras: {}, hurt: practisesHurt(character, content), cache: null };
  const rec = {
    picks: [] as PickRecord[],
    rests: { healed: 0, upgraded: 0 },
    shops: { visits: 0, cardsBought: 0, removals: 0, upgrades: 0, spent: 0, bought: [] as string[] },
    events: [] as RunSummary['events'],
    goldAtBoss: null as number | null,
    rewardsOffered: 0,
    rewardsSkipped: 0,
    floors: [] as FloorSummary[],
  };
  let state = createRun(seed, character, rivals, content);
  for (let guard = 0; state.phase !== 'over'; guard++) {
    if (guard > 6000) throw new Error(`run ${seed}/${character}/${bot} did not end`);
    for (const action of decide(ctx, state, rec)) state = applyAction(state, action, content);
  }
  const last = floorRec(rec, state);
  if (state.outcome === 'victory') last.cleared = true;
  else if (!last.reachedBoss) closeFloor(rec, state);
  return {
    seed,
    character,
    bot,
    victory: state.outcome === 'victory',
    floor: state.floor,
    fights: state.history.map((f) => ({
      floor: f.floor,
      row: f.row,
      nodeType: f.nodeType,
      rival: f.rival ? { characterId: f.rival.snapshot.characterId, name: f.rival.snapshot.name } : null,
      eventId: f.eventId,
      enemyId: f.enemyId,
      healthBefore: f.healthBefore,
      healthAfter: f.healthAfter,
      won: f.winner === 'a',
      endMs: f.endMs,
      deck: [...f.deck],
      maxHealth: f.maxHealth,
      bonus: { ...f.bonus },
      reloadMs: f.reloadMs,
      ...oppPlay(f, content),
    })),
    picks: rec.picks,
    finalDeck: [...state.deck],
    gold: state.gold,
    goldUnspent: rec.goldAtBoss ?? state.gold,
    rests: rec.rests,
    shops: rec.shops,
    events: rec.events,
    rewards: { offered: rec.rewardsOffered, skipped: rec.rewardsSkipped },
    upgradedAtEnd: state.deck.filter((e) => isUpgraded(e)).length,
    bonus: { ...state.bonus },
    reloadMs: state.reloadMs,
    floors: rec.floors,
    snapshots: shareableSnapshots(state, '', content),
  };
}

/** How much of the opponent's deck a recorded fight played (re-simulated from the record). */
function oppPlay(record: RunState['history'][number], content: Content): { oppDeckSize: number; oppSlotsPlayed: number } {
  const r = battleOf(record, content);
  const slots = new Set<number>();
  for (const e of r.events) if (e.kind === 'play' && e.side === 'b') slots.add(e.slot);
  const size = record.rival ? record.rival.snapshot.deck.length : getEnemyDeckSize(record.enemyId, content);
  return { oppDeckSize: size, oppSlotsPlayed: slots.size };
}

function getEnemyDeckSize(id: string, content: Content): number {
  return content.enemyById.get(id)?.deck.length ?? 0;
}

/** The seed of run `i` (0-based) in a balance batch starting at `firstSeed`. */
export function runSeed(firstSeed: number, i: number): number {
  return (firstSeed + i * 2654435761) >>> 0;
}

/** The base card id of a deck entry (for reports). */
export const cardIdOf = instanceCardId;

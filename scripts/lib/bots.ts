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
//   * Practice fights: a deck order is judged by simulated fights at full health against a panel
//     of opponents: the three normal enemies of the tier ahead plus the floor's boss (the map shows
//     the boss's name; which enemy a node holds is never used). A practice fight scores health
//     kept, the opponent's health removed, and winning.
//   * Picks (opening draft and rewards): tries each offered card in several positions of the
//     current order (all of them for short decks), skipping positions that forecastPass says add
//     a fizzle, and, after a fight, also skipping the card; takes whatever scores best.
//   * Card order: after each pick, improves the order by trying moves (take one card, put it
//     elsewhere) and keeping a move when the practice score goes up.
//   * Rest sites: heals when below 70% health (or when the heal would restore at least 15);
//     otherwise removes the card whose removal most improves the practice score, if any does.
//   * Path: looks ahead over every route to the boss with rough health estimates (combat -10,
//     elite -18, rest +18) and picks the route with the most card rewards while arriving at the
//     boss healthy. It only enters an elite at 70% health or more.
// - "naive": takes the first offered card every time (and every reward), keeps the deck in pick
//   order, chooses a random reachable node, and always heals at rest sites.
// - "ordered" (diagnostic, not run by default): the naive bot, except that after every pick it
//   reorders the deck by forecastPass alone (forecastOrder). The gap between it and the naive bot
//   is what card order is worth; the gap to the sensible bot is picks, path and rests.

import {
  applyAction,
  bossOf,
  canRemoveCard,
  createRun,
  getNode,
  restHealAmount,
  selectableNodes,
  tierForRow,
  type MapNode,
  type RunAction,
  type RunState,
} from '../../src/run';
import {
  createRng,
  defaultContent,
  enemyCombatant,
  forecastPass,
  nextInt,
  shuffled,
  simulateBattle,
  type BattleResult,
  type CharacterId,
  type Content,
  type EnemyDef,
  type Rng,
} from '../../src/sim';

export type BotName = 'sensible' | 'naive' | 'ordered';
/** The bots balance:run plays by default ("ordered" is a diagnostic: BOTS=sensible,naive,ordered). */
export const BOTS: BotName[] = ['sensible', 'naive'];
export const ALL_BOTS: BotName[] = ['sensible', 'naive', 'ordered'];
export const CHARACTERS: CharacterId[] = ['kessa', 'orrin', 'nettle'];

// ---------------------------------------------------------------------------
// Ordering by forecast (shared with scripts/balance.ts)
// ---------------------------------------------------------------------------

/** A first-pass quality score from forecastPass: fizzles are bad, met conditions are good. */
export function orderScore(deck: readonly string[], content: Content = defaultContent): number {
  const f = forecastPass(deck, content);
  let s = 0;
  for (const c of f.cards) {
    if (c.fizzles) s -= 10;
    else if (c.conditionMet === true) s += 3;
    else if (c.conditionMet === false) s -= 1;
  }
  return s;
}

/** The best of `tries` seeded shuffles (and the given order) by orderScore. */
export function forecastOrder(deck: readonly string[], rng: Rng, tries = 40, content: Content = defaultContent): string[] {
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

/** How well a deck order does against a panel of opponents at full health (higher is better). */
function practiceScore(deck: readonly string[], panel: readonly EnemyDef[], content: Content): number {
  let s = 0;
  for (const enemy of panel) {
    const r = simulateBattle(
      { seed: PRACTICE_SEED, a: { deck: [...deck], health: PRACTICE_HEALTH, maxHealth: PRACTICE_HEALTH }, b: enemyCombatant(enemy) },
      content,
    );
    const h = finalHealth(r);
    const enemyLeft = Math.max(0, h.b) / enemy.health;
    s += r.winner === 'a' ? 40 + Math.max(0, h.a) : -60 * enemyLeft + Math.max(0, h.a) * 0.25;
  }
  return s / panel.length;
}

/** The practice panel for the next fights: the tier ahead's normal enemies plus the boss. */
function panelFor(state: RunState, content: Content): EnemyDef[] {
  const row = Math.min(Math.max(1, (lastRow(state) ?? 0) + 1), content.rules.run.rows);
  const nextRow = Math.min(row, content.rules.run.tierRows.late.to);
  const tier = tierForRow(nextRow, content);
  const normals = content.enemies.filter((e) => e.kind === 'normal' && e.tier === tier);
  return [...normals, bossOf(state, content)];
}

function lastRow(state: RunState): number | null {
  const id = state.path[state.path.length - 1];
  return id === undefined ? null : getNode(state, id).row;
}

/** Hill-climb a deck order by moving single cards, scored by practice fights. */
function improveOrder(
  deck: readonly string[],
  panel: readonly EnemyDef[],
  rng: Rng,
  moves: number,
  content: Content,
  startScore?: number,
): { deck: string[]; score: number } {
  let best = [...deck];
  let bestScore = startScore ?? practiceScore(best, panel, content);
  if (best.length < 2) return { deck: best, score: bestScore };
  for (let i = 0; i < moves; i++) {
    const from = nextInt(rng, best.length);
    let to = nextInt(rng, best.length - 1);
    if (to >= from) to++;
    const cand = [...best];
    const [card] = cand.splice(from, 1);
    cand.splice(to, 0, card!);
    const s = practiceScore(cand, panel, content);
    if (s > bestScore) {
      best = cand;
      bestScore = s;
    }
  }
  return { deck: best, score: bestScore };
}

/** The best deck with `card` inserted somewhere in `deck` (all positions, or a sample of them). */
function bestInsertion(
  deck: readonly string[],
  card: string,
  panel: readonly EnemyDef[],
  rng: Rng,
  content: Content,
): { deck: string[]; score: number } {
  let positions = Array.from({ length: deck.length + 1 }, (_, i) => i);
  if (positions.length > 6) positions = [0, deck.length, ...shuffled(rng, positions.slice(1, -1)).slice(0, 4)];
  let best: string[] = [];
  let bestScore = -Infinity;
  for (const p of positions) {
    const cand = [...deck.slice(0, p), card, ...deck.slice(p)];
    if (orderScore(cand, content) < orderScore([...deck, card], content) - 10) continue; // a new fizzle
    const s = practiceScore(cand, panel, content);
    if (s > bestScore) {
      best = cand;
      bestScore = s;
    }
  }
  if (best.length === 0) {
    best = [...deck, card];
    bestScore = practiceScore(best, panel, content);
  }
  return { deck: best, score: bestScore };
}

// ---------------------------------------------------------------------------
// Path planning (sensible)
// ---------------------------------------------------------------------------

const EST = { combat: 10, elite: 18, rest: 18 } as const;
const ELITE_MIN = 0.7;

/** Value of continuing from `node` with estimated health h (the node not yet entered). */
function routeValue(state: RunState, node: MapNode, h: number, memo: Map<string, number>): number {
  const key = `${node.id}:${h}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const max = state.maxHealth;
  let v: number;
  let after = h;
  if (node.type === 'boss') {
    v = h / 6; // arriving at the boss healthy matters most
  } else {
    let gain = 0;
    if (node.type === 'combat') {
      after = h - EST.combat;
      gain = 1;
    } else if (node.type === 'elite') {
      after = h - EST.elite;
      gain = h >= max * ELITE_MIN ? 2.5 : -100;
    } else {
      after = Math.min(max, h + EST.rest);
      gain = h >= max - 10 ? 0.5 : 0; // a full-health rest is a card removal
    }
    if (after <= 5) gain -= 100;
    let next = -Infinity;
    for (const id of node.next) next = Math.max(next, routeValue(state, getNode(state, id), after, memo));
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
    const v = routeValue(state, getNode(state, id), state.health, memo);
    if (v > bestV) {
      best = id;
      bestV = v;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Playing a run
// ---------------------------------------------------------------------------

export interface PickRecord {
  /** The cards offered (opening draft or reward). */
  offer: string[];
  /** The card taken, or null for a skip. */
  taken: string | null;
}

export interface FightSummary {
  row: number;
  nodeType: 'combat' | 'elite' | 'boss';
  enemyId: string;
  healthBefore: number;
  healthAfter: number;
  won: boolean;
  endMs: number;
  /** The deck, in order, used in this fight. */
  deck: string[];
}

export interface RunSummary {
  seed: number;
  character: CharacterId;
  bot: BotName;
  victory: boolean;
  fights: FightSummary[];
  picks: PickRecord[];
  finalDeck: string[];
  rests: { healed: number; removed: number };
}

const BOT_STREAM = 9_000_000;

interface Ctx {
  content: Content;
  rng: Rng;
  bot: BotName;
  /** Cached practice score of the current deck order (sensible), keyed by the panel. */
  cache: { deck: string; panel: string; score: number } | null;
}

function practiceOfCurrent(ctx: Ctx, deck: readonly string[], panel: readonly EnemyDef[]): number {
  const dk = deck.join(',');
  const pk = panel.map((e) => e.id).join(',');
  if (ctx.cache && ctx.cache.deck === dk && ctx.cache.panel === pk) return ctx.cache.score;
  const score = practiceScore(deck, panel, ctx.content);
  ctx.cache = { deck: dk, panel: pk, score };
  return score;
}

/** The sensible bot's pick from an offer: { deck } in its chosen order, or null to skip. */
function sensiblePick(ctx: Ctx, state: RunState, offer: readonly string[], mayskip: boolean): { index: number | null; deck: string[] } {
  const panel = panelFor(state, ctx.content);
  let bestIndex: number | null = null;
  let bestDeck = state.deck;
  let bestScore = -Infinity;
  if (mayskip && state.deck.length > 0) {
    bestScore = practiceOfCurrent(ctx, state.deck, panel) + 1; // a small bias towards a short deck
  }
  offer.forEach((card, i) => {
    if (offer.indexOf(card) !== i) return;
    const r = bestInsertion(state.deck, card, panel, ctx.rng, ctx.content);
    if (r.score > bestScore) {
      bestIndex = i;
      bestDeck = r.deck;
      bestScore = r.score;
    }
  });
  const improved = improveOrder(bestDeck, panel, ctx.rng, 10, ctx.content, bestScore);
  ctx.cache = { deck: improved.deck.join(','), panel: panel.map((e) => e.id).join(','), score: improved.score };
  return { index: bestIndex, deck: improved.deck };
}

/** For the "ordered" bot: follow a pick with a reorder by forecastPass. */
function withOrder(ctx: Ctx, deckAfter: string[], actions: RunAction[]): RunAction[] {
  if (ctx.bot !== 'ordered') return actions;
  return [...actions, { type: 'reorderDeck', deck: forecastOrder(deckAfter, ctx.rng, 40, ctx.content) }];
}

/** The bot's next action(s). Returns the action list to apply in order. */
function decide(ctx: Ctx, state: RunState, rec: { picks: PickRecord[]; rests: RunSummary['rests'] }): RunAction[] {
  const { content, bot } = ctx;
  switch (state.phase) {
    case 'draft': {
      const offer = state.draftOffers[state.deck.length]!;
      if (bot !== 'sensible') {
        rec.picks.push({ offer: [...offer], taken: offer[0]! });
        return withOrder(ctx, [...state.deck, offer[0]!], [{ type: 'draftPick', index: 0 }]);
      }
      const { index, deck } = sensiblePick(ctx, state, offer, false);
      const i = index ?? 0;
      rec.picks.push({ offer: [...offer], taken: offer[i]! });
      return [{ type: 'draftPick', index: i }, { type: 'reorderDeck', deck }];
    }
    case 'map': {
      const options = selectableNodes(state);
      if (bot !== 'sensible') return [{ type: 'chooseNode', nodeId: options[nextInt(ctx.rng, options.length)]! }];
      return [{ type: 'chooseNode', nodeId: chooseNodeSensible(state) }];
    }
    case 'encounter':
      return [{ type: 'startFight' }];
    case 'fight':
      return [{ type: 'finishFight' }];
    case 'reward': {
      const offer = state.reward!.offer;
      const atBoss = getNode(state, state.reward!.nodeId).type === 'boss';
      if (atBoss) {
        rec.picks.push({ offer: [...offer], taken: null });
        return [{ type: 'skipReward' }];
      }
      if (bot !== 'sensible') {
        rec.picks.push({ offer: [...offer], taken: offer[0]! });
        return withOrder(ctx, [...state.deck, offer[0]!], [{ type: 'takeReward', index: 0 }]);
      }
      const { index, deck } = sensiblePick(ctx, state, offer, true);
      rec.picks.push({ offer: [...offer], taken: index === null ? null : offer[index]! });
      return index === null
        ? [{ type: 'skipReward' }, { type: 'reorderDeck', deck }]
        : [{ type: 'takeReward', index }, { type: 'reorderDeck', deck }];
    }
    case 'rest': {
      const heal = restHealAmount(state, content);
      if (bot !== 'sensible' || !canRemoveCard(state) || state.health < state.maxHealth * 0.7 || heal >= 15) {
        rec.rests.healed++;
        return [{ type: 'restHeal' }];
      }
      const panel = panelFor(state, content);
      const current = practiceOfCurrent(ctx, state.deck, panel);
      let bestSlot = -1;
      let bestScore = current + 2; // removing must clearly help
      let bestDeck: string[] = state.deck;
      if (state.deck.length >= 5) {
        const seen = new Set<string>();
        state.deck.forEach((card, slot) => {
          if (seen.has(card)) return;
          seen.add(card);
          const without = state.deck.filter((_, j) => j !== slot);
          const s = practiceScore(without, panel, content);
          if (s > bestScore) {
            bestSlot = slot;
            bestScore = s;
            bestDeck = without;
          }
        });
      }
      if (bestSlot < 0) {
        rec.rests.healed++;
        return [{ type: 'restHeal' }];
      }
      rec.rests.removed++;
      ctx.cache = { deck: bestDeck.join(','), panel: panel.map((e) => e.id).join(','), score: bestScore };
      return [{ type: 'restRemove', index: bestSlot }];
    }
    case 'over':
      return [];
  }
}

/** Play one whole run with a bot through the real run module. */
export function playBotRun(seed: number, character: CharacterId, bot: BotName, content: Content = defaultContent): RunSummary {
  const ctx: Ctx = { content, rng: createRng(seed, BOT_STREAM + { naive: 1, sensible: 2, ordered: 3 }[bot]), bot, cache: null };
  const rec = { picks: [] as PickRecord[], rests: { healed: 0, removed: 0 } };
  let state = createRun(seed, character, content);
  for (let guard = 0; state.phase !== 'over'; guard++) {
    if (guard > 1000) throw new Error(`run ${seed}/${character}/${bot} did not end`);
    for (const action of decide(ctx, state, rec)) state = applyAction(state, action, content);
  }
  return {
    seed,
    character,
    bot,
    victory: state.outcome === 'victory',
    fights: state.history.map((f) => ({
      row: f.row,
      nodeType: f.nodeType,
      enemyId: f.enemyId,
      healthBefore: f.healthBefore,
      healthAfter: f.healthAfter,
      won: f.winner === 'a',
      endMs: f.endMs,
      deck: [...f.deck],
    })),
    picks: rec.picks,
    finalDeck: [...state.deck],
    rests: rec.rests,
  };
}

/** The seed of run `i` (0-based) in a balance batch starting at `firstSeed`. */
export function runSeed(firstSeed: number, i: number): number {
  return (firstSeed + i * 2654435761) >>> 0;
}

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
//     enemies of the tier ahead plus the floor's boss (the map shows the boss's name; which enemy a
//     node holds is never used). A practice fight scores health kept, the opponent's health
//     removed, and winning.
//   * Picks (opening draft, rewards, event card offers): tries each offered card in several
//     positions of the current order (all of them for short decks), skipping positions that
//     forecastPass says add a fizzle, and, after a fight, also skipping the card; takes whatever
//     scores best.
//   * Card order: after each pick, improves the order by trying moves (take one card, put it
//     elsewhere) and keeping a move when the practice score goes up.
//   * Rest sites: heals when below 70% health (or when the heal would restore at least 15);
//     otherwise upgrades the card whose upgrade scores best in practice.
//   * Shops: buys the affordable card that most improves the practice score (if it does by a
//     margin), repeatedly while gold lasts; then buys card removal if affordable and removing some
//     card helps by a margin; then leaves.
//   * Events: values each available choice by a simple table (gold, health, maximum health, cards,
//     upgrades, removals, permanent bonuses, odds-weighted gambles) and takes the best; never
//     takes an event fight below 60% health (an elite one below 75%). Card choices inside an event
//     (remove, upgrade, duplicate, transform, change duration) are judged by practice fights.
//   * Path: looks ahead over every route to the boss with rough health estimates (combat -10,
//     elite -18, rest +18, event -3) and picks the route with the most card rewards, upgrades,
//     events and affordable shops while arriving at the boss healthy. It only enters an elite at
//     70% health or more.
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

/** How well a deck order does against a panel of opponents at full health (higher is better). */
function practiceScore(deck: readonly DeckEntry[], panel: readonly EnemyDef[], content: Content, extras: CombatantExtras = {}): number {
  let s = 0;
  for (const enemy of panel) {
    const r = simulateBattle(
      { seed: PRACTICE_SEED, a: { deck: [...deck], health: PRACTICE_HEALTH, maxHealth: PRACTICE_HEALTH, ...extras }, b: enemyCombatant(enemy) },
      content,
    );
    const h = finalHealth(r);
    const enemyLeft = Math.max(0, h.b) / enemy.health;
    s += r.winner === 'a' ? 40 + Math.max(0, h.a) : -60 * enemyLeft + Math.max(0, h.a) * 0.25;
  }
  return s / panel.length;
}

/** The practice panel for the next fights: the floor's tier-ahead normal enemies plus its boss. */
function panelFor(state: RunState, content: Content): EnemyDef[] {
  const row = Math.min(Math.max(1, (lastRow(state) ?? 0) + 1), content.rules.run.rows);
  const nextRow = Math.min(row, content.rules.run.tierRows.late.to);
  const tier = tierForRow(nextRow, content);
  const normals = enemiesOnFloor(state.floor, content).filter((e) => e.kind === 'normal' && e.tier === tier);
  return [...normals, bossOf(state, content)];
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
  let bestScore = startScore ?? practiceScore(best, panel, ctx.content, ctx.extras);
  if (best.length < 2) return { deck: best, score: bestScore };
  for (let i = 0; i < moves; i++) {
    const from = nextInt(ctx.rng, best.length);
    let to = nextInt(ctx.rng, best.length - 1);
    if (to >= from) to++;
    const cand = [...best];
    const [card] = cand.splice(from, 1);
    cand.splice(to, 0, card!);
    const s = practiceScore(cand, panel, ctx.content, ctx.extras);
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
    const s = practiceScore(cand, panel, content, extras);
    if (s > bestScore) {
      best = cand;
      bestScore = s;
    }
  }
  if (best.length === 0) {
    best = [...deck, card];
    bestScore = practiceScore(best, panel, content, extras);
  }
  return { deck: best, score: bestScore };
}

// ---------------------------------------------------------------------------
// Path planning (sensible)
// ---------------------------------------------------------------------------

const EST = { combat: 10, elite: 18, rest: 18, event: 3 } as const;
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
    switch (node.type) {
      case 'combat':
        after = h - EST.combat;
        gain = 1;
        break;
      case 'elite':
        after = h - EST.elite;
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
        gain = state.gold >= 70 ? 1.2 : state.gold >= 40 ? 0.5 : 0;
        break;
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
// Event valuation (sensible)
// ---------------------------------------------------------------------------

const RARITY_VALUE = { common: 1, uncommon: 2.5, rare: 4 } as const;

/** A rough value of a list of event effects for the player now (higher is better). */
function effectsValue(state: RunState, effects: readonly EventEffect[]): number {
  const hurt = state.health < state.maxHealth * 0.5;
  let v = 0;
  for (const e of effects) {
    switch (e.op) {
      case 'heal':
        v += Math.min(e.amount, state.maxHealth - state.health) * (hurt ? 0.6 : 0.3);
        break;
      case 'loseHealth':
        v -= e.amount * (hurt ? 1.5 : 0.6);
        break;
      case 'changeMaxHealth':
        v += e.amount * 0.6;
        break;
      case 'gainGold':
        v += e.amount * 0.06;
        break;
      case 'loseGold':
        v -= e.amount * 0.06;
        break;
      case 'addCard':
        v += RARITY_VALUE[getCard(e.card).rarity];
        break;
      case 'addRandomCard': {
        const per = e.rarity ? RARITY_VALUE[e.rarity] : 1.5;
        v += (e.count ?? 1) * ((e.choiceOf ?? 1) > 1 ? per + 1.5 : per - 1);
        break;
      }
      case 'removeCard':
        v += (e.mode === 'choose' ? 2.5 : -1) * (e.count ?? 1);
        break;
      case 'upgradeCard':
        v += 3.5 * (e.count ?? 1);
        break;
      case 'duplicateCard':
        v += e.mode === 'choose' ? 2 : 0;
        break;
      case 'transformCard':
        v += e.mode === 'choose' ? 0.5 : -0.5;
        break;
      case 'changeDuration':
        v += e.mode === 'choose' ? 1 : 0;
        break;
      case 'startingBonus':
        v += (e.block ?? 0) * 0.5 + (e.might ?? 0) * 5 + (e.thorns ?? 0) * 3 + (e.energy ?? 0) * 7;
        break;
      case 'changeReload':
        v -= (e.amountMs / 100) * 1.5;
        break;
      case 'chance':
        v += e.outcomes.reduce((t, o) => t + (o.weight / 100) * effectsValue(state, o.effects), 0);
        break;
      case 'fight': {
        const healthy = state.health >= state.maxHealth * (e.kind === 'elite' ? 0.75 : 0.6);
        if (!healthy) return -100;
        const cost = e.kind === 'elite' ? EST.elite : EST.combat;
        v += -cost * 0.4 + (e.standardRewards ? (e.kind === 'elite' ? 6 : 3) : 0) + effectsValue({ ...state, health: state.health - cost }, e.onWin ?? []);
        break;
      }
    }
  }
  return v;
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
  nodeType: 'combat' | 'elite' | 'boss';
  /** The event that started the fight, or null for a fight node. */
  eventId: string | null;
  enemyId: string;
  healthBefore: number;
  healthAfter: number;
  won: boolean;
  endMs: number;
  /** The deck, in order, used in this fight. */
  deck: DeckEntry[];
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
  /** Gold at the end, and gold spent in shops. */
  gold: number;
  rests: { healed: number; upgraded: number };
  shops: { visits: number; cardsBought: number; removals: number; spent: number };
  /** Each event seen and the choice taken. */
  events: { id: string; choice: number }[];
}

const BOT_STREAM = 9_000_000;

interface Ctx {
  content: Content;
  rng: Rng;
  bot: BotName;
  /** The player's extras (starting bonus, reload) for practice fights; refreshed each decision. */
  extras: CombatantExtras;
  /** Cached practice score of the current deck order (sensible), keyed by the panel. */
  cache: { deck: string; panel: string; score: number } | null;
}

function practiceOfCurrent(ctx: Ctx, deck: readonly DeckEntry[], panel: readonly EnemyDef[]): number {
  const dk = keyOf(deck) + JSON.stringify(ctx.extras);
  const pk = panel.map((e) => e.id).join(',');
  if (ctx.cache && ctx.cache.deck === dk && ctx.cache.panel === pk) return ctx.cache.score;
  const score = practiceScore(deck, panel, ctx.content, ctx.extras);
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
    const s = practiceScore(change([...state.deck], slot), panel, ctx.content, ctx.extras);
    if (s > bestScore) {
      best = slot;
      bestScore = s;
    }
  }
  return best;
}

type Rec = { picks: PickRecord[]; rests: RunSummary['rests']; shops: RunSummary['shops']; events: RunSummary['events'] };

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
      const options = selectableNodes(state);
      const nodeId = sensible ? chooseNodeSensible(state) : options[nextInt(ctx.rng, options.length)]!;
      if (getNode(state, nodeId).type === 'shop') rec.shops.visits++;
      return [{ type: 'chooseNode', nodeId }];
    }
    case 'encounter':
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
      if (!sensible) {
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
      const slots = upgradeableSlots(state);
      if (!sensible || slots.length === 0 || state.health < state.maxHealth * 0.7 || heal >= 15) {
        rec.rests.healed++;
        return [{ type: 'restHeal' }];
      }
      rec.rests.upgraded++;
      const slot = bestSlot(ctx, state, slots, (d, i) => ((d[i] = upgradeInstance(d[i]!, content)), d));
      return [{ type: 'restUpgrade', index: slot }];
    }
    case 'shop': {
      const v = shopView(state, content)!;
      if (!sensible) return [{ type: 'leaveShop' }];
      const panel = panelFor(state, content);
      const current = practiceOfCurrent(ctx, state.deck, panel);
      // The best affordable card, if it clearly helps.
      let best: { index: number; deck: DeckEntry[]; score: number } | null = null;
      for (const it of v.items) {
        if (!it.canBuy) continue;
        const r = bestInsertion(ctx, state.deck, it.cardId, panel);
        if (r.score > current + 0.5 && (!best || r.score > best.score)) best = { index: it.index, ...r };
      }
      if (best) {
        rec.shops.cardsBought++;
        rec.shops.spent += v.items[best.index]!.price;
        rec.picks.push({ offer: v.items.filter((i) => !i.bought).map((i) => i.cardId), taken: v.items[best.index]!.cardId });
        remember(ctx, best.deck, panel, best.score);
        return [{ type: 'buyCard', index: best.index }, { type: 'reorderDeck', deck: best.deck }];
      }
      if (v.removal.canBuy && state.deck.length >= 5) {
        let slot = -1;
        let score = current + 0.5;
        const seen = new Set<string>();
        state.deck.forEach((e, i) => {
          if (seen.has(instanceKey(e))) return;
          seen.add(instanceKey(e));
          const sc = practiceScore(state.deck.filter((_, j) => j !== i), panel, content, ctx.extras);
          if (sc > score) {
            slot = i;
            score = sc;
          }
        });
        if (slot >= 0) {
          rec.shops.removals++;
          rec.shops.spent += v.removal.price;
          return [{ type: 'buyRemoval', index: slot }];
        }
      }
      return [{ type: 'leaveShop' }];
    }
    case 'event': {
      const ev = currentEvent(state, content)!;
      if (ev.chosen === null) {
        const ok = ev.choices.filter((c) => c.available);
        let pick = ok[0]!.index;
        if (sensible) {
          let bestV = -Infinity;
          for (const c of ok) {
            const val = effectsValue(state, ev.event.choices[c.index]!.effects);
            if (val > bestV) {
              bestV = val;
              pick = c.index;
            }
          }
        }
        rec.events.push({ id: ev.event.id, choice: pick });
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
      return [{ type: 'nextFloor' }];
    case 'over':
      return [];
  }
}

/** Play one whole run with a bot through the real run module. */
export function playBotRun(seed: number, character: CharacterId, bot: BotName, content: Content = defaultContent): RunSummary {
  const ctx: Ctx = { content, rng: createRng(seed, BOT_STREAM + { naive: 1, sensible: 2, ordered: 3 }[bot]), bot, extras: {}, cache: null };
  const rec = {
    picks: [] as PickRecord[],
    rests: { healed: 0, upgraded: 0 },
    shops: { visits: 0, cardsBought: 0, removals: 0, spent: 0 },
    events: [] as RunSummary['events'],
  };
  let state = createRun(seed, character, content);
  for (let guard = 0; state.phase !== 'over'; guard++) {
    if (guard > 3000) throw new Error(`run ${seed}/${character}/${bot} did not end`);
    for (const action of decide(ctx, state, rec)) state = applyAction(state, action, content);
  }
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
      eventId: f.eventId,
      enemyId: f.enemyId,
      healthBefore: f.healthBefore,
      healthAfter: f.healthAfter,
      won: f.winner === 'a',
      endMs: f.endMs,
      deck: [...f.deck],
    })),
    picks: rec.picks,
    finalDeck: [...state.deck],
    gold: state.gold,
    rests: rec.rests,
    shops: rec.shops,
    events: rec.events,
  };
}

/** The seed of run `i` (0-based) in a balance batch starting at `firstSeed`. */
export function runSeed(firstSeed: number, i: number): number {
  return (firstSeed + i * 2654435761) >>> 0;
}

/** The base card id of a deck entry (for reports). */
export const cardIdOf = instanceCardId;

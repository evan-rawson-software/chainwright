// Whether a recorded deck is something a run could have had by its floor and row (DESIGN.md 6.1,
// "A recorded deck"). Pure and deterministic; everything is derived from the rules and the event
// content, never from hand-written numbers.
//
// Two checks, both for the snapshot's character, floor F and row R:
//
// 1. Events (exact where it matters). Starting bonuses, the reload and duration changes come only
//    from events. Every event choice is expanded into "profiles": what that one choice grants, with
//    each gamble at each of its outcomes and a fight's win effects included. The snapshot must be
//    explained by a multiset of profiles that sums exactly to its bonus and reload (neither can be
//    undone), whose duration changes can be spread over its changed cards (a card's change must be
//    reachable from the amounts events grant, clamping at 0.1s included; a copy made by a duplicate
//    carries its original's change), and that can be scheduled on the event nodes the run could
//    have visited before floor F, row R: one per row of rules.run.eventRows on each earlier floor
//    and on the earlier rows of floor F (row R holds the fight the snapshot was recorded at), each
//    event only where its character and floor restrictions allow, and no event met twice until every
//    event eligible on that floor has been seen (the draw rule of chooseEvent).
// 2. Cards and upgrades (generous but finite). The deck can hold no more cards, and no more upgraded
//    cards, than the opening draft and the nodes before floor F, row R could supply: one reward card
//    per fight (bosses of earlier floors included), a shop's cards and its one upgrade (shop buys are
//    limited by the most gold those rows could have paid), a rest site's upgrade, and the most an
//    eligible event choice adds or upgrades (a duplicate counts as both). Each row takes whichever
//    node type supplies most.
//
// Deliberately generous, and why:
// - Requirements that depend on the run's state (gold, health, the deck) are assumed met: a run can
//   arrange them. For the same reason an event gated on health (Iron Gate) never has to be seen
//   before others repeat.
// - Check 2 does not reserve the rows check 1 uses for events, ignores which node types the map
//   puts next to each other, and lets every row pay its best gold even where the row is a shop.
// - The order of events is free: a duration cut may come before or after an upgrade, and rises
//   after cuts, so a clamp at 0.1s may absorb part of the cuts.
// - Duplicates: a changed card may be a copy of an earlier changed card of the same card id (one
//   duplicate) with further changes on top; copies are matched in order of the size of the change.
// The search is bounded (MAX_STEPS); a snapshot that would need more work than that is refused.

import { defaultContent, getCard, type CharacterId, type Content, type DeckEntry } from '../sim';
import { instanceDurationDeltaMs, instanceCardId, isUpgraded } from '../sim';
import { eventsOf } from './events';
import type { EventEffect, RivalSnapshot } from './types';

const BONUS_KEYS = ['block', 'might', 'thorns', 'energy'] as const;
const BONUS_WORD = { block: 'Block', might: 'Might', thorns: 'Thorns', energy: 'extra energy' } as const;
type Vec4 = [number, number, number, number];

/** One duration change an event choice makes on one card (with an upgrade of that same card). */
interface Hit {
  amount: number;
  upgrade: boolean;
}

/** What one event choice (one gamble outcome) grants. */
interface Profile {
  event: string;
  bonus: Vec4;
  reloadCut: number;
  reloadRise: number;
  hits: Hit[];
  dups: number;
  cards: number;
  upgrades: number;
  gold: number;
}

interface EventInfo {
  id: string;
  /** null: any character / any floor. */
  characters: readonly string[] | null;
  floors: readonly number[] | null;
  /** Its own requirements depend on the run's state (e.g. health). */
  gated: boolean;
  profiles: Profile[];
  /** Some choice grants a bonus, reload or duration change before its fight (so a fight at the event's row could already carry it). */
  preFight: boolean;
}

interface Partial {
  p: Profile;
  groups: { amount: number; upgrade: boolean }[];
  last: number;
}

const clonePartial = (x: Partial): Partial => ({
  p: { ...x.p, bonus: [...x.p.bonus] as Vec4, hits: [...x.p.hits] },
  groups: x.groups.map((g) => ({ ...g })),
  last: x.last,
});

function walk(effects: readonly EventEffect[], start: Partial[], content: Content): Partial[] {
  let cur = start;
  for (const e of effects) {
    if (e.op === 'chance') {
      cur = cur.flatMap((x) => e.outcomes.flatMap((o) => walk(o.effects, [clonePartial(x)], content)));
      continue;
    }
    if (e.op === 'fight') {
      cur = cur.map((x) => {
        const y = clonePartial(x);
        if (e.standardRewards) {
          y.p.cards += 1;
          y.p.gold += content.rules.run.gold[e.kind === 'elite' ? 'elite' : 'combat'].max;
        }
        return y;
      });
      if (e.onWin) cur = walk(e.onWin, cur, content);
      continue;
    }
    for (const x of cur) {
      const target = (mode: string): { amount: number; upgrade: boolean } => {
        if (mode !== 'same' || x.last < 0) {
          x.groups.push({ amount: 0, upgrade: false });
          x.last = x.groups.length - 1;
        }
        return x.groups[x.last]!;
      };
      switch (e.op) {
        case 'startingBonus':
          BONUS_KEYS.forEach((k, i) => (x.p.bonus[i] = x.p.bonus[i]! + (e[k] ?? 0)));
          break;
        case 'changeReload':
          if (e.amountMs < 0) x.p.reloadCut += -e.amountMs;
          else x.p.reloadRise += e.amountMs;
          break;
        case 'changeDuration':
          target(e.mode).amount += e.amountMs;
          break;
        case 'upgradeCard':
          x.p.upgrades += e.count ?? 1;
          target(e.mode).upgrade = true;
          break;
        case 'duplicateCard':
          x.p.dups += 1;
          x.p.cards += 1;
          if (e.mode !== 'same') target(e.mode);
          break;
        case 'removeCard':
        case 'transformCard':
          target(e.mode);
          break;
        case 'addCard':
          x.p.cards += 1;
          break;
        case 'addRandomCard':
          x.p.cards += e.count ?? 1;
          break;
        case 'gainGold':
          x.p.gold += e.amount;
          break;
        default:
          break;
      }
    }
  }
  return cur;
}

const infoCache = new WeakMap<Content, EventInfo[]>();

function eventInfos(content: Content): EventInfo[] {
  const hit = infoCache.get(content);
  if (hit) return hit;
  const out = eventsOf(content).map((ev): EventInfo => {
    let characters: string[] | null = null;
    let floors: number[] | null = null;
    let gated = false;
    for (const r of ev.requires ?? []) {
      if (r.kind === 'character') characters = characters ? characters.filter((c) => r.ids.includes(c as CharacterId)) : [...r.ids];
      else if (r.kind === 'floor') floors = floors ? floors.filter((f) => r.floors.includes(f)) : [...r.floors];
      else gated = true;
    }
    const profiles = ev.choices.flatMap((c) =>
      walk(c.effects, [{ p: { event: ev.id, bonus: [0, 0, 0, 0], reloadCut: 0, reloadRise: 0, hits: [], dups: 0, cards: 0, upgrades: 0, gold: 0 }, groups: [], last: -1 }], content).map(
        (x) => ({ ...x.p, hits: x.groups.filter((g) => g.amount !== 0) }),
      ),
    );
    const preFight = ev.choices.some((c) => {
      const i = c.effects.findIndex((e) => e.op === 'fight');
      if (i < 0) return false;
      const before = walk(c.effects.slice(0, i), [{ p: { event: ev.id, bonus: [0, 0, 0, 0], reloadCut: 0, reloadRise: 0, hits: [], dups: 0, cards: 0, upgrades: 0, gold: 0 }, groups: [], last: -1 }], content);
      return before.some((x) => relevant({ ...x.p, hits: x.groups.filter((g) => g.amount !== 0) }));
    });
    return { id: ev.id, characters, floors, gated, profiles, preFight };
  });
  infoCache.set(content, out);
  return out;
}

const eligibleOn = (e: EventInfo, c: string, f: number): boolean =>
  (e.characters === null || e.characters.includes(c)) && (e.floors === null || e.floors.includes(f));

const relevant = (p: Profile): boolean =>
  p.bonus.some((v) => v !== 0) || p.reloadCut > 0 || p.reloadRise > 0 || p.hits.length > 0 || p.dups > 0;

// ---------------------------------------------------------------------------
// The budget of a depth: event slots per floor, and the most cards and upgrades
// ---------------------------------------------------------------------------

export interface DepthBudget {
  /** Event nodes the run could have entered on each floor before the snapshot (index floor - 1). */
  eventSlots: number[];
  /** The most cards, and the most upgraded cards, the deck could hold there (at most the deck-size cap). */
  maxCards: number;
  maxUpgraded: number;
}

const budgetCache = new WeakMap<Content, Map<string, DepthBudget>>();

/** The budget of a character at a floor and row (see the file comment, check 2). */
export function depthBudget(characterId: string, floor: number, row: number, content: Content = defaultContent): DepthBudget {
  let m = budgetCache.get(content);
  if (!m) budgetCache.set(content, (m = new Map()));
  const key = `${characterId}|${floor}|${row}`;
  const hit = m.get(key);
  if (hit) return hit;
  const r = content.rules.run;
  const infos = eventInfos(content);
  const inRange = (x: number, rr: { from: number; to: number }) => x >= rr.from && x <= rr.to;
  const eventSlots: number[] = [];
  let gold = r.startingGold;
  // Per row: [cards without a shop, upgrades without a shop, whether a shop may stand there].
  const rows: { cards: number; ups: number; shop: boolean }[] = [];
  for (let f = 1; f <= floor; f++) {
    const last = f < floor ? r.rows + 1 : row - 1;
    let slots = 0;
    const evs = infos.filter((e) => eligibleOn(e, characterId, f));
    const evCards = Math.max(0, ...evs.flatMap((e) => e.profiles.map((p) => p.cards)));
    const evUps = Math.max(0, ...evs.flatMap((e) => e.profiles.map((p) => p.upgrades + p.dups)));
    const evGold = Math.max(0, ...evs.flatMap((e) => e.profiles.map((p) => p.gold)));
    for (let y = 1; y <= last; y++) {
      if (y === r.rows + 1) {
        rows.push({ cards: 1, ups: 0, shop: false }); // the boss
        gold += r.gold.boss.max;
        continue;
      }
      if (y === 1) {
        rows.push({ cards: 1, ups: 0, shop: false });
        gold += r.gold.combat.max;
        continue;
      }
      if (y === r.rows) {
        rows.push({ cards: 0, ups: 1, shop: false }); // all rest sites
        continue;
      }
      const event = inRange(y, r.eventRows);
      if (event) slots++;
      const bigFight = inRange(y, r.eliteRows) || inRange(y, r.rivals.rows);
      rows.push({
        cards: Math.max(1, event ? evCards : 0),
        ups: Math.max(inRange(y, r.restRows) ? 1 : 0, event ? evUps : 0),
        shop: inRange(y, r.shopRows),
      });
      gold += Math.max(bigFight ? r.gold.elite.max : r.gold.combat.max, event ? evGold : 0);
    }
    // A fight inside an event at the snapshot's own row could carry what that event granted first
    // (no bundled event does that; generous if one ever does).
    if (f === floor && inRange(row, r.eventRows) && infos.some((e) => e.preFight && eligibleOn(e, characterId, f))) slots++;
    eventSlots.push(slots);
  }
  const prices = r.shop.prices;
  const cheapest = Math.max(1, Math.min(prices.common, prices.uncommon, prices.rare));
  const perShop = r.shop.characterCards + r.shop.neutralCards;
  const best = (gain: (x: (typeof rows)[number]) => number, shopGain: number, shopBudget: number): number => {
    const base = rows.reduce((t, x) => t + gain(x), 0);
    // Turning a row into a shop gives up its own best and adds shopGain (within the gold budget).
    const losses = rows.filter((x) => x.shop).map(gain).sort((a, b) => a - b);
    let top = base;
    let lost = 0;
    losses.forEach((l, i) => {
      lost += l;
      top = Math.max(top, base - lost + Math.min(shopGain * (i + 1), shopBudget));
    });
    return top;
  };
  const cap = r.rivals.deckSize.max;
  const maxCards = Math.min(cap, content.rules.draft.openingPicks + best((x) => x.cards, perShop, Math.floor(gold / cheapest)));
  const maxUpgraded = Math.min(maxCards, best((x) => x.ups, 1, Math.floor(gold / Math.max(1, r.shop.upgradePrice))));
  const out = { eventSlots, maxCards, maxUpgraded };
  m.set(key, out);
  return out;
}

// ---------------------------------------------------------------------------
// Check 1: explaining bonuses, reload and duration changes by events
// ---------------------------------------------------------------------------

/** The most search steps one check may take; past it the snapshot is refused as unexplained. */
const MAX_STEPS = 400_000;

class Budget {
  steps = 0;
  tick(): void {
    if (++this.steps > MAX_STEPS) throw new TooComplex();
  }
}
class TooComplex extends Error {}

interface Target {
  characterId: string;
  floor: number;
  row: number;
  bonus: Vec4;
  reloadMs: number;
  /** Changed cards: their base and upgraded durations, whether upgraded, and the stored change. */
  changed: { cardId: string; upgraded: boolean; s: number; d0: number; d1: number }[];
}

/** Whether a card reaches stored change `s` from `start` with these hits (amounts), clamping at the minimum duration. */
function reaches(card: Target['changed'][number], start: number, amounts: readonly number[], minMs: number): boolean {
  const total = start + amounts.reduce((t, a) => t + a, 0);
  if (total === card.s) return true;
  const cuts = amounts.filter((a) => a < 0).reduce((t, a) => t - a, 0);
  if (cuts === 0 || card.s < total) return false;
  // Cuts first, rises after: the lowest point is the shortest version's duration with every cut.
  const dmin = Math.min(card.d0, card.upgraded ? card.d1 : card.d0) + start;
  const absorbable = Math.max(0, minMs - (dmin - cuts));
  return card.s <= total + absorbable;
}

interface HitType {
  amount: number;
  upgrade: boolean;
}

/** Usage of each hit type (and duplicates) that explains every changed card; Pareto-minimal list, or [] when none. */
function durationUsages(t: Target, types: HitType[], slots: number, minMs: number, bud: Budget): number[][] {
  const n = types.length;
  // Options per card: vectors of hits per type (+ one more entry: duplicates used).
  const cards = [...t.changed].sort((a, b) => Math.abs(a.s) - Math.abs(b.s) || a.s - b.s);
  const vectors: number[][] = [];
  const rec = (i: number, v: number[], left: number): void => {
    bud.tick();
    if (i === n) {
      vectors.push([...v]);
      return;
    }
    const maxHere = types[i]!.upgrade ? Math.min(1, left) : left;
    for (let k = 0; k <= maxHere; k++) {
      v[i] = k;
      rec(i + 1, v, left - k);
    }
    v[i] = 0;
  };
  rec(0, Array(n).fill(0), Math.min(slots, 24));
  const amountsOf = (v: number[]) => v.flatMap((k, i) => Array<number>(k).fill(types[i]!.amount));
  const upgradeHits = (v: number[]) => v.reduce((tt, k, i) => tt + (types[i]!.upgrade ? k : 0), 0);
  const minimal = (opts: number[][]): number[][] =>
    opts.filter((a) => !opts.some((b) => b !== a && b.every((x, i) => x <= a[i]!) && b.some((x, i) => x < a[i]!)));
  const optionsFor = (ci: number): number[][] => {
    const card = cards[ci]!;
    const out: number[][] = [];
    for (const v of vectors) {
      if (upgradeHits(v) > (card.upgraded ? 1 : 0)) continue;
      if (reaches(card, 0, amountsOf(v), minMs)) out.push([...v, 0]);
      // A copy of an earlier changed card of the same id, then these hits.
      for (let j = 0; j < ci; j++) {
        const o = cards[j]!;
        if (o.cardId !== card.cardId || (o.upgraded && !card.upgraded)) continue;
        if (upgradeHits(v) > 0 && o.upgraded) continue;
        if (reaches(card, o.s, amountsOf(v), minMs)) out.push([...v, 1]);
      }
    }
    return minimal(out);
  };
  let states: number[][] = [Array(n + 1).fill(0)];
  for (let ci = 0; ci < cards.length; ci++) {
    const opts = optionsFor(ci);
    if (opts.length === 0) return [];
    const next = new Map<string, number[]>();
    for (const st of states) {
      for (const o of opts) {
        bud.tick();
        const u = st.map((x, i) => x + o[i]!);
        if (u.reduce((a, b) => a + b, 0) > slots) continue;
        next.set(u.join(','), u);
      }
    }
    states = minimal([...next.values()]);
    if (states.length === 0) return [];
  }
  return states;
}

/**
 * Whether events met k[e] times each (for these useful events) fit the run's event nodes: per floor,
 * distinct events until every event eligible there (not gated on the run's state) has been seen,
 * then any eligible event, repeats included.
 */
function schedulable(c: string, slots: number[], need: Map<string, number>, infos: EventInfo[], bud: Budget): boolean {
  const useful = [...need.keys()].map((id) => infos.find((e) => e.id === id)!);
  const others = infos.filter((e) => !need.has(e.id) && slots.some((_, i) => eligibleOn(e, c, i + 1)));
  // Interchangeable fillers: same floors and gating.
  const classes = new Map<string, { floors: boolean[]; gated: boolean; size: number }>();
  for (const e of others) {
    const floors = slots.map((_, i) => eligibleOn(e, c, i + 1));
    const key = `${floors.join()}|${e.gated}`;
    const cl = classes.get(key) ?? { floors, gated: e.gated, size: 0 };
    cl.size++;
    classes.set(key, cl);
  }
  const cls = [...classes.values()];
  const memo = new Set<string>();
  const go = (f: number, seen: number, clsSeen: number[], needs: number[]): boolean => {
    bud.tick();
    if (needs.every((x) => x === 0)) return true;
    if (f > slots.length) return false;
    const key = `${f}|${seen}|${clsSeen.join()}|${needs.join()}`;
    if (memo.has(key)) return false;
    memo.add(key);
    const s = slots[f - 1]!;
    const elig = useful.map((e) => eligibleOn(e, c, f));
    const usefulUnseen = useful.map((_, i) => elig[i]! && !(seen & (1 << i)));
    const clsElig = cls.map((k) => k.floors[f - 1]!);
    const clsUnseen = cls.map((k, i) => (clsElig[i] ? k.size - clsSeen[i]! : 0));
    const exhaust =
      useful.reduce((t, e, i) => t + (usefulUnseen[i] && !e.gated ? 1 : 0), 0) + cls.reduce((t, k, i) => t + (k.gated ? 0 : clsUnseen[i]!), 0);
    // Option B: see every eligible event, then repeat freely.
    if (s >= exhaust) {
      const n2 = [...needs];
      let seen2 = seen;
      useful.forEach((e, i) => {
        if (usefulUnseen[i] && !e.gated) {
          seen2 |= 1 << i;
          if (n2[i]! > 0) n2[i]!--;
        }
      });
      const cs2 = clsSeen.map((x, i) => (clsElig[i] && !cls[i]!.gated ? cls[i]!.size : x));
      const free = s - exhaust;
      const idx = useful.map((_, i) => i).filter((i) => elig[i] && n2[i]! > 0);
      const spread = (j: number, left: number, n3: number[]): boolean => {
        bud.tick();
        if (j === idx.length || left === 0) return go(f + 1, seen2, cs2, n3);
        const i = idx[j]!;
        for (let k = Math.min(left, n3[i]!); k >= 0; k--) {
          const n4 = [...n3];
          n4[i] = n4[i]! - k;
          if (spread(j + 1, left - k, n4)) return true;
        }
        return false;
      };
      if (spread(0, free, n2)) return true;
    }
    // Option A: s distinct unseen events (some useful, the rest fillers by class).
    const cand = useful.map((_, i) => i).filter((i) => usefulUnseen[i]);
    for (let mask = 0; mask < 1 << cand.length; mask++) {
      const picked = cand.filter((_, j) => mask & (1 << j));
      if (picked.length > s) continue;
      const fill = s - picked.length;
      if (fill > clsUnseen.reduce((a, b) => a + b, 0)) continue;
      const n2 = [...needs];
      let seen2 = seen;
      for (const i of picked) {
        seen2 |= 1 << i;
        if (n2[i]! > 0) n2[i]!--;
      }
      const dist = (j: number, left: number, cs: number[]): boolean => {
        bud.tick();
        if (j === cls.length) return left === 0 && go(f + 1, seen2, cs, n2);
        for (let k = Math.min(left, clsUnseen[j]!); k >= 0; k--) {
          const cs2 = [...cs];
          cs2[j] = cs2[j]! + k;
          if (dist(j + 1, left - k, cs2)) return true;
        }
        return false;
      };
      if (dist(0, fill, clsSeen)) return true;
    }
    return false;
  };
  return go(1, 0, cls.map(() => 0), useful.map((e) => need.get(e.id)!));
}

/** Whether the snapshot's bonus, reload and duration changes can be explained together (check 1). */
function explainable(t: Target, slots: number[], content: Content, bud: Budget): boolean {
  const rules = content.rules;
  const infos = eventInfos(content);
  const total = slots.reduce((a, b) => a + b, 0);
  const usable = infos.filter((e) => slots.some((s, i) => s > 0 && eligibleOn(e, t.characterId, i + 1)));
  const profiles = usable.flatMap((e) => e.profiles.filter(relevant));
  if (t.changed.length > total) return false;
  const types: HitType[] = [];
  for (const p of profiles) for (const h of p.hits) if (!types.some((x) => x.amount === h.amount && x.upgrade === h.upgrade)) types.push({ ...h });
  const usages = t.changed.length ? durationUsages(t, types, total, rules.minDurationMs, bud) : [Array(types.length + 1).fill(0)];
  if (usages.length === 0) return false;
  const base = rules.reloadMs;
  const reloadOk = (cut: number, rise: number): boolean => {
    if (rise === 0) return t.reloadMs === Math.max(rules.minReloadMs, base - cut);
    return t.reloadMs >= Math.max(rules.minReloadMs, base - cut + rise) && t.reloadMs <= Math.max(rules.minReloadMs, base - cut) + rise;
  };
  // Choose how often each relevant profile is taken.
  const counts = Array<number>(profiles.length).fill(0);
  const tried = new Set<string>();
  const check = (): boolean => {
    const bonus = [0, 0, 0, 0];
    let cut = 0;
    let rise = 0;
    const hits = Array<number>(types.length).fill(0);
    let dups = 0;
    const need = new Map<string, number>();
    profiles.forEach((p, i) => {
      const k = counts[i]!;
      if (!k) return;
      p.bonus.forEach((v, j) => (bonus[j]! += v * k));
      cut += p.reloadCut * k;
      rise += p.reloadRise * k;
      for (const h of p.hits) hits[types.findIndex((x) => x.amount === h.amount && x.upgrade === h.upgrade)]! += k;
      dups += p.dups * k;
      need.set(p.event, (need.get(p.event) ?? 0) + k);
    });
    if (!bonus.every((v, j) => v === t.bonus[j])) return false;
    if (!reloadOk(cut, rise)) return false;
    if (!usages.some((u) => u.every((x, i) => (i < types.length ? hits[i]! >= x : dups >= x)))) return false;
    const key = [...need.entries()].sort().join(';');
    if (tried.has(key)) return false;
    tried.add(key);
    return need.size === 0 || schedulable(t.characterId, slots, need, infos, bud);
  };
  // How often each profile could usefully be taken: no more than its bonus allows (bonuses are
  // exact), and no more than its reload cut, duration hits or duplicates could be needed.
  const anyRise = profiles.some((p) => p.reloadRise > 0);
  const needCut = base - Math.max(t.reloadMs, rules.minReloadMs);
  const maxHitNeed = types.map((_, i) => Math.max(0, ...usages.map((u) => u[i]!)));
  const maxDupNeed = Math.max(0, ...usages.map((u) => u[types.length]!));
  const upper = profiles.map((p) => {
    let lim = total;
    let useful = 0;
    p.bonus.forEach((g, j) => {
      if (g > 0) lim = Math.min(lim, Math.floor(t.bonus[j]! / g));
    });
    if (p.bonus.some((g) => g > 0)) useful = lim;
    if (p.reloadCut > 0) useful = Math.max(useful, anyRise ? total : Math.floor((Math.max(0, needCut) + p.reloadCut - 1) / p.reloadCut));
    if (p.reloadRise > 0) useful = total;
    for (const h of p.hits) useful = Math.max(useful, maxHitNeed[types.findIndex((x) => x.amount === h.amount && x.upgrade === h.upgrade)]!);
    if (p.dups > 0) useful = Math.max(useful, maxDupNeed);
    return Math.min(lim, useful);
  });
  const rec = (i: number, left: number): boolean => {
    bud.tick();
    if (i === profiles.length) return check();
    for (let k = 0; k <= Math.min(left, upper[i]!); k++) {
      counts[i] = k;
      if (rec(i + 1, left - k)) return true;
    }
    counts[i] = 0;
    return false;
  };
  return rec(0, total);
}

// ---------------------------------------------------------------------------
// The check, with reasons in plain words
// ---------------------------------------------------------------------------

const resultCache = new WeakMap<Content, Map<string, string | null>>();
const CACHE_CAP = 20_000;

function secondsText(ms: number): string {
  const sign = ms < 0 ? '-' : '+';
  const a = Math.abs(ms);
  return `${sign}${Math.floor(a / 1000)}.${Math.floor((a % 1000) / 100)}s`;
}

function charName(c: string, content: Content): string {
  return content.characterById.get(c as CharacterId)?.name ?? c;
}

/**
 * Why a structurally valid snapshot could not have come from a run by its floor and row, in plain
 * words about "it" (e.g. "it has Might 3, more than Kessa's events could grant by floor 1, row 4"),
 * or null when it could. Expects a snapshot already checked for shape, cards and pools.
 */
export function depthProblem(s: RivalSnapshot, content: Content = defaultContent): string | null {
  let cache = resultCache.get(content);
  if (!cache) resultCache.set(content, (cache = new Map()));
  const changed = s.deck
    .filter((e) => instanceDurationDeltaMs(e) !== 0)
    .map((e: DeckEntry) => {
      const card = getCard(instanceCardId(e), content);
      return { cardId: card.id, upgraded: isUpgraded(e), s: instanceDurationDeltaMs(e), d0: card.durationMs, d1: card.upgrade?.durationMs ?? card.durationMs };
    });
  const key = [
    s.characterId,
    s.floor,
    s.row,
    s.deck.length,
    s.deck.filter((e) => isUpgraded(e)).length,
    s.reloadMs,
    BONUS_KEYS.map((k) => s.bonus[k] ?? 0).join('/'),
    changed.map((c) => `${c.cardId}${c.upgraded ? '+' : ''}${c.s}`).sort().join(','),
  ].join('|');
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const out = computeProblem(s, changed, content);
  if (cache.size >= CACHE_CAP) cache.clear();
  cache.set(key, out);
  return out;
}

function computeProblem(s: RivalSnapshot, changed: Target['changed'], content: Content): string | null {
  const where = `by floor ${s.floor}, row ${s.row}`;
  const who = charName(s.characterId, content);
  const b = depthBudget(s.characterId, s.floor, s.row, content);
  if (s.deck.length > b.maxCards) return `it has ${s.deck.length} cards, but a run can have at most ${b.maxCards} ${where}`;
  const ups = s.deck.filter((e) => isUpgraded(e)).length;
  if (ups > b.maxUpgraded) return `${ups} of its cards are upgraded, but a run can have at most ${b.maxUpgraded} upgraded cards ${where}`;

  const bonus = BONUS_KEYS.map((k) => s.bonus[k] ?? 0) as Vec4;
  const base: Target = { characterId: s.characterId, floor: s.floor, row: s.row, bonus: [0, 0, 0, 0], reloadMs: content.rules.reloadMs, changed: [] };
  const run = (t: Target): boolean | 'complex' => {
    try {
      return explainable(t, b.eventSlots, content, new Budget());
    } catch (e) {
      if (e instanceof TooComplex) return 'complex';
      throw e;
    }
  };
  // One part at a time first, for a precise reason.
  const infos = eventInfos(content);
  for (let i = 0; i < 4; i++) {
    if (!bonus[i]) continue;
    const k = BONUS_KEYS[i]!;
    const grants = infos.some((e) => b.eventSlots.some((n, f) => n > 0 && eligibleOn(e, s.characterId, f + 1)) && e.profiles.some((p) => p.bonus[i]! > 0));
    if (!grants) return `it starts with ${BONUS_WORD[k]} ${bonus[i]}, but no event ${who} can meet ${where} grants ${BONUS_WORD[k]}`;
    const one: Vec4 = [0, 0, 0, 0];
    one[i] = bonus[i]!;
    const r = run({ ...base, bonus: one });
    if (r !== true) return `it starts with ${BONUS_WORD[k]} ${bonus[i]}, more than ${who}'s events could grant ${where}`;
  }
  if (s.reloadMs !== content.rules.reloadMs && run({ ...base, reloadMs: s.reloadMs }) !== true) {
    return `its reload of ${secondsText(s.reloadMs).slice(1)} is not one ${who}'s events could give ${where}`;
  }
  for (const c of changed) {
    if (run({ ...base, changed: [c] }) !== true) {
      return `${getCard(c.cardId, content).name}${c.upgraded ? '+' : ''} has a duration change of ${secondsText(c.s)}, which ${who}'s events could not make ${where}`;
    }
  }
  if (changed.length > 1 && run({ ...base, changed }) !== true) {
    return `${changed.length} of its cards have changed durations, more than ${who}'s events could change ${where}`;
  }
  const all = run({ ...base, bonus, reloadMs: s.reloadMs, changed });
  if (all === 'complex') return 'it is too unusual to check, so it is refused';
  if (!all) return `its starting bonus, reload and duration changes together need more events than ${who} could meet ${where}`;
  return null;
}

// ---------------------------------------------------------------------------
// Limits for screens, reports and tests
// ---------------------------------------------------------------------------

/** What a character could have at a floor and row, each part taken alone (the parts compete for the same events). */
export interface DepthLimits {
  /** Event nodes the run could have entered before it. */
  eventVisits: number;
  maxCards: number;
  maxUpgraded: number;
  /** The highest of each starting bonus field alone (0: no event grants it by then). */
  maxBonus: Record<(typeof BONUS_KEYS)[number], number>;
  /** The shortest reload alone. */
  minReloadMs: number;
  /** The largest cut and rise of one card's duration alone, for a card of 3000ms. */
  durationDeltaMs: { min: number; max: number };
}

/** The limits of one depth (see DepthLimits). */
export function depthLimits(characterId: string, floor: number, row: number, content: Content = defaultContent): DepthLimits {
  const b = depthBudget(characterId, floor, row, content);
  const rules = content.rules;
  const base: Target = { characterId, floor, row, bonus: [0, 0, 0, 0], reloadMs: rules.reloadMs, changed: [] };
  const ok = (t: Target): boolean => {
    try {
      return explainable(t, b.eventSlots, content, new Budget());
    } catch {
      return false;
    }
  };
  const maxBonus = { block: 0, might: 0, thorns: 0, energy: 0 };
  const visits = b.eventSlots.reduce((x, y) => x + y, 0);
  const infos = eventInfos(content);
  BONUS_KEYS.forEach((k, i) => {
    // Grants come in steps (Thorns 2 at a time), so try every value up to the most the visits could add.
    const top = Math.min(rules.statCap, visits * Math.max(0, ...infos.flatMap((e) => e.profiles.map((p) => p.bonus[i]!))));
    for (let v = 1; v <= top; v++) {
      const one: Vec4 = [0, 0, 0, 0];
      one[i] = v;
      if (ok({ ...base, bonus: one })) maxBonus[k] = v;
    }
  });
  let minReloadMs = rules.reloadMs;
  for (let r = rules.reloadMs - rules.durationStepMs; r >= rules.minReloadMs; r -= rules.durationStepMs) if (ok({ ...base, reloadMs: r })) minReloadMs = r;
  const card = { cardId: 'probe', upgraded: false, s: 0, d0: 3000, d1: 3000 };
  let lo = 0;
  let hi = 0;
  for (let d = -rules.durationStepMs; d > 100 - 3000; d -= rules.durationStepMs) if (ok({ ...base, changed: [{ ...card, s: d }] })) lo = d;
  for (let d = rules.durationStepMs; d <= 30_000; d += rules.durationStepMs) if (ok({ ...base, changed: [{ ...card, s: d }] })) hi = d;
  return { eventVisits: visits, maxCards: b.maxCards, maxUpgraded: b.maxUpgraded, maxBonus, minReloadMs, durationDeltaMs: { min: lo, max: hi } };
}

/** The largest reload increase one event choice makes (0 in the bundled content). */
export function maxReloadRise(content: Content = defaultContent): number {
  return Math.max(0, ...eventInfos(content).flatMap((e) => e.profiles.map((p) => p.reloadRise)));
}

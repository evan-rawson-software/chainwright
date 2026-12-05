// DESIGN.md 5.2 (Stage 3): gold, shops, rest-site upgrades, events (every effect and requirement of
// content/events.json), permanent player effects, and floors.
import { describe, expect, it } from 'vitest';
import eventsJson from '../../content/events.json';
import {
  defaultContent,
  forecastPass,
  getCard,
  getEnemy,
  instanceKey,
  loadContent,
  resolveCard,
  stateAt,
  upgradeInstance,
  type CharacterId,
  type Content,
  type DeckEntry,
} from '../../src/sim';
import {
  applyAction,
  battleOf,
  bossForFloor,
  bossOf,
  cardPrice,
  choiceStatus,
  chooseEvent,
  createRun,
  currentBattle,
  currentEvent,
  currentFight,
  currentNode,
  deckFizzles,
  defaultEvents,
  deserializeRun,
  enemiesOnFloor,
  eventsOf,
  fightGoldFor,
  firstPassFizzles,
  getEvent,
  getNode,
  nextFloorInfo,
  pendingCardChoice,
  pendingCardOffer,
  playerExtras,
  removalPrice,
  restHealAmount as restHealAmountOf,
  RunError,
  selectableNodes,
  serializeRun,
  shopStockFor,
  shopView,
  tryApplyAction,
  upgradePreview,
  upgradePrice,
  upgradeableSlots,
  validateEvents,
  withEvents,
  type EventDef,
  type EventEffect,
  type MapNode,
  type RunAction,
  type RunState,
} from '../../src/run';
import { advanceTo, multiFloor, nextAction, playRun, STRONG, WEAK, withEnemies, type PathChooser } from './helpers';

const expectReject = (s: RunState, a: RunAction, msg: RegExp, content: Content = defaultContent): void => {
  const r = tryApplyAction(s, a, content);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.error).toMatch(msg);
  expect(() => applyAction(s, a, content)).toThrow(RunError);
};
const roundTrip = (s: RunState, content: Content): RunState => {
  const r = deserializeRun(serializeRun(s), content);
  if (!r.ok) throw new Error(r.error);
  return r.state;
};
const prefer =
  (type: MapNode['type']): PathChooser =>
  (_s, o) =>
    o.find((n) => n.type === type) ?? o[0]!;

/** A seed whose map has a node of `type` in row 2 with a row 1 parent. */
function seedWithRow2(type: MapNode['type'], content: Content, from = 0): { seed: number; parent: string; node: string } {
  for (let seed = from; seed < from + 5000; seed++) {
    const map = createRun(seed, 'kessa', content).map;
    const target = map.nodes.find((n) => n.row === 2 && n.type === type);
    if (!target) continue;
    const parent = map.nodes.find((n) => n.row === 1 && n.next.includes(target.id))!;
    return { seed, parent: parent.id, node: target.id };
  }
  throw new Error(`no seed with a row 2 ${type}`);
}

/**
 * A run standing at an event node (row 2) whose only event is `ev` (its own requirements dropped so
 * it is always drawn), after one won fight; health, gold and deck can be set.
 */
function atEvent(
  ev: EventDef,
  opts: { character?: CharacterId; gold?: number; health?: number; deck?: DeckEntry[]; content?: Content; seed?: number } = {},
): { s: RunState; content: Content } {
  const { requires: _r, ...free } = ev;
  const content = withEvents(opts.content ?? WEAK, { events: [free] });
  const { seed, parent, node } = seedWithRow2('event', content, opts.seed ?? 0);
  let s = advanceTo(createRun(seed, opts.character ?? 'kessa', content), 'map', content);
  for (const a of [
    { type: 'chooseNode', nodeId: parent },
    { type: 'startFight' },
    { type: 'finishFight' },
    { type: 'skipReward' },
  ] as RunAction[]) s = applyAction(s, a, content);
  s = {
    ...s,
    gold: opts.gold ?? s.gold,
    health: opts.health ?? s.health,
    deck: opts.deck ?? s.deck,
  };
  s = applyAction(s, { type: 'chooseNode', nodeId: node }, content);
  expect(s.phase).toBe('event');
  expect(s.event!.eventId).toBe(ev.id);
  return { s, content };
}

const ev = (id: string, choices: EventDef['choices'], extra: Partial<EventDef> = {}): EventDef => ({ id, name: id, text: 'A test scene.', choices, ...extra });
const choice = (effects: EventEffect[], extra: Partial<EventDef['choices'][number]> = {}) => ({
  label: 'Do it',
  summary: 'Does it.',
  effects,
  outcome: 'It is done.',
  ...extra,
});
const nothing = choice([], { label: 'Leave', summary: 'Nothing happens.' });
const choose = (s: RunState, index: number, content: Content) => applyAction(s, { type: 'chooseEventOption', index }, content);

// ---------------------------------------------------------------------------

describe('gold (DESIGN.md 5.2)', () => {
  it('starts at 0; a won fight pays an amount fixed by the seed and the node, within the kind’s range', () => {
    const s0 = createRun(3, 'kessa');
    expect(s0.gold).toBe(0);
    let s = advanceTo(s0, 'fight', WEAK);
    const f = s.history[0]!;
    const node = getNode(s, f.nodeId);
    expect(f.gold).toBe(fightGoldFor(3, node, 'combat'));
    s = applyAction(s, { type: 'finishFight' }, WEAK);
    expect(s.gold).toBe(f.gold);
    expect(s.reward!.gold).toBe(f.gold);
    for (let seed = 0; seed < 300; seed++) {
      for (const n of createRun(seed, 'orrin').map.nodes) {
        const c = fightGoldFor(seed, n, 'combat');
        const e = fightGoldFor(seed, n, 'elite');
        expect(c).toBeGreaterThanOrEqual(15);
        expect(c).toBeLessThanOrEqual(25);
        expect(e).toBeGreaterThanOrEqual(35);
        expect(e).toBeLessThanOrEqual(45);
        expect(fightGoldFor(seed, n, 'boss')).toBe(80);
      }
    }
  });

  it('accumulates over a run; the boss pays 80; a loss pays nothing', () => {
    const { state } = playRun(21, 'kessa', WEAK);
    const fromFights = state.history.reduce((t, f) => t + (f.winner === 'a' ? f.gold : 0), 0);
    expect(state.history.at(-1)!).toMatchObject({ nodeType: 'boss', gold: 80 });
    expect(state.gold).toBeGreaterThan(0);
    // The scripted player only buys nothing and takes first event choices; gold from events may add or subtract.
    expect(Math.abs(state.gold - fromFights)).toBeLessThanOrEqual(400);
    const lost = playRun(21, 'kessa', STRONG).state;
    expect(lost.gold).toBe(0);
  });
});

describe('shops (DESIGN.md 5.2)', () => {
  const content = WEAK;
  const atShop = (gold: number, seedFrom = 0): RunState => {
    const { seed, parent, node } = seedWithRow2('combat', content, seedFrom);
    void parent;
    void node;
    let s = advanceTo(createRun(seed, 'nettle', content), 'map', content);
    s = advanceTo(s, 'shop', content, { path: prefer('shop') });
    return { ...s, gold: gold };
  };

  it('stocks 3 character and 2 neutral cards, distinct, priced by rarity, fixed by the seed and the node', () => {
    for (let seed = 0; seed < 200; seed++) {
      const map = createRun(seed, 'nettle').map;
      for (const n of map.nodes.filter((x) => x.type === 'shop')) {
        const stock = shopStockFor(seed, 'nettle', n);
        expect(stock).toEqual(shopStockFor(seed, 'nettle', n));
        expect(stock).toHaveLength(5);
        expect(new Set(stock.map((i) => i.cardId)).size).toBe(5);
        expect(stock.slice(0, 3).every((i) => getCard(i.cardId).owner === 'nettle')).toBe(true);
        expect(stock.slice(3).every((i) => getCard(i.cardId).owner === 'neutral')).toBe(true);
        for (const i of stock) {
          expect(i.price).toBe({ common: 40, uncommon: 70, rare: 120 }[getCard(i.cardId).rarity]);
          expect(i.price).toBe(cardPrice(i.cardId));
          expect(i.bought).toBe(false);
        }
      }
    }
    expect(() => shopStockFor(1, 'nettle', { id: 'r1l0', floor: 1, row: 1, lane: 0, type: 'combat', next: [] })).toThrow(RunError);
  });

  it('rarity odds are about 60 / 30 / 10', () => {
    const count = { common: 0, uncommon: 0, rare: 0 };
    for (let seed = 0; seed < 2000; seed++) {
      for (const i of shopStockFor(seed, 'kessa', { id: 'r4l1', floor: 1, row: 4, lane: 1, type: 'shop', next: [] })) count[getCard(i.cardId).rarity]++;
    }
    const total = count.common + count.uncommon + count.rare;
    // Distinct cards within a pool push the rarer buckets up a little.
    expect(count.common / total).toBeGreaterThan(0.5);
    expect(count.common / total).toBeLessThan(0.65);
    expect(count.rare / total).toBeGreaterThan(0.07);
    expect(count.rare / total).toBeLessThan(0.16);
  });

  it('buying a card: once each, to the end of the deck, only when affordable; the view says why not', () => {
    const s = atShop(100);
    expect(s.phase).toBe('shop');
    const v = shopView(s)!;
    expect(v.gold).toBe(100);
    const cheap = v.items.find((i) => i.price <= 100)!;
    const dear = v.items.find((i) => i.price > 100);
    const next = applyAction(s, { type: 'buyCard', index: cheap.index }, content);
    expect(next.deck).toEqual([...s.deck, cheap.cardId]);
    expect(next.gold).toBe(100 - cheap.price);
    expect(next.shop!.items[cheap.index]!.bought).toBe(true);
    expect(shopView(next)!.items[cheap.index]).toMatchObject({ bought: true, canBuy: false, reason: 'Already bought' });
    expectReject(next, { type: 'buyCard', index: cheap.index }, /Already bought/, content);
    if (dear) {
      expect(v.items[dear.index]).toMatchObject({ canBuy: false, reason: `Needs ${dear.price} gold (you have 100)` });
      expectReject(s, { type: 'buyCard', index: dear.index }, /Needs/, content);
    }
    expectReject(s, { type: 'buyCard', index: 5 }, /index/, content);
    expect(shopView(createRun(1, 'kessa'))).toBeNull();
  });

  it('card removal: once per visit, 60 then 20 more each time in the run, never the last card', () => {
    let s = atShop(500);
    expect(removalPrice(s)).toBe(60);
    expect(shopView(s)!.removal).toMatchObject({ price: 60, canBuy: true, reason: null, bought: false });
    const next = applyAction(s, { type: 'buyRemoval', index: 1 }, content);
    expect(next.deck).toEqual(s.deck.filter((_, i) => i !== 1));
    expect(next.gold).toBe(440);
    expect(next.removalsBought).toBe(1);
    expect(shopView(next)!.removal).toMatchObject({ price: 80, bought: true, canBuy: false, reason: 'Already bought on this visit' });
    expectReject(next, { type: 'buyRemoval', index: 0 }, /not available/, content);
    // Not enough gold, or a one-card deck.
    expect(shopView({ ...s, gold: 59 })!.removal.reason).toBe('Needs 60 gold (you have 59)');
    const one = { ...s, deck: ['strike'] };
    expect(shopView(one)!.removal.canBuy).toBe(false);
    expectReject(one, { type: 'buyRemoval', index: 0 }, /never be empty/, content);
    // Leaving goes back to the map; the next shop charges 80.
    s = applyAction(next, { type: 'leaveShop' }, content);
    expect(s).toMatchObject({ phase: 'map', shop: null });
    expect(removalPrice(s)).toBe(80);
    expectReject(s, { type: 'leaveShop' }, /"shop" phase/, content);
  });

  it('card upgrade (Part B): 80 gold, once per visit, only a card not yet upgraded; the view says why not', () => {
    const s = atShop(500);
    expect(upgradePrice()).toBe(80);
    expect(shopView(s)!.upgrade).toMatchObject({ price: 80, canBuy: true, reason: null, bought: false });
    const slot = upgradeableSlots(s)[0]!;
    const next = applyAction(s, { type: 'buyUpgrade', index: slot }, content);
    expect(next.deck[slot]).toEqual(upgradeInstance(s.deck[slot]!));
    expect(next.deck.filter((_, i) => i !== slot)).toEqual(s.deck.filter((_, i) => i !== slot));
    expect(next.gold).toBe(420);
    expect(next.phase).toBe('shop');
    expect(shopView(next)!.upgrade).toMatchObject({ price: 80, bought: true, canBuy: false, reason: 'Already bought on this visit' });
    expectReject(next, { type: 'buyUpgrade', index: 0 }, /not available/, content);
    // It does not use up the visit's removal, and the removal does not use it up.
    expect(shopView(next)!.removal.canBuy).toBe(true);
    const removed = applyAction(s, { type: 'buyRemoval', index: 0 }, content);
    expect(shopView(removed)!.upgrade.canBuy).toBe(true);
    // An upgraded card cannot be chosen; a deck with every card upgraded cannot buy one.
    const up = { ...s, deck: [{ cardId: 'strike', upgraded: true }, 'guard'] };
    expectReject(up, { type: 'buyUpgrade', index: 0 }, /already upgraded/, content);
    expect(applyAction(up, { type: 'buyUpgrade', index: 1 }, content).deck).toEqual([{ cardId: 'strike', upgraded: true }, { cardId: 'guard', upgraded: true }]);
    const all = { ...s, deck: [{ cardId: 'strike', upgraded: true }] };
    expect(shopView(all)!.upgrade).toMatchObject({ canBuy: false, reason: 'Every card in your deck is already upgraded' });
    // Not enough gold; a bad index; outside a shop.
    expect(shopView({ ...s, gold: 79 })!.upgrade.reason).toBe('Needs 80 gold (you have 79)');
    expectReject({ ...s, gold: 79 }, { type: 'buyUpgrade', index: 0 }, /Needs 80 gold/, content);
    expectReject(s, { type: 'buyUpgrade', index: s.deck.length }, /index/, content);
    expectReject(createRun(1, 'kessa'), { type: 'buyUpgrade', index: 0 }, /"shop" phase/, content);
    // A duration change is kept through the upgrade.
    const timed = applyAction({ ...s, deck: [{ cardId: 'slam', durationDeltaMs: -200 }] }, { type: 'buyUpgrade', index: 0 }, content);
    expect(timed.deck).toEqual([{ cardId: 'slam', upgraded: true, durationDeltaMs: -200 }]);
    // The next shop sells another.
    const left = applyAction(next, { type: 'leaveShop' }, content);
    expect(left.shop).toBeNull();
  });

  it('the stock does not change by leaving and returning (a fresh run reaching the same shop sees the same stock)', () => {
    const a = atShop(0);
    const b = atShop(999);
    expect(a.shop).toEqual(b.shop);
  });
});

describe('rest-site upgrades', () => {
  it('upgradePreview shows the card before and after', () => {
    const p = upgradePreview('quick-jab');
    expect(p.before.name).toBe('Quick Jab');
    expect(p.after).toMatchObject({ name: 'Quick Jab+', upgraded: true });
    expect(upgradePreview({ cardId: 'slam', durationDeltaMs: -200 }).after.durationMs).toBe(1300);
    expect(() => upgradePreview({ cardId: 'slam', upgraded: true })).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

describe('event content', () => {
  it('the bundled file is valid: 24 events, every effect and requirement of the vocabulary implemented', () => {
    expect(defaultEvents).toHaveLength(24);
    expect(validateEvents(eventsJson).ok).toBe(true);
    const ops = new Set<string>();
    const walk = (es: EventEffect[]) =>
      es.forEach((e) => {
        ops.add(e.op);
        if (e.op === 'chance') e.outcomes.forEach((o) => walk(o.effects));
        if (e.op === 'fight') walk(e.onWin ?? []);
      });
    defaultEvents.forEach((e) => e.choices.forEach((c) => walk(c.effects)));
    expect([...ops].sort()).toEqual(Object.keys(eventsJson.vocabulary.effects).sort());
    expect(getEvent('banked-forge').name).toBe('The Banked Forge');
    expect(() => getEvent('nope')).toThrow();
  });

  const base = JSON.parse(JSON.stringify(eventsJson)) as { vocabulary: Record<string, unknown>; events: any[] };
  const reject = (mutate: (f: typeof base) => void, msg: RegExp) => {
    const f = JSON.parse(JSON.stringify(base)) as typeof base;
    mutate(f);
    const r = validateEvents(f);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toMatch(msg);
  };

  it('rejects unknown effects, requirements and fields, bad parameters and unknown cards', () => {
    reject((f) => (f.events[0].choices[0].effects[0].op = 'teleport'), /unknown effect "teleport"/);
    reject((f) => (f.events[0].choices[0].requires[0].kind = 'luck'), /unknown requirement "luck"/);
    reject((f) => (f.events[0].choices[0].effects[0].amount = -5), /amount: must be a positive integer/);
    reject((f) => (f.events[0].choices[0].effects[0].amount = 1.5), /amount/);
    reject((f) => (f.events[0].choices[0].effects[1].mode = 'all'), /mode: must be one of/);
    reject((f) => (f.events[0].choices[0].effects[1].filter = { colour: 'red' }), /unknown field "colour"/);
    reject((f) => (f.events[0].choices[0].effects[1].extra = 1), /unknown field "extra"/);
    reject((f) => (f.events[0].choices[0].wat = 1), /unknown field "wat"/);
    reject((f) => f.events[6].choices[1].effects.push({ op: 'addCard', card: 'no-such-card' }), /unknown card id "no-such-card"/);
    reject((f) => (f.events[3].choices[1].effects[1].outcomes[0].weight = 40), /sum to 100 \(they sum to 90\)/);
    reject((f) => (f.events[3].choices[0].effects[0].kind = 'boss'), /kind: must be normal or elite/);
    reject((f) => (f.events[3].choices[0].effects[0].enemyBonus = { luck: 1 }), /unknown field "luck"/);
    reject((f) => delete f.events[3].choices[0].effects[0].standardRewards, /standardRewards/);
    reject((f) => f.events[3].choices[0].effects[0].onWin.push({ op: 'fight', kind: 'normal', standardRewards: false }), /cannot start another fight/);
    reject((f) => (f.events[11].choices[0].effects[1].amountMs = -250), /multiple of 100/);
    reject((f) => (f.events[5].choices[0].effects[0].amountMs = 0), /non-zero multiple/);
    reject((f) => (f.events[6].choices[0].effects[0] = { op: 'startingBonus' }), /at least one positive bonus/);
    reject((f) => (f.events[6].choices[0].effects[0] = { op: 'startingBonus', speed: 2 }), /unknown field "speed"/);
    reject((f) => (f.events[15].choices[0].effects[1].mode = 'same') && (f.events[15].choices[0].effects = [f.events[15].choices[0].effects[2]]), /"same" needs an earlier/);
    reject((f) => (f.events[0].choices = f.events[0].choices.slice(0, 2)), /at least one choice with no requirements/);
    reject((f) => (f.events[1].id = f.events[0].id), /duplicate/);
    reject((f) => (f.events[4].requires[0].floors = [0]), /floor numbers/);
    reject((f) => (f.events[12].requires[0].ids = ['bob']), /character ids/);
    reject((f) => (f.events[1].choices[2].effects[1].choiceOf = 40), /only \d+ card\(s\) can be drawn/);
    reject((f) => (f.events = f.events.map((e: { requires?: unknown }) => ({ ...e, requires: [{ kind: 'goldAtLeast', amount: 1 }] }))), /at least one event with no requirements/);
    reject((f) => delete (f.vocabulary.effects as Record<string, unknown>).heal, /"heal" is not documented/);
    reject((f) => ((f.vocabulary.effects as Record<string, unknown>).fly = {}), /"fly" is not implemented/);
    reject((f) => ((f as Record<string, unknown>).extra = 1), /unknown field "extra"/);
    expect(validateEvents(null).ok).toBe(false);
    expect(validateEvents({ events: 'x' }).ok).toBe(false);
  });

  // A summary that names a card quotes it as "Name (cost N, D.Ds: text)". The quote must match the
  // card in cards.json, so a change to a card cannot leave a stale number in an event (DESIGN.md 5.2).
  const cardNames = [...defaultContent.cardById.values()].map((c) => c.name.replace(/[^\w ]/g, '\\$&'));
  const QUOTE = new RegExp(`(${cardNames.join('|')}) \\(cost (\\w+), (\\d+\\.\\d)s: ([^)]*)\\)`, 'g');
  const quoted = (text: string) => text.replace(/\.$/, '').split('. ').map((x) => x.charAt(0).toLowerCase() + x.slice(1)).join(', ');
  const quoteProblems = (summary: string): string[] => {
    const out: string[] = [];
    const matches = [...summary.matchAll(QUOTE)];
    // Anything that looks like a quote but names no card, or is not in the quote form, is a problem too.
    if ((summary.match(/\(cost /g) ?? []).length !== matches.length) out.push(`a card quote that is not "Card name (cost N, D.Ds: text)"`);
    for (const [, name, cost, secs, text] of matches) {
      const card = [...defaultContent.cardById.values()].find((c) => c.name === name)!;
      if (cost !== String(card.cost)) out.push(`${name}: cost ${cost}, card says ${card.cost}`);
      if (secs !== (card.durationMs / 1000).toFixed(1)) out.push(`${name}: ${secs}s, card says ${card.durationMs}ms`);
      if (text !== quoted(card.text)) out.push(`${name}: "${text}", card says "${card.text}"`);
    }
    return out;
  };

  it('every summary that quotes a card quotes its current cost, duration and text', () => {
    expect(quoteProblems('Add Fortify (cost 2, 2.0s: gain 18 Block) to the end of your deck.')).toEqual(['Fortify: "gain 18 Block", card says "Gain 16 Block."']);
    expect(quoteProblems('Add Charge Up (cost 1, 1.5s: gain 3 energy).')).toEqual(['Charge Up: cost 1, card says 0']);
    expect(quoteProblems('Add Black Draught (cost 0, 2.0s: lose 2 health, gain 4 energy).')).toEqual(['Black Draught: 2.0s, card says 1000ms']);
    expect(quoteProblems('Add Fortress (cost 2, 2.0s: gain 18 Block).')).toEqual(['a card quote that is not "Card name (cost N, D.Ds: text)"']);
    const quotedCards: string[] = [];
    const added = (es: EventEffect[]): string[] =>
      es.flatMap((e) => (e.op === 'addCard' ? [e.card] : e.op === 'chance' ? e.outcomes.flatMap((o) => added(o.effects)) : e.op === 'fight' ? added(e.onWin ?? []) : []));
    for (const e of defaultEvents) {
      for (const c of e.choices) {
        expect(quoteProblems(c.summary), `${e.id}: ${c.label}`).toEqual([]);
        const names = [...c.summary.matchAll(QUOTE)].map((m) => m[1]!);
        quotedCards.push(...names);
        // Every specific card a choice adds is quoted, so its numbers are checked here.
        for (const id of added(c.effects)) expect(names, `${e.id}: ${c.label}`).toContain(getCard(id).name);
      }
    }
    expect(quotedCards.sort()).toEqual(['Black Draught', 'Charge Up', 'Fortify']);
  });

  it('a run with plain Content uses the bundled events validated against it; withEvents attaches others', () => {
    expect(eventsOf(WEAK)).toHaveLength(24);
    const custom = withEvents(WEAK, { events: [ev('only', [nothing])] });
    expect(eventsOf(custom).map((e) => e.id)).toEqual(['only']);
    expect(() => withEvents(WEAK, { events: [ev('bad', [choice([{ op: 'nope' } as never])])] })).toThrow(/unknown effect/);
  });
});

describe("every event choice's summary states its numbers (DESIGN.md 5.2)", () => {
  // Like the card text checks: the numbers a choice's summary shows are the numbers its effects
  // and requirements use. Every number an effect uses appears in the summary, and every number in
  // the summary comes from the choice (its effects, requirements, a chance's odds, a card it adds,
  // or the reload and duration limits of the rules it refers to).
  const seconds = (ms: number) => (Math.abs(ms) / 1000).toFixed(1);
  const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  // Numbers as digits, or as a word ("Two random cards").
  const numbersIn = (text: string) =>
    [...text.matchAll(/\d+(?:\.\d+)?|\b[A-Za-z]+\b/g)].map((m) => (/\d/.test(m[0]) ? m[0] : String(WORDS.indexOf(m[0].toLowerCase())))).filter((n) => n !== '-1');
  const rules = defaultContent.rules;

  it.each(defaultEvents.flatMap((e) => e.choices.map((c, i) => [`${e.id} #${i + 1} ${c.label}`, c] as const)))('%s', (_, choice) => {
    const used: string[][] = []; // numbers the effects use: each must be in the summary (any one of the forms given)
    const allowed = new Set<string>(['1']); // "1 of 3", "(1 if you have only one)"
    const walk = (effects: readonly EventEffect[]) => {
      for (const e of effects) {
        const x = e as unknown as Record<string, unknown>;
        if (typeof x.amount === 'number') used.push([String(Math.abs(x.amount))]);
        if (typeof x.amountMs === 'number') {
          // A reload change may be stated as the change or as the reload it gives.
          used.push(e.op === 'changeReload' ? [seconds(x.amountMs), seconds(rules.reloadMs + x.amountMs)] : [seconds(x.amountMs)]);
          if (e.op === 'changeReload') allowed.add(seconds(rules.reloadMs)).add(seconds(rules.reloadMs + x.amountMs)).add(seconds(rules.minReloadMs));
          else allowed.add(seconds(rules.minDurationMs));
        }
        for (const k of ['count', 'choiceOf'] as const) if (typeof x[k] === 'number' && x[k] !== 1) used.push([String(x[k])]);
        if (x.count === 1) allowed.add('1');
        for (const f of [x.filter as Record<string, unknown> | undefined]) {
          if (typeof f?.minDurationMs === 'number') used.push([seconds(f.minDurationMs)]);
          if (typeof f?.maxDurationMs === 'number') used.push([seconds(f.maxDurationMs)]);
        }
        if (e.op === 'startingBonus') for (const v of Object.values(x)) if (typeof v === 'number') used.push([String(v)]);
        if (e.op === 'fight') for (const v of Object.values((x.enemyBonus ?? {}) as Record<string, number>)) used.push([String(v)]);
        if (e.op === 'changeMaxHealth' && (x.amount as number) > 0) allowed.add(String(x.amount)); // "and N health"
        if (e.op === 'addCard') {
          const card = getCard(x.card as string);
          numbersIn(card.text).forEach((n) => allowed.add(n));
          allowed.add(String(card.cost ?? '')).add(seconds(card.durationMs ?? 0));
        }
        if (e.op === 'chance') {
          const total = e.outcomes.reduce((t, o) => t + o.weight, 0);
          e.outcomes.forEach((o) => used.push([String(Math.round((100 * o.weight) / total))]));
          e.outcomes.forEach((o) => walk(o.effects));
        }
        if (e.op === 'fight') walk(e.onWin ?? []);
      }
    };
    walk(choice.effects);
    for (const r of choice.requires ?? []) {
      const x = r as unknown as Record<string, unknown>;
      if (typeof x.amount === 'number') allowed.add(String(x.amount));
      const f = x.filter as Record<string, unknown> | undefined;
      if (typeof f?.minDurationMs === 'number') allowed.add(seconds(f.minDurationMs));
      if (typeof f?.maxDurationMs === 'number') allowed.add(seconds(f.maxDurationMs));
    }
    const shown = numbersIn(choice.summary);
    for (const forms of used) expect(forms.some((n) => shown.includes(n)), `${choice.summary} should say ${forms.join(' or ')}`).toBe(true);
    for (const n of shown) expect([...used.flat(), ...allowed], `${choice.summary}: where does ${n} come from?`).toContain(n);
  });
});

describe('drawing an event', () => {
  it('is drawn by the seed and the node among events whose restrictions hold and not yet seen', () => {
    const content = WEAK;
    for (let seed = 0; seed < 40; seed++) {
      for (const ch of ['kessa', 'orrin', 'nettle', 'vex', 'brakka', 'odalys'] as const) {
        const seen: string[] = [];
        playRun(seed, ch, content, {
          path: prefer('event'),
          onState: (s, a) => {
            if (a?.type !== 'chooseNode' || s.phase !== 'event') return;
            const e = getEvent(s.event!.eventId, content);
            expect(seen).not.toContain(e.id);
            seen.push(e.id);
            for (const r of e.requires ?? []) {
              if (r.kind === 'character') expect(r.ids).toContain(ch);
              if (r.kind === 'floor') expect(r.floors).toContain(s.floor);
            }
          },
        });
      }
    }
  }, 20_000); // 240 runs: about 2s on a loaded machine, CI is slower

  it('the same state and node always give the same event; with every eligible event seen, one repeats', () => {
    const { s, content } = atEvent(getEvent('drowned-shrine'));
    const node = currentNode(s)!;
    expect(chooseEvent(s, node, content).id).toBe('drowned-shrine');
    const real = advanceTo(createRun(seedWithRow2('event', WEAK).seed, 'kessa', WEAK), 'event', WEAK, { path: prefer('event') });
    const n2 = currentNode(real)!;
    expect(chooseEvent(real, n2, WEAK)).toEqual(chooseEvent(real, n2, WEAK));
    const allSeen = { ...real, seenEvents: defaultEvents.map((e) => e.id) };
    expect(defaultEvents.map((e) => e.id)).toContain(chooseEvent(allSeen, n2, WEAK).id);
  });
});

describe('event choices', () => {
  it('shows every choice with its availability and reason; a requirement, a gold need or a fatal cost disables it', () => {
    const { s, content } = atEvent(getEvent('banked-forge'), { gold: 20, health: 8 });
    const v = currentEvent(s, content)!;
    expect(v.event.name).toBe('The Banked Forge');
    expect(v.chosen).toBeNull();
    expect(v.choices.map((c) => [c.label, c.available, c.reason])).toEqual([
      ['Pay the apprentice', false, 'Needs 60 gold (you have 20)'],
      ['Work the bellows yourself', false, 'Needs more than 8 health (you have 8)'],
      ['Walk on', true, null],
    ]);
    expectReject(s, { type: 'chooseEventOption', index: 0 }, /not available \(Needs 60 gold/, content);
    expectReject(s, { type: 'chooseEventOption', index: 3 }, /index/, content);
    // An unstated fatal cost is caught too (an event can never end a run).
    const risky = ev('risky', [choice([{ op: 'loseHealth', amount: 10 }]), nothing]);
    const r = atEvent(risky, { health: 10 });
    expect(currentEvent(r.s, r.content)!.choices[0]).toMatchObject({ available: false, reason: 'Would cost all of your health (you have 10)' });
    const gamble = ev('gamble', [choice([{ op: 'chance', outcomes: [{ weight: 50, effects: [], outcome: 'a' }, { weight: 50, effects: [{ op: 'loseHealth', amount: 5 }], outcome: 'b' }] }]), nothing]);
    const g = atEvent(gamble, { health: 5 });
    expect(currentEvent(g.s, g.content)!.choices[0]!.available).toBe(false);
    const shrink = ev('shrink', [choice([{ op: 'changeMaxHealth', amount: -100 }]), nothing]);
    const m = atEvent(shrink);
    expect(currentEvent(m.s, m.content)!.choices[0]!.available).toBe(false);
    const pay = ev('pay', [choice([{ op: 'loseGold', amount: 30 }]), nothing]);
    const p = atEvent(pay, { gold: 10 });
    expect(currentEvent(p.s, p.content)!.choices[0]).toMatchObject({ available: false, reason: 'Needs 30 gold (you have 10)' });
    expect(choiceStatus({ ...p.s, gold: 30 }, getEvent('pay', p.content).choices[0]!, p.content).available).toBe(true);
  });

  it('a simple choice resolves at once; its outcome is shown; leaving returns to the map', () => {
    const { s, content } = atEvent(getEvent('drowned-shrine'), { gold: 10 });
    expectReject(s, { type: 'leaveEvent' }, /make a choice first/, content);
    const t = choose(s, 0, content);
    expect(t).toMatchObject({ gold: 60, maxHealth: 54, health: Math.min(54, s.health), phase: 'event' });
    const v = currentEvent(t, content)!;
    expect(v).toMatchObject({ chosen: 0, done: true, step: null, outcomes: ['The cold gets into your bones as you wade out, and it never quite leaves.'] });
    expect(v.log).toContainEqual({ kind: 'gold', amount: 50 });
    expect(v.log).toContainEqual({ kind: 'maxHealth', amount: -6 });
    expectReject(t, { type: 'chooseEventOption', index: 2 }, /already been made/, content);
    const back = applyAction(t, { type: 'leaveEvent' }, content);
    expect(back).toMatchObject({ phase: 'map', event: null });
    expect(selectableNodes(back)).toEqual(currentNode(back)!.next);
    expect(back.seenEvents).toEqual(['drowned-shrine']);
  });

  it('heal, lose health, change maximum health (both ways), gain and lose gold', () => {
    const e = ev('stats', [
      choice([
        { op: 'loseHealth', amount: 10 },
        { op: 'heal', amount: 4 },
        { op: 'changeMaxHealth', amount: 5 },
        { op: 'gainGold', amount: 7 },
        { op: 'loseGold', amount: 3 },
      ]),
      choice([{ op: 'changeMaxHealth', amount: -20 }]),
      nothing,
    ]);
    const { s, content } = atEvent(e, { health: 50, gold: 5 });
    expect(choose(s, 0, content)).toMatchObject({ health: 49, maxHealth: 65, gold: 9 });
    expect(choose(s, 1, content)).toMatchObject({ health: 40, maxHealth: 40 });
    expect(choose({ ...s, health: 30 }, 1, content)).toMatchObject({ health: 30, maxHealth: 40 });
  });

  it('addCard and addRandomCard (random cards, and a pick of 1 from 3 as an explicit step)', () => {
    const e = ev('cards', [
      choice([{ op: 'addCard', card: 'fortify' }, { op: 'addRandomCard', count: 2, rarity: 'common', pool: 'neutral' }]),
      choice([{ op: 'addRandomCard', choiceOf: 3, rarity: 'uncommon', pool: 'character', count: 2 }]),
      nothing,
    ]);
    const { s, content } = atEvent(e, { character: 'orrin' });
    const a = choose(s, 0, content);
    expect(a.deck.slice(0, s.deck.length)).toEqual(s.deck);
    expect(a.deck[s.deck.length]).toBe('fortify');
    for (const id of a.deck.slice(s.deck.length + 1) as string[]) expect(getCard(id)).toMatchObject({ rarity: 'common', owner: 'neutral' });
    expect(a.deck).toHaveLength(s.deck.length + 3);
    expect(choose(s, 0, content)).toEqual(a); // fixed by the seed and the node
    let b = choose(s, 1, content);
    const offer = pendingCardOffer(b)!;
    expect(offer.remaining).toBe(2);
    expect(new Set(offer.offer).size).toBe(3);
    for (const id of offer.offer) expect(getCard(id)).toMatchObject({ rarity: 'uncommon', owner: 'orrin' });
    expectReject(b, { type: 'leaveEvent' }, /waiting/, content);
    expectReject(b, { type: 'takeEventCard', index: 3 }, /index/, content);
    expectReject(b, { type: 'pickEventCard', index: 0 }, /not waiting for a card choice/, content);
    b = applyAction(b, { type: 'takeEventCard', index: 2 }, content);
    expect(b.deck.at(-1)).toBe(offer.offer[2]);
    expect(pendingCardOffer(b)!.remaining).toBe(1);
    b = applyAction(b, { type: 'takeEventCard', index: 0 }, content);
    expect(pendingCardOffer(b)).toBeNull();
    expect(currentEvent(b, content)!.done).toBe(true);
    expect(b.deck).toHaveLength(s.deck.length + 2);
  });

  it('removeCard: choose (count 2, explicit steps with eligible slots), random, and never below 1 card', () => {
    const e = ev('remove', [
      choice([{ op: 'removeCard', count: 2, mode: 'choose', filter: { type: 'attack' } }]),
      choice([{ op: 'removeCard', count: 2, mode: 'random' }]),
      nothing,
    ]);
    const deck = ['strike', 'guard', 'jab', 'focus', 'slam'];
    const { s, content } = atEvent(e, { deck });
    let a = choose(s, 0, content);
    const c = pendingCardChoice(a, content)!;
    expect(c).toMatchObject({ op: 'removeCard', remaining: 2, eligible: [0, 2, 4] });
    expect(c.previews.map((p) => [p.slot, p.before.id, p.after])).toEqual([[0, 'strike', null], [2, 'jab', null], [4, 'slam', null]]);
    expectReject(a, { type: 'pickEventCard', index: 1 }, /cannot be chosen \(eligible: 0, 2, 4\)/, content);
    a = applyAction(a, { type: 'pickEventCard', index: 2 }, content);
    expect(a.deck).toEqual(['strike', 'guard', 'focus', 'slam']);
    expect(pendingCardChoice(a, content)!.eligible).toEqual([0, 3]);
    a = applyAction(a, { type: 'pickEventCard', index: 3 }, content);
    expect(a.deck).toEqual(['strike', 'guard', 'focus']);
    expect(currentEvent(a, content)!.done).toBe(true);
    const b = choose(s, 1, content);
    expect(b.deck).toHaveLength(3);
    expect(choose(s, 1, content)).toEqual(b);
    // Never below one card.
    const one = atEvent(e, { deck: ['strike', 'guard'] });
    expect(choose(one.s, 1, one.content).deck).toHaveLength(1);
    const alone = atEvent(e, { deck: ['strike'] });
    const t = choose(alone.s, 0, alone.content);
    expect(t.deck).toEqual(['strike']);
    expect(currentEvent(t, alone.content)!.done).toBe(true); // nothing eligible: nothing happens
  });

  it('upgradeCard, then changeDuration on the same card (the Bellfounder’s Yard)', () => {
    const { s, content } = atEvent(getEvent('orrin-bellfounders-yard'), { character: 'orrin', gold: 40, deck: ['brace', { cardId: 'guard', upgraded: true }, 'slam'] });
    let t = choose(s, 0, content);
    const c = pendingCardChoice(t, content)!;
    expect(c.eligible).toEqual([0, 2]);
    expect(c.previews[1]!.after!.name).toBe('Slam+');
    t = applyAction(t, { type: 'pickEventCard', index: 2 }, content);
    expect(t.deck).toEqual(['brace', { cardId: 'guard', upgraded: true }, { cardId: 'slam', upgraded: true, durationDeltaMs: 500 }]);
    expect(resolveCard(t.deck[2]!).durationMs).toBe(2000);
    expect(t.gold).toBe(10);
    expect(currentEvent(t, content)!.done).toBe(true);
  });

  it('"same" follows its card through a reorder made between the steps', () => {
    const e = ev('two-step', [
      choice([{ op: 'upgradeCard', mode: 'choose' }, { op: 'duplicateCard', mode: 'choose' }, { op: 'changeDuration', mode: 'same', amountMs: -200 }]),
      nothing,
    ]);
    const { s, content } = atEvent(e, { deck: ['strike', 'slam', 'guard'] });
    let t = choose(s, 0, content);
    t = applyAction(t, { type: 'pickEventCard', index: 1 }, content); // upgrade Slam
    t = applyAction(t, { type: 'reorderDeck', deck: ['guard', 'strike', { cardId: 'slam', upgraded: true }] }, content);
    t = applyAction(t, { type: 'pickEventCard', index: 0 }, content); // duplicate Guard; then "same" shortens it
    expect(t.deck).toEqual([{ cardId: 'guard', durationDeltaMs: -200 }, 'guard', 'strike', { cardId: 'slam', upgraded: true }]);
  });

  it('upgradeCard random (count 2 of a filter, 1 if only one is eligible), and filters by owner and duration', () => {
    const { s, content } = atEvent(getEvent('nettle-black-cistern'), { character: 'nettle', deck: ['envenom', 'strike', 'fester', 'lancet'] });
    const t = choose(s, 0, content);
    const up = t.deck.filter((x) => typeof x !== 'string');
    expect(up).toHaveLength(2);
    for (const u of up) expect(getCard((u as { cardId: string }).cardId).owner).toBe('nettle');
    const one = atEvent(getEvent('nettle-black-cistern'), { character: 'nettle', deck: ['envenom', 'strike'] });
    expect(choose(one.s, 0, one.content).deck).toEqual([{ cardId: 'envenom', upgraded: true }, 'strike']);
    const none = atEvent(getEvent('nettle-black-cistern'), { character: 'nettle', deck: [{ cardId: 'envenom', upgraded: true }, 'strike'] });
    expect(currentEvent(none.s, none.content)!.choices[0]).toMatchObject({ available: false, reason: 'Needs at least 1 Nettle card that is not upgraded in your deck (you have 0)' });
    const salle = atEvent(getEvent('kessa-empty-salle'), { deck: ['heavy-blow', 'quick-jab', 'flurry'] });
    const c = pendingCardChoice(choose(salle.s, 0, salle.content), salle.content)!;
    expect(c.eligible).toEqual([1, 2]); // 1.0s or less
  });

  it('random targets do not depend on the deck’s order: the same cards are hit however it is arranged', () => {
    let x = 99;
    const shuffle = <T,>(a: readonly T[]): T[] => {
      const out = [...a];
      for (let i = out.length - 1; i > 0; i--) {
        x = (x * 1103515245 + 12345) % 2147483648;
        const j = x % (i + 1);
        [out[i], out[j]] = [out[j]!, out[i]!];
      }
      return out;
    };
    const keys = (d: readonly DeckEntry[]) => d.map((e) => instanceKey(e)).sort();
    const minus = (a: readonly DeckEntry[], b: readonly DeckEntry[]) => {
      const rest = keys(b);
      return keys(a).filter((k) => (rest.includes(k) ? (rest.splice(rest.indexOf(k), 1), false) : true));
    };
    const cases: { event: string; character: CharacterId; index: number; count: number; deck: DeckEntry[]; hit: (before: DeckEntry[], after: DeckEntry[]) => string[] }[] = [
      // Rag-and-Bone Cart, "Sell him a card": the removed card.
      { event: 'rag-and-bone-cart', character: 'kessa', index: 1, count: 1, deck: ['strike', 'guard', 'jab', 'focus', 'slam', 'strike', { cardId: 'slam', upgraded: true }, 'quick-step'], hit: (b, a) => minus(b, a) },
      // Black Cistern, "Distil the water": the cards upgraded.
      { event: 'nettle-black-cistern', character: 'nettle', index: 0, count: 2, deck: ['envenom', 'strike', 'fester', 'lancet', 'miasma', 'envenom', 'guard'], hit: (b, a) => minus(a, b) },
    ];
    for (const c of cases) {
      for (let seed = 0; seed < 4; seed++) {
        const results = new Set<string>();
        for (let i = 0; i < 25; i++) {
          const deck = i === 0 ? c.deck : i === 1 ? [...c.deck].reverse() : shuffle(c.deck);
          const { s, content } = atEvent(getEvent(c.event), { character: c.character, deck, seed: seed * 300 });
          const t = choose(s, c.index, content);
          results.add(JSON.stringify(c.hit(deck, t.deck)));
        }
        expect(results.size, `${c.event} seed ${seed}`).toBe(1);
        expect(JSON.parse([...results][0]!)).toHaveLength(c.count);
      }
    }
  });

  it('a random effect after a reorder in the event replays from a save', () => {
    const e = ev('sell', [choice([{ op: 'removeCard', count: 2, mode: 'random' }, { op: 'upgradeCard', count: 2, mode: 'random' }]), nothing]);
    const content = withEvents(WEAK, { events: [e] });
    let r = advanceTo(createRun(seedWithRow2('event', content).seed, 'kessa', content), 'event', content, { path: prefer('event') });
    const plain = choose(r, 0, content);
    r = applyAction(r, { type: 'reorderDeck', deck: [...r.deck].reverse() }, content);
    r = choose(r, 0, content);
    expect(keys(r.deck)).toEqual(keys(plain.deck));
    expect(roundTrip(r, content)).toEqual(r);
    function keys(d: readonly DeckEntry[]) {
      return d.map((x) => instanceKey(x)).sort();
    }
  });

  it('duplicateCard places the copy (with its upgrade and duration change) right after the original', () => {
    const { s, content } = atEvent(getEvent('twin-moulds'), { deck: ['strike', { cardId: 'slam', upgraded: true, durationDeltaMs: -300 }, 'guard'] });
    let t = choose(s, 0, content);
    expect(t.health).toBe(s.health - 7);
    t = applyAction(t, { type: 'pickEventCard', index: 1 }, content);
    expect(t.deck).toEqual(['strike', { cardId: 'slam', upgraded: true, durationDeltaMs: -300 }, { cardId: 'slam', upgraded: true, durationDeltaMs: -300 }, 'guard']);
  });

  it('transformCard: a different random card in the same place, not upgraded, no duration change', () => {
    for (let seed = 0; seed < 20; seed++) {
      const { s, content } = atEvent(getEvent('rag-and-bone-cart'), { deck: ['strike', { cardId: 'slam', upgraded: true, durationDeltaMs: 200 }, 'guard'], seed: seed * 50 });
      const t = applyAction(choose(s, 0, content), { type: 'pickEventCard', index: 1 }, content);
      expect(typeof t.deck[1]).toBe('string');
      expect(t.deck[1]).not.toBe('slam');
      expect(['kessa', 'neutral']).toContain(getCard(t.deck[1] as string).owner);
      expect([t.deck[0], t.deck[2]]).toEqual(['strike', 'guard']);
    }
  });

  it('changeDuration: in steps, never below 0.1s, kept through upgrades', () => {
    const short = { cardId: 'quick-step', durationDeltaMs: -200 };
    const { s, content } = atEvent(getEvent('grinding-wheel'), { gold: 20, deck: [short, 'brace', 'quick-step'] });
    let t = choose(s, 0, content);
    expect(pendingCardChoice(t, content)!.eligible).toEqual([1, 2]); // 0.2s or longer
    expect(pendingCardChoice(t, content)!.previews[0]!.after!.durationMs).toBe(200);
    t = applyAction(t, { type: 'pickEventCard', index: 2 }, content);
    expect(t.deck[2]).toEqual(short); // 0.3s less, clamped at 0.1s
    expect(resolveCard(t.deck[2]!).durationMs).toBe(100);
    expect(t.gold).toBe(0);
    expect(upgradePreview(t.deck[2]!).after.durationMs).toBe(100);
    const w = applyAction(choose(s, 1, content), { type: 'pickEventCard', index: 1 }, content);
    expect(resolveCard(w.deck[1]!).durationMs).toBe(1000);
  });

  it('startingBonus adds up (within the cap) and is passed into every later fight and the forecast', () => {
    // "Leave" first, so that later visits to this (repeated) event change nothing.
    const e = ev('kiln', [nothing, choice([{ op: 'startingBonus', energy: 1, might: 2 }])]);
    const { s, content } = atEvent(e, { deck: ['avalanche', 'strike'] });
    expect(deckFizzles(s, content)).toEqual([0]);
    let t = choose(s, 1, content);
    expect(t.bonus).toEqual({ energy: 1, might: 2 });
    expect(playerExtras(t, content)).toEqual({ bonus: { energy: 1, might: 2 } });
    expect(deckFizzles(t, content)).toEqual([]);
    expect(firstPassFizzles(t.deck, playerExtras(t, content), content)).toEqual([]);
    expect(firstPassFizzles(t.deck, content)).toEqual([0]);
    const again = choose({ ...s, bonus: { might: 9998, block: 3 } }, 1, content);
    expect(again.bonus).toEqual({ block: 3, might: 9999, energy: 1 });
    t = applyAction(t, { type: 'leaveEvent' }, content);
    t = advanceTo(t, 'fight', content);
    const f = currentFight(t)!;
    expect(f.bonus).toEqual({ energy: 1, might: 2 });
    const b = currentBattle(t, content)!;
    expect(b.initial.a.might).toBe(2);
    expect(b.input.a.bonus).toEqual({ energy: 1, might: 2 });
    expect(stateAt(b, 0, content).a.might).toBe(2);
  });

  it('changeReload changes the player’s reload for every later fight, never below 1.0s', () => {
    const spring = getEvent('overwound-spring');
    const { s, content } = atEvent({ ...spring, choices: [spring.choices[1]!, spring.choices[0]!] });
    let t = choose(s, 1, content);
    expect(t.reloadMs).toBe(2500);
    expect(t.maxHealth).toBe(57);
    expect(playerExtras(t, content)).toEqual({ reloadMs: 2500 });
    expect(forecastPass(t.deck, playerExtras(t, content), content).passLengthMs).toBe(forecastPass(t.deck, content).passLengthMs - 500);
    const low = choose({ ...s, reloadMs: 1200 }, 1, content);
    expect(low.reloadMs).toBe(1000);
    t = advanceTo(applyAction(t, { type: 'leaveEvent' }, content), 'fight', content);
    expect(currentFight(t)!.reloadMs).toBe(2500);
    expect(currentBattle(t, content)!.input.a.reloadMs).toBe(2500);
  });

  it('chance: one weighted outcome, fixed by the seed and the node, with its own outcome text', () => {
    const { s, content } = atEvent(getEvent('slag-pit-ring'), { gold: 30 });
    const t = choose(s, 1, content);
    expect(choose(s, 1, content)).toEqual(t);
    const v = currentEvent(t, content)!;
    expect(v.outcomes).toHaveLength(2);
    expect(v.outcomes[0]).toBe("You press your coin into the bookmaker's hand and find a place at the rail.");
    const won = v.log.some((l) => l.kind === 'chance' && l.index === 0);
    expect(t.gold).toBe(won ? 62 : 0);
    // Both outcomes happen across seeds, about half the time each.
    let wins = 0;
    for (let seed = 0; seed < 60; seed++) {
      const r = atEvent(getEvent('slag-pit-ring'), { gold: 30, seed: seed * 40 });
      if (choose(r.s, 1, r.content).gold === 62) wins++;
    }
    expect(wins).toBeGreaterThan(15);
    expect(wins).toBeLessThan(45);
  });

  it('a fight with no standard rewards: started explicitly, result fixed, then onWin; enemy drawn like a node fight with the extra bonus', () => {
    const { s, content } = atEvent(getEvent('slag-pit-ring'));
    let t = choose(s, 0, content);
    expect(currentEvent(t, content)!.step).toMatchObject({ kind: 'fight' });
    expect(currentEvent(t, content)!.outcomes).toEqual(['The crowd goes quiet as you duck under the rope.']);
    expectReject(t, { type: 'leaveEvent' }, /waiting/, content);
    t = applyAction(t, { type: 'startFight' }, content);
    expect(t.phase).toBe('fight');
    const f = currentFight(t)!;
    const enemy = getEnemy(f.enemyId, content);
    expect(enemy).toMatchObject({ kind: 'normal', tier: 'early' });
    expect(f).toMatchObject({ eventId: 'slag-pit-ring', nodeType: 'combat', gold: 0, cardReward: false, enemyBonus: { block: 5, might: 1 }, row: 2 });
    expect(battleOf(f, content).initial.b).toMatchObject({ block: 5, might: 1 });
    expect(f.enemyId).not.toBe(t.history[0]!.enemyId);
    t = applyAction(t, { type: 'finishFight' }, content);
    expect(t).toMatchObject({ phase: 'event', gold: s.gold + 120 });
    expect(currentEvent(t, content)!.done).toBe(true);
    expect(currentEvent(t, content)!.log.at(-1)).toEqual({ kind: 'gold', amount: 120 });
    expect(applyAction(t, { type: 'leaveEvent' }, content).phase).toBe('map');
  });

  it('a fight with standard rewards: gold and the card pick first, then onWin (an upgrade of your choice)', () => {
    const { s, content } = atEvent(getEvent('iron-gate'));
    let t = applyAction(choose(s, 0, content), { type: 'startFight' }, content);
    const f = currentFight(t)!;
    expect(getEnemy(f.enemyId, content).kind).toBe('elite');
    expect(f.gold).toBe(fightGoldFor(t.seed, currentNode(t)!, 'elite'));
    t = applyAction(t, { type: 'finishFight' }, content);
    expect(t.phase).toBe('reward');
    expect(t.gold).toBe(s.gold + f.gold);
    t = applyAction(t, { type: 'takeReward', index: 0 }, content);
    expect(t.phase).toBe('event');
    expect(pendingCardChoice(t, content)!.op).toBe('upgradeCard');
    t = applyAction(t, { type: 'pickEventCard', index: 0 }, content);
    expect(t.deck[0]).toMatchObject({ upgraded: true });
    expect(applyAction(t, { type: 'leaveEvent' }, content).phase).toBe('map');
  });

  it('a lost event fight ends the run', () => {
    const { s, content } = atEvent(getEvent('slag-pit-ring'));
    const strongContent = withEvents(STRONG, { events: eventsOf(content) });
    let t = applyAction(choose(s, 0, strongContent), { type: 'startFight' }, strongContent);
    t = applyAction(t, { type: 'finishFight' }, strongContent);
    expect(t).toMatchObject({ phase: 'over', outcome: 'defeat' });
    expect(currentFight(t)!.eventId).toBe('slag-pit-ring');
  });

  it('every bundled event and choice can be played through to the map on real content', () => {
    for (const e of defaultEvents) {
      const ch = (e.requires?.find((r) => r.kind === 'character') as { ids: CharacterId[] } | undefined)?.ids[0] ?? 'kessa';
      e.choices.forEach((c, i) => {
        const { s, content } = atEvent(e, { character: ch, gold: 200, deck: ['strike', 'guard', 'slam', 'focus', 'jab', 'envenom', 'quick-jab', 'brace', 'shield-wall', 'parry', 'capacitor', 'cleave', 'drill'] });
        expect(currentEvent(s, content)!.choices[i]!.available, `${e.id} ${i}`).toBe(true);
        let t = choose(s, i, content);
        for (let guard = 0; t.phase !== 'map' && t.phase !== 'over'; guard++) {
          expect(guard).toBeLessThan(30);
          t = applyAction(t, nextAction(t, {}, content), content);
        }
        expect(t.health).toBeGreaterThan(0);
        void c;
      });
    }
  });
});

describe('the Stage 7 class events (DESIGN.md 4.10)', () => {
  /** The amount of the first effect of `op` in a choice (searching gamble branches too). */
  const amountOf = (id: string, choiceIndex: number, op: string, key = 'amount'): number => {
    const find = (es: readonly EventEffect[]): number | undefined => {
      for (const e of es) {
        if (e.op === op) return (e as unknown as Record<string, number>)[key];
        if (e.op === 'chance') for (const o of e.outcomes) { const v = find(o.effects); if (v !== undefined) return v; }
      }
      return undefined;
    };
    const v = find(getEvent(id).choices[choiceIndex]!.effects);
    if (v === undefined) throw new Error(`${id} ${choiceIndex}: no ${op}`);
    return v;
  };
  const labels = (id: string) => getEvent(id).choices.map((c) => c.label);
  const owners = (d: readonly DeckEntry[]) => d.map((e) => getCard(typeof e === 'string' ? e : e.cardId).owner);

  it('each is met only by its own character, and the old characters draw exactly as before', () => {
    const own: Record<string, CharacterId> = {
      'vex-dead-substation': 'vex', 'vex-lightning-rod': 'vex', 'brakka-blood-altar': 'brakka',
      'brakka-leech-wifes-hut': 'brakka', 'odalys-war-table': 'odalys', 'odalys-drill-yard': 'odalys',
    };
    for (const [id, ch] of Object.entries(own)) {
      expect(getEvent(id).requires).toEqual([{ kind: 'character', ids: [ch] }]);
      expect(getEvent(id).choices.some((c) => !c.requires?.length), id).toBe(true);
    }
    // The six come after the eighteen earlier events, so for Kessa, Orrin and Nettle the eligible
    // list (and so every draw) is the same as before.
    expect(defaultEvents.slice(18).map((e) => e.id)).toEqual(Object.keys(own));
    // Drawn for its own character (the drawing test above checks every draw's restrictions).
    for (const [id, ch] of Object.entries(own)) {
      const { s, content } = atEvent(getEvent(id), { character: ch });
      const n = currentNode(s)!;
      // With its own restriction back, beside an unrestricted event already seen: it is drawn for its
      // character, and never for another.
      const withOwn = withEvents(WEAK, { events: [getEvent('banked-forge'), getEvent(id)] });
      const seen = { ...s, seenEvents: ['banked-forge'] };
      expect(chooseEvent(seen, n, withOwn).id).toBe(id);
      expect(chooseEvent({ ...seen, characterId: ch === 'vex' ? 'kessa' : 'vex' }, n, withOwn).id).toBe('banked-forge');
      void content;
    }
  });

  it('The Dead Substation: extra energy for maximum health, a Vex card for health, or gold', () => {
    const id = 'vex-dead-substation';
    expect(labels(id)).toEqual(['Wire yourself in', 'Strip the coils', 'Sell the copper']);
    const deck: DeckEntry[] = ['spark', 'siphon', 'strike', 'guard'];
    const lose = -amountOf(id, 0, 'changeMaxHealth');
    const { s, content } = atEvent(getEvent(id), { character: 'vex', deck });
    const a = choose(s, 0, content);
    expect(a).toMatchObject({ bonus: { energy: 1 }, maxHealth: s.maxHealth - lose, deck });
    expect(playerExtras(a, content)).toEqual({ bonus: { energy: 1 } });
    const hp = amountOf(id, 1, 'loseHealth');
    let b = choose(s, 1, content);
    expect(b.health).toBe(s.health - hp);
    const offer = pendingCardOffer(b)!;
    expect(new Set(offer.offer).size).toBe(3);
    for (const c of offer.offer) expect(getCard(c)).toMatchObject({ owner: 'vex', rarity: 'uncommon' });
    expect(choose(s, 1, content)).toEqual(b); // the offer is fixed by the seed and the node
    b = applyAction(b, { type: 'takeEventCard', index: 1 }, content);
    expect(b.deck).toEqual([...deck, offer.offer[1]]);
    expect(choose(s, 2, content).gold).toBe(s.gold + amountOf(id, 2, 'gainGold'));
    const weak = atEvent(getEvent(id), { character: 'vex', health: hp });
    expect(currentEvent(weak.s, weak.content)!.choices.map((c) => c.available)).toEqual([true, false, true]);
    expect(currentEvent(weak.s, weak.content)!.choices[1]!.reason).toBe(`Needs more than ${hp} health (you have ${hp})`);
  });

  it('The Lightning Rod: a stated gamble fixed by the seed and the node, a paid duration cut, or nothing', () => {
    const id = 'vex-lightning-rod';
    expect(labels(id)).toEqual(['Stand at the rod', 'Retune a card', 'Step back']);
    const deck: DeckEntry[] = ['spark', 'siphon', 'capacitor', 'strike', 'guard'];
    const hp = amountOf(id, 0, 'loseHealth');
    const weight = (getEvent(id).choices[0]!.effects[0] as Extract<EventEffect, { op: 'chance' }>).outcomes[0]!.weight;
    expect(getEvent(id).choices[0]!.summary).toBe(`${weight}%: upgrade 2 random Vex cards in your deck (1 if you have only one). ${100 - weight}%: lose ${hp} health.`);
    let wins = 0;
    for (let seed = 0; seed < 40; seed++) {
      const { s, content } = atEvent(getEvent(id), { character: 'vex', deck, seed: seed * 40 });
      const t = choose(s, 0, content);
      expect(choose(s, 0, content)).toEqual(t);
      const won = currentEvent(t, content)!.log.some((l) => l.kind === 'chance' && l.index === 0);
      if (won) {
        wins++;
        const up = t.deck.filter((e) => typeof e !== 'string');
        expect(up).toHaveLength(2);
        expect(owners(up)).toEqual(['vex', 'vex']);
        expect(t.health).toBe(s.health);
      } else {
        expect(t.deck).toEqual(deck);
        expect(t.health).toBe(s.health - hp);
      }
    }
    expect(wins).toBeGreaterThan(40 * (weight / 100) - 12);
    expect(wins).toBeLessThan(40 * (weight / 100) + 12);
    // No Vex card left to upgrade: the gamble is shown but disabled.
    const none = atEvent(getEvent(id), { character: 'vex', deck: [{ cardId: 'spark', upgraded: true }, 'strike'] });
    expect(currentEvent(none.s, none.content)!.choices[0]).toMatchObject({ available: false, reason: 'Needs at least 1 Vex card that is not upgraded in your deck (you have 0)' });
    // Retune: pay gold, a chosen card of at least (cut + 0.1s) loses the cut.
    const gold = amountOf(id, 1, 'loseGold');
    const cut = -amountOf(id, 1, 'changeDuration', 'amountMs');
    const r = atEvent(getEvent(id), { character: 'vex', gold, deck: ['spark', 'capacitor', 'siphon'] });
    let t = choose(r.s, 1, r.content);
    const c = pendingCardChoice(t, r.content)!;
    expect(c.eligible).toEqual([0, 1, 2].filter((i) => resolveCard(['spark', 'capacitor', 'siphon'][i]!).durationMs >= cut + 100));
    t = applyAction(t, { type: 'pickEventCard', index: 1 }, r.content);
    expect(t.deck[1]).toEqual({ cardId: 'capacitor', durationDeltaMs: -cut });
    expect(t.gold).toBe(0);
    const poor = atEvent(getEvent(id), { character: 'vex', gold: gold - 1 });
    expect(currentEvent(poor.s, poor.content)!.choices[1]).toMatchObject({ available: false, reason: `Needs ${gold} gold (you have ${gold - 1})` });
    const step = choose(r.s, 2, r.content);
    expect(step).toMatchObject({ deck: r.s.deck, gold: r.s.gold, health: r.s.health });
  });

  it('The Blood Altar: upgrades for health, Might for maximum health, or nothing', () => {
    const id = 'brakka-blood-altar';
    expect(labels(id)).toEqual(['Give blood', 'Give more', 'Walk on']);
    const deck: DeckEntry[] = ['cleave', 'hack', 'gash', 'strike', 'guard'];
    const hp = amountOf(id, 0, 'loseHealth');
    const { s, content } = atEvent(getEvent(id), { character: 'brakka', deck });
    const a = choose(s, 0, content);
    expect(a.health).toBe(s.health - hp);
    const up = a.deck.filter((e) => typeof e !== 'string');
    expect(up).toHaveLength(2);
    expect(owners(up)).toEqual(['brakka', 'brakka']);
    expect(choose(s, 0, content)).toEqual(a);
    const one = atEvent(getEvent(id), { character: 'brakka', deck: ['cleave', 'strike'] });
    expect(choose(one.s, 0, one.content).deck).toEqual([{ cardId: 'cleave', upgraded: true }, 'strike']);
    const none = atEvent(getEvent(id), { character: 'brakka', deck: [{ cardId: 'cleave', upgraded: true }, 'strike'] });
    expect(currentEvent(none.s, none.content)!.choices[0]).toMatchObject({ available: false, reason: 'Needs at least 1 Brakka card that is not upgraded in your deck (you have 0)' });
    const lose = -amountOf(id, 1, 'changeMaxHealth');
    const b = choose(s, 1, content);
    expect(b).toMatchObject({ bonus: { might: 1 }, maxHealth: s.maxHealth - lose, health: Math.min(s.health, s.maxHealth - lose) });
    expect(choose(s, 2, content)).toMatchObject({ deck, health: s.health, maxHealth: s.maxHealth, bonus: s.bonus });
  });

  it('The Leech-Wife’s Hut: a removal for health, healing or maximum health for gold, or nothing', () => {
    const id = 'brakka-leech-wifes-hut';
    expect(labels(id)).toEqual(['Be bled', 'Be stitched', 'Trade scars', 'Leave the hut']);
    const deck: DeckEntry[] = ['cleave', 'hack', 'strike'];
    const hp = amountOf(id, 0, 'loseHealth');
    const { s, content } = atEvent(getEvent(id), { character: 'brakka', deck, gold: 200, health: 30 });
    let a = choose(s, 0, content);
    expect(a.health).toBe(30 - hp);
    expect(pendingCardChoice(a, content)).toMatchObject({ op: 'removeCard', eligible: [0, 1, 2] });
    a = applyAction(a, { type: 'pickEventCard', index: 2 }, content);
    expect(a.deck).toEqual(['cleave', 'hack']);
    const heal = amountOf(id, 1, 'heal');
    expect(choose(s, 1, content)).toMatchObject({ gold: 200 - amountOf(id, 1, 'loseGold'), health: Math.min(s.maxHealth, 30 + heal) });
    const gain = amountOf(id, 2, 'changeMaxHealth');
    expect(choose(s, 2, content)).toMatchObject({ gold: 200 - amountOf(id, 2, 'loseGold'), maxHealth: s.maxHealth + gain, health: 30 + gain });
    expect(choose(s, 3, content)).toMatchObject({ deck, gold: 200, health: 30 });
    // One card left, little health and no gold: only leaving is open.
    const poor = atEvent(getEvent(id), { character: 'brakka', deck: ['cleave'], gold: 0, health: hp });
    expect(currentEvent(poor.s, poor.content)!.choices.map((c) => c.available)).toEqual([false, false, false, true]);
  });

  it('The War Table: a shorter reload for maximum health, an Odalys card for gold, or nothing', () => {
    const id = 'odalys-war-table';
    expect(labels(id)).toEqual(['Redraw the plan', 'Study old campaigns', 'Leave the tent']);
    const cut = -amountOf(id, 0, 'changeReload', 'amountMs');
    const lose = -amountOf(id, 0, 'changeMaxHealth');
    const { s, content } = atEvent(getEvent(id), { character: 'odalys', gold: 100 });
    const a = choose(s, 0, content);
    expect(a).toMatchObject({ reloadMs: defaultContent.rules.reloadMs - cut, maxHealth: s.maxHealth - lose });
    expect(playerExtras(a, content)).toEqual({ reloadMs: defaultContent.rules.reloadMs - cut });
    expect(choose({ ...s, reloadMs: 1200 }, 0, content).reloadMs).toBe(1000);
    let b = choose(s, 1, content);
    expect(b.gold).toBe(100 - amountOf(id, 1, 'loseGold'));
    const offer = pendingCardOffer(b)!;
    for (const c of offer.offer) expect(getCard(c)).toMatchObject({ owner: 'odalys', rarity: 'uncommon' });
    b = applyAction(b, { type: 'takeEventCard', index: 0 }, content);
    expect(b.deck.at(-1)).toBe(offer.offer[0]);
    const poor = atEvent(getEvent(id), { character: 'odalys', gold: 0 });
    expect(currentEvent(poor.s, poor.content)!.choices.map((c) => c.available)).toEqual([true, false, true]);
  });

  it('The Drill Yard: a duplicate for health, a paid duration cut, or gold', () => {
    const id = 'odalys-drill-yard';
    expect(labels(id)).toEqual(['Drill it again', 'Drill for speed', 'Dismiss the troops']);
    const deck: DeckEntry[] = ['opening-volley', { cardId: 'drill', upgraded: true }, 'probe'];
    const hp = amountOf(id, 0, 'loseHealth');
    const { s, content } = atEvent(getEvent(id), { character: 'odalys', deck, gold: 100 });
    let a = choose(s, 0, content);
    expect(a.health).toBe(s.health - hp);
    a = applyAction(a, { type: 'pickEventCard', index: 1 }, content);
    expect(a.deck).toEqual(['opening-volley', { cardId: 'drill', upgraded: true }, { cardId: 'drill', upgraded: true }, 'probe']);
    const cut = -amountOf(id, 1, 'changeDuration', 'amountMs');
    let b = choose(s, 1, content);
    expect(pendingCardChoice(b, content)!.eligible).toEqual([0, 1, 2].filter((i) => resolveCard(deck[i]!).durationMs >= cut + 100));
    b = applyAction(b, { type: 'pickEventCard', index: 0 }, content);
    expect(b.deck[0]).toEqual({ cardId: 'opening-volley', durationDeltaMs: -cut });
    expect(b.gold).toBe(100 - amountOf(id, 1, 'loseGold'));
    expect(choose(s, 2, content).gold).toBe(100 + amountOf(id, 2, 'gainGold'));
    const weak = atEvent(getEvent(id), { character: 'odalys', health: hp, gold: 0 });
    expect(currentEvent(weak.s, weak.content)!.choices.map((c) => c.available)).toEqual([false, false, true]);
  });
});

// ---------------------------------------------------------------------------
// Floors
// ---------------------------------------------------------------------------

describe('floors', () => {
  it('the bundled rules have three floors; with one floor the run ends in victory after the boss', () => {
    expect(defaultContent.rules.run.floors).toBe(3);
    const { state: three } = playRun(77, 'nettle', WEAK);
    expect(three).toMatchObject({ phase: 'over', outcome: 'victory', floor: 3 });
    expect(three.bossIds.map((id) => getEnemy(id).floor ?? 1)).toEqual([1, 2, 3]);
    const one = multiFloor(1);
    const { state } = playRun(77, 'nettle', one);
    expect(state).toMatchObject({ phase: 'over', outcome: 'victory', floor: 1 });
    expect(state.bossIds).toEqual([state.bossId]);
  });

  it('three floors: each with its own map, enemies and boss; the boss reward, full health, then the next floor', () => {
    const content = multiFloor(3);
    for (let seed = 0; seed < 8; seed++) {
      const floorsSeen: number[] = [];
      const { state } = playRun(seed, 'orrin', content, {
        onState: (s, a) => {
          if (s.phase === 'floorCleared') {
            expect(s.health).toBe(s.maxHealth);
            expect(nextFloorInfo(s, content)!.floor).toBe(s.floor + 1);
            expect(nextFloorInfo(s, content)!.boss.id).toBe(s.bossIds[s.floor]);
            floorsSeen.push(s.floor);
          }
          if (a?.type === 'nextFloor') {
            expect(s).toMatchObject({ phase: 'map', path: [] });
            expect(s.map.floor).toBe(s.floor);
            expect(s.bossId).toBe(s.bossIds[s.floor - 1]);
            expect(selectableNodes(s)).toEqual(s.map.nodes.filter((n) => n.row === 1).map((n) => n.id));
          }
        },
      });
      expect(floorsSeen).toEqual([1, 2]);
      expect(state).toMatchObject({ phase: 'over', outcome: 'victory', floor: 3 });
      for (let f = 1; f <= 3; f++) {
        expect(bossForFloor(state, f, content).floor).toBe(f);
        expect(getEnemy(state.bossIds[f - 1]!, content).kind).toBe('boss');
      }
      for (const f of state.history) expect(getEnemy(f.enemyId, content).floor).toBe(f.floor);
      const bossFights = state.history.filter((f) => f.nodeType === 'boss');
      expect(bossFights.map((f) => [f.floor, f.gold])).toEqual([[1, 80], [2, 80], [3, 80]]);
      expect(new Set(state.history.map((f) => f.floor))).toEqual(new Set([1, 2, 3]));
    }
    expect(() => applyAction(createRun(1, 'kessa', content), { type: 'nextFloor' }, content)).toThrow(/"floorCleared" phase/);
  });

  it('bosses are chosen per floor from that floor’s bosses, by the seed alone', () => {
    const content = multiFloor(2);
    const seen = new Set<string>();
    for (let seed = 0; seed < 50; seed++) {
      const s = createRun(seed, 'kessa', content);
      expect(s.bossIds.map((id) => getEnemy(id, content).floor)).toEqual([1, 2]);
      expect(bossOf(s, content).id).toBe(s.bossIds[0]);
      s.bossIds.forEach((id) => seen.add(id));
    }
    expect(seen.size).toBe(4);
    expect(enemiesOnFloor(2, content).every((e) => e.floor === 2)).toBe(true);
  });

  it('floor restrictions on events follow the run’s floor', () => {
    const content = multiFloor(2);
    const only2 = withEvents(content, { events: [ev('second', [nothing], { requires: [{ kind: 'floor', floors: [2] }] }), ev('any', [nothing])] });
    const ids: [number, string][] = [];
    playRun(4, 'kessa', only2, { path: prefer('event'), onState: (s, a) => a?.type === 'chooseNode' && s.phase === 'event' && ids.push([s.floor, s.event!.eventId]) });
    for (const [f, id] of ids) if (id === 'second') expect(f).toBe(2);
    expect(ids.some(([f]) => f === 2)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Saving the new phases
// ---------------------------------------------------------------------------

describe('saving Stage 3 runs', () => {
  it('round-trips mid-event between input steps, in a shop, after buying, and between floors', () => {
    const e = ev('steps', [choice([{ op: 'removeCard', count: 2, mode: 'choose' }, { op: 'addRandomCard', choiceOf: 3 }, { op: 'upgradeCard', mode: 'same' }]), nothing]);
    // Reached through actions only (a save holds actions, not patched states).
    const shopContent = withEvents(WEAK, { events: [e] });
    let r = advanceTo(createRun(seedWithRow2('event', shopContent).seed, 'kessa', shopContent), 'event', shopContent, { path: prefer('event') });
    expect(roundTrip(r, shopContent)).toEqual(r);
    r = choose(r, 0, shopContent);
    expect(pendingCardChoice(r, shopContent)).not.toBeNull();
    expect(roundTrip(r, shopContent)).toEqual(r);
    r = applyAction(r, { type: 'pickEventCard', index: 0 }, shopContent);
    expect(roundTrip(r, shopContent)).toEqual(r);
    r = applyAction(r, { type: 'reorderDeck', deck: [...r.deck].reverse() }, shopContent);
    expect(roundTrip(r, shopContent)).toEqual(r);
    r = applyAction(r, { type: 'pickEventCard', index: pendingCardChoice(r, shopContent)!.eligible[0]! }, shopContent);
    expect(pendingCardOffer(r)).not.toBeNull();
    expect(roundTrip(r, shopContent)).toEqual(r);
    r = applyAction(r, { type: 'takeEventCard', index: 1 }, shopContent);
    expect(currentEvent(r, shopContent)!.done).toBe(true);
    expect(roundTrip(r, shopContent)).toEqual(r);

    // A shop, after buying.
    let sh = advanceTo(createRun(5, 'nettle', WEAK), 'shop', WEAK, { path: prefer('shop') });
    expect(roundTrip(sh, WEAK)).toEqual(sh);
    const affordable = shopView(sh)!.items.find((i) => i.canBuy);
    if (affordable) {
      sh = applyAction(sh, { type: 'buyCard', index: affordable.index }, WEAK);
      expect(roundTrip(sh, WEAK)).toEqual(sh);
    }

    // Between floors.
    const mf = multiFloor(2);
    const between = advanceTo(createRun(9, 'kessa', mf), 'floorCleared', mf);
    expect(roundTrip(between, mf)).toEqual(between);
    const next = applyAction(between, { type: 'nextFloor' }, mf);
    expect(roundTrip(next, mf)).toEqual(next);
  });

  it('rejects Stage 3 actions the rules could not produce, and malformed instances', () => {
    const fight = advanceTo(createRun(11, 'kessa', WEAK), 'map', WEAK);
    const corrupt = (mutate: (x: { actions: unknown[] }) => void, msg: RegExp) => {
      const save = JSON.parse(serializeRun(fight));
      mutate(save);
      const r = deserializeRun(JSON.stringify(save), WEAK);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(msg);
    };
    corrupt((x) => x.actions.push({ type: 'buyCard', index: 0 }), /"shop" phase/);
    corrupt((x) => x.actions.push({ type: 'leaveEvent' }), /"event" phase/);
    corrupt((x) => x.actions.push({ type: 'nextFloor' }), /"floorCleared" phase/);
    corrupt((x) => x.actions.push({ type: 'restUpgrade', index: 0 }), /"rest" phase/);
    corrupt((x) => x.actions.push({ type: 'pickEventCard', index: 'a' }), /invalid "index"/);
    corrupt((x) => x.actions.push({ type: 'restRemove', index: 0 }), /unknown type/);
    const deck = fight.deck as string[];
    // An upgrade that was never earned, through a reorder.
    corrupt((x) => x.actions.push({ type: 'reorderDeck', deck: [{ cardId: deck[0], upgraded: true }, ...deck.slice(1)] }), /same cards/);
    corrupt((x) => x.actions.push({ type: 'reorderDeck', deck: [{ cardId: deck[0], durationDeltaMs: 50 }, ...deck.slice(1)] }), /same cards/);
    corrupt((x) => x.actions.push({ type: 'reorderDeck', deck: [{ cardId: deck[0], hacked: true }, ...deck.slice(1)] }), /invalid "deck"/);
    corrupt((x) => x.actions.push({ type: 'reorderDeck', deck: [{ cardId: 5 }, ...deck.slice(1)] }), /invalid "deck"/);
    const text = serializeRun(fight).replace(/"deck":\["/, '"deck":[{"__proto__":{"upgraded":true},"cardId":"');
    expect(() => deserializeRun(text, WEAK)).not.toThrow();
    // A plain instance with no change is the same card as its id.
    const same = JSON.parse(serializeRun(fight));
    same.actions.push({ type: 'reorderDeck', deck: [{ cardId: deck[0] }, ...deck.slice(1)] });
    expect(deserializeRun(JSON.stringify(same), WEAK).ok).toBe(true); // the same state: the check still matches
  });

  it('random whole runs with shops, events and floors replay deeply equal at every step', () => {
    const mf = multiFloor(2);
    for (let seed = 0; seed < 6; seed++) {
      const content = [WEAK, mf, defaultContent][seed % 3]!;
      let s = createRun(seed * 104729, (['kessa', 'orrin', 'nettle'] as const)[seed % 3]!, content);
      const prefs: MapNode['type'][] = ['event', 'shop', 'rest'];
      for (let guard = 0; s.phase !== 'over'; guard++) {
        expect(guard).toBeLessThan(2000);
        s = applyAction(s, nextAction(s, { path: prefer(prefs[guard % 3]!), rest: (st) => (st.deck.length > 7 && upgradeableSlots(st).length ? upgradeableSlots(st)[0]! : 'heal') }, content), content);
        if (guard % 5 === 0) expect(roundTrip(s, content)).toEqual(s);
      }
      expect(roundTrip(s, content)).toEqual(s);
    }
  });
});

describe('hostile Stage 3 saves', () => {
  it('never throw on mangled saves that hold shop, event and floor actions', () => {
    const mf = multiFloor(2);
    let s = createRun(77, 'orrin', mf);
    for (let i = 0; s.phase !== 'over' && i < 400; i++) s = applyAction(s, nextAction(s, { path: prefer(i % 2 ? 'event' : 'shop') }, mf), mf);
    const text = serializeRun(s);
    expect(text).toMatch(/chooseEventOption|leaveShop/);
    expect(text).toMatch(/nextFloor/);
    let x = 12345;
    const rnd = (n: number) => ((x = (x * 1103515245 + 12345) >>> 0) % n);
    for (let i = 0; i < 300; i++) {
      const at = rnd(text.length);
      const mangled = text.slice(0, at) + String.fromCharCode(32 + rnd(90)) + text.slice(at + 1 + rnd(3));
      expect(() => deserializeRun(mangled, mf)).not.toThrow();
      expect(deserializeRun(text.slice(0, at), mf).ok).toBe(false);
    }
    expect(deserializeRun(text, mf).ok).toBe(true);
  });
});

describe('the enemy pools ignore other floors', () => {
  it('a floor-2 enemy never appears on floor 1', () => {
    const content = multiFloor(2);
    for (let seed = 0; seed < 20; seed++) {
      const { state } = playRun(seed, 'nettle', content);
      for (const f of state.history) expect(f.enemyId.endsWith(`-f${f.floor}`)).toBe(true);
    }
  });

  it('validation needs a full roster on each floor', () => {
    const without2 = { cards: defaultContent.cards, characters: defaultContent.characters, rules: defaultContent.rules, enemies: defaultContent.enemies.filter((e) => (e.floor ?? 1) !== 2) };
    expect(() => loadContent(JSON.parse(JSON.stringify(without2)))).toThrow(/on floor 2/);
    expect(() => withEnemies((e) => e)).not.toThrow();
  });
});

describe('the README worked example', () => {
  it('runs to the end on real content, through shops, event steps, event fights and upgrades', () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 12; seed++) {
      let run = createRun(20261202 + seed, (['orrin', 'kessa', 'nettle'] as const)[seed % 3]!);
      while (run.phase === 'draft') run = applyAction(run, { type: 'draftPick', index: 0 });
      const go = (types: string[]) => {
        const options = selectableNodes(run).map((id) => getNode(run, id));
        const pick = types.map((t) => options.find((n) => n.type === t)).find(Boolean) ?? options[0]!;
        run = applyAction(run, { type: 'chooseNode', nodeId: pick.id });
      };
      for (let guard = 0; run.phase !== 'over'; guard++) {
        expect(guard).toBeLessThan(500);
        seen.add(run.phase === 'event' ? `event:${currentEvent(run)!.step?.kind ?? (currentEvent(run)!.done ? 'done' : 'choose')}` : run.phase);
        switch (run.phase) {
          case 'map':
            go(['shop', 'event', 'rest']);
            break;
          case 'encounter':
            run = applyAction(run, { type: 'startFight' });
            break;
          case 'fight':
            run = applyAction(run, { type: 'finishFight' });
            break;
          case 'reward':
            run = applyAction(run, { type: 'takeReward', index: 0 });
            break;
          case 'shop': {
            const buy = shopView(run)!.items.find((i) => i.canBuy);
            if (buy) run = applyAction(run, { type: 'buyCard', index: buy.index });
            else if (shopView(run)!.removal.canBuy) run = applyAction(run, { type: 'buyRemoval', index: 0 });
            if (shopView(run)!.upgrade.canBuy) run = applyAction(run, { type: 'buyUpgrade', index: upgradeableSlots(run)[0]! });
            run = applyAction(run, { type: 'leaveShop' });
            break;
          }
          case 'event': {
            const ev = currentEvent(run)!;
            if (ev.chosen === null) run = applyAction(run, { type: 'chooseEventOption', index: ev.choices.find((x) => x.available)!.index });
            else if (ev.step?.kind === 'chooseCard') run = applyAction(run, { type: 'pickEventCard', index: pendingCardChoice(run)!.previews[0]!.slot });
            else if (ev.step?.kind === 'takeCard') run = applyAction(run, { type: 'takeEventCard', index: 0 });
            else if (ev.step?.kind === 'fight') run = applyAction(run, { type: 'startFight' });
            else run = applyAction(run, { type: 'leaveEvent' });
            break;
          }
          case 'rest': {
            const slots = upgradeableSlots(run);
            run = restHealAmountOf(run) >= 15 || slots.length === 0 ? applyAction(run, { type: 'restHeal' }) : applyAction(run, { type: 'restUpgrade', index: slots[0]! });
            break;
          }
          case 'floorCleared':
            run = applyAction(run, { type: 'nextFloor' });
            break;
        }
      }
    }
    for (const p of ['map', 'encounter', 'fight', 'reward', 'shop', 'event:choose', 'event:done', 'rest']) expect(seen).toContain(p);
  });
});

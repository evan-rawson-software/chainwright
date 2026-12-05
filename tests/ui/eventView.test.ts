// The event screen's view model, the deck-picker rows and the run's extras in words: all from the
// run module's queries, never re-computed.
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createRun,
  currentEvent,
  pendingCardChoice,
  playerExtras,
  shopView,
  upgradePreview,
  upgradeableSlots,
  withEvents,
  type EventDef,
  type EventEffect,
  type MapNode,
  type RunAction,
  type RunState,
} from '../../src/run';
import { resolveCard, type Content, type DeckEntry } from '../../src/sim';
import { eventLogLine, eventScreen, fightWords } from '../../src/ui/eventView';
import { eventPickRows, pickWords, removalRows, upgradeRows } from '../../src/ui/pickerView';
import { afterFightLabel, bonusWords, extrasSummary, fightOutcome, recapFight, shownFight } from '../../src/ui/runView';
import { advanceTo, multiFloor } from '../run/helpers';
// One-floor wording on explicit one-floor content; the floor-prefixed wording on multiFloor(3).
import { WEAK1 as WEAK } from './oneFloor';

function seedWithRow2(type: MapNode['type'], content: Content): { seed: number; parent: string; node: string } {
  for (let seed = 0; seed < 5000; seed++) {
    const map = createRun(seed, 'kessa', content).map;
    const target = map.nodes.find((n) => n.row === 2 && n.type === type);
    if (!target) continue;
    const parent = map.nodes.find((n) => n.row === 1 && n.next.includes(target.id))!;
    return { seed, parent: parent.id, node: target.id };
  }
  throw new Error(`no seed with a row 2 ${type}`);
}

/** A run at a row 2 event node whose only event is `ev` (after one won fight). */
function atEvent(ev: EventDef, opts: { gold?: number; deck?: DeckEntry[] } = {}): { s: RunState; content: Content } {
  const content = withEvents(WEAK, { events: [ev] });
  const { seed, parent, node } = seedWithRow2('event', content);
  let s = advanceTo(createRun(seed, 'kessa', content), 'map', content);
  for (const a of [{ type: 'chooseNode', nodeId: parent }, { type: 'startFight' }, { type: 'finishFight' }, { type: 'skipReward' }] as RunAction[]) {
    s = applyAction(s, a, content);
  }
  s = { ...s, gold: opts.gold ?? s.gold, deck: opts.deck ?? s.deck };
  s = applyAction(s, { type: 'chooseNode', nodeId: node }, content);
  return { s, content };
}

const choice = (label: string, effects: EventEffect[], extra: Partial<EventDef['choices'][number]> = {}) => ({
  label,
  summary: `${label}: what it does.`,
  effects,
  outcome: `${label} happened.`,
  ...extra,
});
const EV: EventDef = {
  id: 'ui-test',
  name: 'The Test Yard',
  text: 'A scene.',
  choices: [
    choice('Hone', [
      { op: 'upgradeCard', mode: 'choose', filter: { type: 'attack' } },
      { op: 'changeDuration', amountMs: -300, mode: 'same' },
    ]),
    choice('Pick', [{ op: 'addRandomCard', count: 2, choiceOf: 3 }]),
    choice('Spar', [{ op: 'fight', kind: 'normal', standardRewards: false, onWin: [{ op: 'gainGold', amount: 30 }] }]),
    choice('Pay', [{ op: 'loseGold', amount: 500 }], { requires: [{ kind: 'goldAtLeast', amount: 500 }] }),
    choice('Cut', [{ op: 'removeCard', mode: 'choose' }]),
    choice('Wind', [
      { op: 'changeReload', amountMs: -500 },
      { op: 'startingBonus', might: 1, block: 3 },
    ]),
  ],
};
const DECK: DeckEntry[] = ['strike', 'guard', 'slam', { cardId: 'jab', upgraded: true }, 'focus'];

describe('eventScreen', () => {
  it('before choosing: the scene and every choice, unavailable ones with the run’s reason', () => {
    const { s, content } = atEvent(EV, { gold: 10, deck: DECK });
    const m = eventScreen(s, content)!;
    expect(m.name).toBe('The Test Yard');
    expect(m.text).toBe('A scene.');
    expect(m.chosen).toBe(false);
    expect(m.stage.kind).toBe('choose');
    if (m.stage.kind !== 'choose') return;
    expect(m.stage.choices).toEqual(currentEvent(s, content)!.choices);
    const pay = m.stage.choices.find((c) => c.label === 'Pay')!;
    expect(pay.available).toBe(false);
    expect(pay.reason).toMatch(/500 gold/);
    expect(eventScreen(createRun(1, 'kessa'), content)).toBeNull();
  });

  it('a card choice: every card listed, only the eligible ones pickable, with before/after from the run', () => {
    const { s: s0, content } = atEvent(EV, { deck: DECK });
    const s = applyAction(s0, { type: 'chooseEventOption', index: 0 }, content);
    const m = eventScreen(s, content)!;
    expect(m.chosen).toBe(true);
    expect(m.choiceLabel).toBe('Hone');
    expect(m.outcomes).toEqual(['Hone happened.']);
    expect(m.stage.kind).toBe('pickCard');
    if (m.stage.kind !== 'pickCard') return;
    expect(m.stage.words.title).toBe('Choose a card to upgrade');
    expect(m.stage.filterText).toMatch(/^Only attack cards can be chosen\.$/);
    const pending = pendingCardChoice(s, content)!;
    expect(m.stage.rows.map((r) => r.slot)).toEqual([0, 1, 2, 3, 4]);
    expect(m.stage.rows.filter((r) => r.eligible).map((r) => r.slot)).toEqual(pending.eligible);
    const strike = m.stage.rows[0]!;
    expect(strike.after!.name).toBe(pending.previews.find((p) => p.slot === 0)!.after!.name);
    expect(strike.after!.marks.upgraded).toBe(true);
    // Not an Attack, and an Attack already upgraded: listed, not pickable, with a reason.
    expect(m.stage.rows[1]).toMatchObject({ eligible: false, reason: 'Only attack cards can be chosen' });
    expect(m.stage.rows[3]).toMatchObject({ eligible: false, reason: 'Already upgraded' });

    // Pick Strike: upgraded, then 0.3s faster (the "same" effect), shown in the log.
    const after = applyAction(s, { type: 'pickEventCard', index: 0 }, content);
    const done = eventScreen(after, content)!;
    expect(done.stage.kind).toBe('done');
    const strikePlus = resolveCard(after.deck[0]!, content);
    expect(done.log).toEqual([`Strike upgraded to ${resolveCard({ cardId: 'strike', upgraded: true }).name}.`, `${strikePlus.name} now plays in ${(strikePlus.durationMs / 1000).toFixed(1)}s (0.3s faster).`]);
  });

  it('offered cards, twice', () => {
    const { s: s0, content } = atEvent(EV, { deck: DECK });
    let s = applyAction(s0, { type: 'chooseEventOption', index: 1 }, content);
    let m = eventScreen(s, content)!;
    expect(m.stage).toMatchObject({ kind: 'takeCard', remaining: 2 });
    if (m.stage.kind !== 'takeCard') return;
    expect(m.stage.offer).toHaveLength(3);
    const first = m.stage.offer[1]!.name;
    s = applyAction(s, { type: 'takeEventCard', index: 1 }, content);
    m = eventScreen(s, content)!;
    expect(m.stage).toMatchObject({ kind: 'takeCard', remaining: 1 });
    expect(m.log).toEqual([`${first} added to your deck, at position 6.`]);
  });

  it('an event fight: the step, then after the win the fight is still shown before the event goes on', () => {
    const { s: s0, content } = atEvent(EV, { deck: DECK });
    let s = applyAction(s0, { type: 'chooseEventOption', index: 2 }, content);
    const m = eventScreen(s, content)!;
    expect(m.stage).toMatchObject({ kind: 'fight', title: 'A fight' });
    expect(shownFight(s)).toBeNull();
    s = applyAction(s, { type: 'startFight' }, content);
    expect(shownFight(s)).toBe(s.history[s.history.length - 1]);
    expect(afterFightLabel(s.history[s.history.length - 1]!)).toBe('Back to the event');
    s = applyAction(s, { type: 'finishFight' }, content);
    // No card reward: the run is back in the event, which opens with the fight's recap.
    expect(s.phase).toBe('event');
    const f = shownFight(s)!;
    expect(f).toBe(s.history[s.history.length - 1]);
    expect(f.eventId).toBe('ui-test');
    expect(recapFight(s)).toBe(f);
    const o = fightOutcome(f, s.map.rows, content);
    expect(o.eventName).toBe('The Test Yard');
    expect(o.where).toMatch(/^The Test Yard, row 2/);
    // On a run of several floors the same fight is placed on its floor.
    const three = withEvents(multiFloor(3), { events: [EV] });
    expect(fightOutcome({ ...f, enemyId: `${f.enemyId}-f1` }, s.map.rows, three).where).toBe('Floor 1 · The Test Yard, row 2 of 9');
    expect(o.gold).toBe(0);
    const done = eventScreen(s, content)!;
    expect(done.stage.kind).toBe('done');
    expect(done.log[0]).toMatch(/^You beat .+\.$/);
    expect(done.log[1]).toBe('Gained 30 gold.');
    // Once the player leaves the event, there is no fight to show.
    expect(shownFight(applyAction(s, { type: 'leaveEvent' }, content))).toBeNull();
    expect(recapFight(applyAction(s, { type: 'leaveEvent' }, content))).toBeNull();
  });

  it('a removal confirms; permanent extras are described from playerExtras', () => {
    const { s: s0, content } = atEvent(EV, { deck: DECK });
    const s = applyAction(s0, { type: 'chooseEventOption', index: 4 }, content);
    const m = eventScreen(s, content)!;
    if (m.stage.kind !== 'pickCard') throw new Error('expected a card choice');
    expect(m.stage.words.confirms).toBe(true);
    expect(m.stage.rows.every((r) => r.eligible && r.after === null)).toBe(true);

    const w = applyAction(s0, { type: 'chooseEventOption', index: 5 }, content);
    const e = extrasSummary(w, content);
    expect(playerExtras(w, content).reloadMs).toBe(2500);
    expect(e).toEqual({ bonus: '3 Block and 1 Might', reload: '2.5s (usually 3.0s)' });
    expect(eventScreen(w, content)!.log).toEqual(['Your reload now takes 2.5s (it was 3.0s).', 'For the rest of the run you start every fight with 3 Block and 1 Might.']);
    expect(extrasSummary(s0, content)).toEqual({ bonus: null, reload: null });
  });
});

describe('words', () => {
  it('bonusWords', () => {
    expect(bonusWords({})).toBe('');
    expect(bonusWords(undefined)).toBe('');
    expect(bonusWords({ might: 2 })).toBe('2 Might');
    expect(bonusWords({ block: 5, thorns: 1, energy: 2 })).toBe('5 Block, 1 Thorns and 2 extra energy');
  });
  it('fightWords', () => {
    expect(fightWords({ op: 'fight', kind: 'elite', standardRewards: true, enemyBonus: { block: 5 } }).text).toMatch(
      /elite.*5 Block.*usual gold and a card reward.*Losing ends the run\./,
    );
    expect(fightWords({ op: 'fight', kind: 'normal', standardRewards: false }).text).toMatch(/no gold and offers no card/);
  });
  it('pickWords for each op', () => {
    expect(pickWords('removeCard', null).confirms).toBe(true);
    expect(pickWords('transformCard', null).confirms).toBe(true);
    expect(pickWords('upgradeCard', null).confirms).toBe(false);
    expect(pickWords('duplicateCard', null).title).toBe('Choose a card to copy');
    expect(pickWords('changeDuration', 500).title).toBe('Choose a card to make 0.5s slower');
    expect(pickWords('changeDuration', -200).title).toBe('Choose a card to make 0.2s faster');
  });
  it('log lines', () => {
    expect(eventLogLine({ kind: 'health', amount: -4 }, WEAK)).toBe('Lost 4 health.');
    expect(eventLogLine({ kind: 'health', amount: 7 }, WEAK)).toBe('Healed 7 health.');
    // A heal at full health is logged as 0: say so, never "Healed 0 health."
    expect(eventLogLine({ kind: 'health', amount: 0 }, WEAK)).toBe('Already at full health: no health gained.');
    expect(eventLogLine({ kind: 'maxHealth', amount: 5 }, WEAK)).toBe('Maximum health raised by 5.');
    expect(eventLogLine({ kind: 'gold', amount: -20 }, WEAK)).toBe('Paid 20 gold.');
    expect(eventLogLine({ kind: 'chance', index: 0, outcome: 'Lucky.' }, WEAK)).toBeNull();
    expect(eventLogLine({ kind: 'cardTransformed', before: 'strike', after: 'guard', slot: 0 }, WEAK)).toBe('Strike became Guard.');
    expect(eventLogLine({ kind: 'cardDuplicated', entry: 'strike', slot: 3 }, WEAK)).toBe('Strike copied; the copy is at position 4.');
  });
});

describe('picker rows', () => {
  it('rest site: upgradeable cards with their upgrade from upgradePreview; upgraded ones disabled', () => {
    const run = { ...createRun(1, 'kessa'), deck: DECK };
    const rows = upgradeRows(run.deck, upgradeableSlots(run), WEAK);
    expect(rows.filter((r) => r.eligible).map((r) => r.slot)).toEqual(upgradeableSlots(run));
    expect(rows[0]!.after!.name).toBe(upgradePreview('strike').after.name);
    expect(rows[3]).toMatchObject({ eligible: false, reason: 'Already upgraded', after: null });
  });
  it('shop removal: all or nothing, with the shop’s reason', () => {
    const removal = { price: 60, bought: true, canBuy: false, reason: 'Already bought on this visit' };
    expect(removalRows(DECK, removal, WEAK).every((r) => !r.eligible && r.reason === 'Already bought on this visit')).toBe(true);
    expect(removalRows(DECK, { ...removal, bought: false, canBuy: true, reason: null }, WEAK).every((r) => r.eligible)).toBe(true);
    void shopView;
  });
  it('event rows mark slots this effect already chose', () => {
    const { s: s0, content } = atEvent(EV, { deck: DECK });
    const s = applyAction(s0, { type: 'chooseEventOption', index: 0 }, content);
    // As the run reports it once slot 0 was taken by a two-card effect: no longer eligible.
    const p = pendingCardChoice(s, content)!;
    const later = { ...p, eligible: p.eligible.filter((x) => x !== 0), previews: p.previews.filter((x) => x.slot !== 0) };
    const rows = eventPickRows(s.deck, later, [0], content);
    expect(rows[0]).toMatchObject({ eligible: false, reason: 'Already chosen' });
    expect(rows[2]!.eligible).toBe(true);
  });
});

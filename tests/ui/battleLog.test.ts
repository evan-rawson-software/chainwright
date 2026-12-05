// Turning the event log into sentences and floating feedback, and the forecast into markers.
import { describe, expect, it } from 'vitest';
import { forecastPass, getCard, simulateBattle, type BattleResult, type DeckEntry } from '../../src/sim';
import { buildLog, floatsFor, visibleLog, type LogEntry } from '../../src/ui/battleLog';
import { cardView } from '../../src/ui/cardView';
import { forecastNotes, forecastSummary, readsHealth, tileAriaLabel } from '../../src/ui/forecastView';
import { fight } from '../sim/helpers';

/** Hack's step: 1 damage for each this much health missing (a tuning number, read from the content). */
const HACK_PER = ((getCard('hack').effect[0] as { amount: { div: number } }).amount).div;

function logOf(r: BattleResult): LogEntry[] {
  return buildLog(r.events, { names: { a: 'You', b: 'Foe' }, plays: { a: r.schedule.a.plays, b: r.schedule.b.plays } });
}
const lines = (log: LogEntry[], untilMs: number): string[] =>
  log.filter((l) => l.t <= untilMs).map((l) => `${l.t} ${l.who}: ${l.text}`);

describe('buildLog', () => {
  it('describes plays with their effects, fizzles with the energy they had, and Thorns', () => {
    // You: Prime (0.0s), Heavy Blow fizzles at 0.5s (1.5 energy), Guard.
    // Foe: Spiked Plate, Shield Wall, Thousand Cuts.
    const r = fight(['prime', 'heavy-blow', 'guard'], ['spiked-plate', 'shield-wall', 'thousand-cuts']);
    const log = logOf(r);
    expect(lines(log, 1500)).toEqual([
      '0 You: Prime: next Attack deals double',
      '0 Foe: Spiked Plate: gain 2 Thorns',
      '500 You: Heavy Blow fizzled: needed 2 energy, had 1.5',
      '1500 Foe: Shield Wall: gain 8 Block',
    ]);
    expect(log.find((l) => l.text.includes('fizzled'))!.tone).toBe('fizzle');
  });

  it('groups multi-hit attacks, blocked damage, Primed and the Thorns that hit back', () => {
    const r = fight(['prime', 'strike'], ['spiked-plate', 'guard'], { seed: 1 });
    const strike = logOf(r).find((l) => l.who === 'You' && l.text.startsWith('Strike'))!;
    // Strike at 0.5s: 6 doubled by Primed = 12; Spiked Plate's 2 Thorns hit back.
    expect(strike.text).toMatch(/^Strike, Primed: 12 damage/);
    expect(strike.text).toMatch(/Thorns hits you for 2/);
    const twin = logOf(fight(['twin-strike'], ['guard'])).find((l) => l.text.startsWith('Twin Strike'))!;
    expect(twin.text).toBe('Twin Strike: 2 hits for 6 damage (all blocked)');
  });

  it('names met conditions, Chain and Echo', () => {
    const log = logOf(fight(['strike', 'quick-jab', 'echo'], ['jab']));
    const jab = log.find((l) => l.text.startsWith('Quick Jab'))!;
    expect(jab.text).toBe('Quick Jab, Link: 7 damage, Chain 1');
    const echo = log.find((l) => l.text.startsWith('Echo'))!;
    expect(echo.text).toBe('Echo (repeats Quick Jab, Link): 7 damage');
    const lonely = logOf(fight(['echo', 'strike'], ['jab'])).find((l) => l.text.startsWith('Echo'))!;
    expect(lonely.text).toBe('Echo: nothing to repeat');
  });

  // DESIGN.md 3.4: a card whose amounts read a value source says what it read; the amount is the
  // simulation's own (from its events).
  describe('value sources', () => {
    const withDecks = (a: DeckEntry[], b: DeckEntry[], bHealth = 400): { r: BattleResult; log: LogEntry[] } => {
      const r = simulateBattle({ seed: 1, a: { deck: a, health: 400, maxHealth: 400 }, b: { deck: b, health: bHealth, maxHealth: bHealth } });
      const log = buildLog(r.events, { names: { a: 'You', b: 'Foe' }, plays: { a: r.schedule.a.plays, b: r.schedule.b.plays }, decks: { a, b } });
      return { r, log };
    };
    const mine = (log: LogEntry[], name: string): LogEntry[] => log.filter((l) => l.who === 'You' && l.text.startsWith(name));

    it('for each Reload: the count grows each pass, upgraded or not, and the damage is the simulation’s', () => {
      const deck: DeckEntry[] = ['long-siege', { cardId: 'long-siege', upgraded: true, durationDeltaMs: -500 }];
      const { r, log } = withDecks(deck, ['focus']);
      const plain = mine(log, 'Long Siege (');
      const up = mine(log, 'Long Siege+ (');
      expect(plain.slice(0, 3).map((l) => l.reads)).toEqual([['no Reloads yet'], ['1 Reload'], ['2 Reloads']]);
      expect(up.slice(0, 3).map((l) => l.reads)).toEqual([['no Reloads yet'], ['1 Reload'], ['2 Reloads']]);
      // Long Siege: 10 plus 4 for each Reload; Long Siege+: 12 plus 5 (DESIGN.md numbers, read from the events).
      const hits = (i: number): number => r.events.filter((e) => e.kind === 'hit' && e.source === 'a' && e.t === plain[i]!.t).reduce((s, e) => s + (e.kind === 'hit' ? e.amount : 0), 0);
      expect(plain[0]!.text).toBe(`Long Siege (no Reloads yet): ${hits(0)} damage`);
      expect(plain[2]!.text).toBe(`Long Siege (2 Reloads): ${hits(2)} damage`);
      expect(hits(2)).toBeGreaterThan(hits(0));
      expect(plain[2]!.effect).toBe(`${hits(2)} damage`);
      expect(plain[2]!.playIndex).toBe(r.schedule.a.plays.find((p) => p.pass === 3 && p.slot === 0)!.index);
    });
    it('cards before, the next card’s cost (resolved: an upgrade can change it) and your Thorns', () => {
      const deck: DeckEntry[] = ['spiked-plate', 'tempo-cut', 'wind-up', { cardId: 'battle-trance', upgraded: true }, 'barbed-retort', 'coiled-stance'];
      const { log } = withDecks(deck, ['focus']);
      expect(mine(log, 'Tempo Cut')[0]!.text).toMatch(/^Tempo Cut \(1 card before it\): \d+ damage$/);
      expect(mine(log, 'Wind-Up')[0]!.reads).toEqual(['next card costs 1']);
      expect(mine(log, 'Barbed Retort')[0]!.reads).toEqual(['2 Thorns']);
      expect(mine(log, 'Coiled Stance')[0]!.reads).toEqual(['no next card (counts as 0)']);
      // Without the decks, the next card's cost is left out rather than guessed.
      const r = simulateBattle({ seed: 1, a: { deck, health: 400, maxHealth: 400 }, b: { deck: ['focus'], health: 400, maxHealth: 400 } });
      const bare = buildLog(r.events, { names: { a: 'You', b: 'Foe' }, plays: { a: r.schedule.a.plays, b: r.schedule.b.plays } });
      expect(mine(bare, 'Wind-Up')[0]!.reads).toEqual([]);
      expect(mine(bare, 'Tempo Cut')[0]!.reads).toEqual(['1 card before it']);
    });
    it('a Primed Pincer as a Closer says it used the Primed, and sets a fresh one', () => {
      const { log } = withDecks(['prime', 'pincer'], ['focus']);
      const p = mine(log, 'Pincer');
      expect(p[0]!.text).toMatch(/^Pincer, Closer, Primed: \d+ damage, next Attack deals double$/);
      expect(p[1]!.text).toMatch(/^Pincer, Closer, Primed: /);
    });
    it('an Echo reads its own place with the repeated card’s effect', () => {
      const { log } = withDecks(['jab', 'tempo-cut', 'echo'], ['focus']);
      expect(mine(log, 'Echo')[0]!.text).toMatch(/^Echo \(repeats Tempo Cut; 2 cards before it\): \d+ damage$/);
      expect(mine(log, 'Tempo Cut')[0]!.reads).toEqual(['1 card before it']);
    });
    it('the health you are missing, as the card worked its amounts out, and Bloodied by name (DESIGN.md 3.3, 3.4)', () => {
      // You at 30 of 70: Hack reads 40 missing; Bloodletting's own loss is counted by the Hack after
      // it; Cleave is Bloodied. With the maximum health given, the log says what was read.
      const a: DeckEntry[] = ['hack', 'bloodletting', 'hack', 'echo', 'cleave'];
      const r = simulateBattle({ seed: 1, a: { deck: a, health: 30, maxHealth: 70 }, b: { deck: ['focus'], health: 400, maxHealth: 400 } });
      const ctx = { names: { a: 'You', b: 'Foe' }, plays: { a: r.schedule.a.plays, b: r.schedule.b.plays }, decks: { a, b: ['focus'] as DeckEntry[] } };
      const log = buildLog(r.events, { ...ctx, maxHealth: { a: 70, b: 400 } });
      const lose = (getCard('bloodletting').effect[0] as { amount: number }).amount;
      expect(mine(log, 'Hack')[0]!.reads).toEqual(['40 health missing']);
      expect(mine(log, 'Hack')[1]!.reads).toEqual([`${40 + lose} health missing`]);
      expect(mine(log, 'Hack')[0]!.text).toMatch(/^Hack \(40 health missing\): \d+ damage$/);
      expect(mine(log, 'Echo')[0]!.text).toMatch(new RegExp(`^Echo \\(repeats Hack; ${40 + lose} health missing\\): \\d+ damage$`));
      expect(mine(log, 'Cleave')[0]!.text).toMatch(/^Cleave, Bloodied: \d+ damage$/);
      // Without the maximum health, the reading is left out rather than guessed.
      expect(mine(buildLog(r.events, ctx), 'Hack')[0]!.reads).toEqual([]);
    });
    it('cards that read nothing, fizzles and other lines carry no readings', () => {
      const { log } = withDecks(['strike', 'avalanche'], ['focus']);
      for (const l of log) expect(l.reads).toEqual([]);
      expect(log.find((l) => l.tone === 'fizzle')!.effect).toBeNull();
      expect(log.find((l) => l.tone === 'pulse')!.playIndex).toBeNull();
    });
  });

  it('reports reloads, poison, defeat; leaves out block decay', () => {
    const r = fight(['envenom'], ['jab'], { bHealth: 10 });
    const log = logOf(r);
    expect(log.some((l) => /^Reload: 3\.0s, then pass 2 starts$/.test(l.text))).toBe(true);
    expect(log.some((l) => l.who === 'Foe' && /^Poison deals 2 \(Poison now 1\)$/.test(l.text))).toBe(true);
    expect(log.some((l) => l.tone === 'end')).toBe(true);
    expect(log.some((l) => l.text.toLowerCase().includes('decay'))).toBe(false);
  });

  it('covers every play exactly once and stays in time order', () => {
    const r = fight(['lunge', 'quick-jab', 'flourish', 'overload', 'bide'], ['parry', 'riposte', 'flourish', 'quick-jab', 'parry', 'crescendo']);
    const log = logOf(r);
    const plays = r.schedule.a.plays.length + r.schedule.b.plays.length;
    const playLines = log.filter((l) => l.tone === 'normal' || l.tone === 'fizzle');
    expect(playLines.length).toBe(plays);
    for (let i = 1; i < log.length; i++) expect(log[i]!.eventIndex).toBeGreaterThan(log[i - 1]!.eventIndex);
  });

  it('visibleLog shows what has happened, newest first', () => {
    const r = fight(['strike', 'guard'], ['jab']);
    const log = logOf(r);
    expect(visibleLog(log, 0, 5)).toEqual([]);
    const all = visibleLog(log, r.events.length, 100);
    expect(all.length).toBe(log.length);
    expect(all[0]).toBe(log[log.length - 1]);
    expect(visibleLog(log, r.events.length, 3).length).toBe(3);
  });
});

describe('floatsFor', () => {
  it('sums damage per side and reports Block and fizzles', () => {
    const r = fight(['twin-strike', 'heavy-blow'], ['guard']);
    const at0 = r.events.filter((e) => e.t === 0).length;
    expect(floatsFor(r.events, 0, at0)).toEqual([
      { side: 'b', text: 'Blocked 6', tone: 'block' },
      { side: 'b', text: '+6 Block', tone: 'block' },
    ]);
    const r2 = fight(['prime', 'heavy-blow', 'guard'], ['jab']);
    const fz = r2.events.findIndex((e) => e.kind === 'play' && e.fizzled);
    expect(fz).toBeGreaterThan(0);
    expect(floatsFor(r2.events, fz, fz + 1)).toEqual([{ side: 'a', text: 'Fizzled', tone: 'fizzle' }]);
  });
});

describe('forecast notes', () => {
  const deck = ['quick-jab', 'parry', 'riposte', 'overload', 'echo', 'last-word'];
  const f = forecastPass(deck);
  const cards = deck.map((id) => getCard(id));
  const notes = forecastNotes(cards, f);

  it('marks unmet Links with a reason', () => {
    expect(notes[0]!.condition).toEqual({ met: false, label: 'Link off' });
    expect(notes[0]!.why).toMatch(/first in the pass/);
  });
  it('marks met conditions', () => {
    expect(notes[2]!.condition).toEqual({ met: true, label: 'Link on' });
    expect(notes[5]!.condition).toEqual({ met: true, label: 'Closer on' });
  });
  it('marks fizzles with energy available vs cost', () => {
    expect(notes[3]!.fizzle).toEqual({ needUnits: 1000, hadUnits: 500 });
    expect(notes[3]!.why).toBe('It costs at least 1 energy and you will have 0.5 when it starts.');
  });
  it('explains an Echo after a fizzle', () => {
    expect(notes[4]!.echo).toBe('Echoes nothing');
    expect(notes[4]!.why).toMatch(/Overload, fizzles/);
  });
  it('explains an Echo with nothing to repeat: first card, after a fizzle, after an empty Echo', () => {
    const d = ['echo', 'echo'];
    const n = forecastNotes(d.map((id) => getCard(id)), forecastPass(d));
    expect(n.map((x) => x.echo)).toEqual(['Echoes nothing', 'Echoes nothing']);
    expect(n[0]!.why).toBe('It is first in the pass, so there is nothing before it to repeat.');
    expect(n[1]!.why).toBe('The card before it, Echo, repeats nothing itself, so there is nothing to repeat.');
    expect(notes[4]!.why).toBe('The card before it, Overload, fizzles, so there is nothing to repeat.');
    // An Echo after an Echo that did repeat something repeats it too, with no explanation needed.
    const e = ['strike', 'echo', 'echo'];
    const m = forecastNotes(e.map((id) => getCard(id)), forecastPass(e));
    expect(m[2]).toMatchObject({ echo: 'Echoes Strike', why: null });
  });
  it('summarises the pass', () => {
    const s = forecastSummary(cards, f);
    expect(s.passLabel).toBe('4.0s + 3.0s reload');
    expect(s.fizzles).toBe(1);
    expect([s.conditionsMet, s.conditionsTotal]).toEqual([2, 3]);
  });
  it('explains Opener, Closer and Link-after-wrong-type', () => {
    const d = ['focus', 'lunge', 'quick-jab', 'last-word', 'guard'];
    const n = forecastNotes(
      d.map((id) => getCard(id)),
      forecastPass(d),
    );
    expect(n[1]!.condition!.label).toBe('Opener off');
    expect(n[2]!.condition!.label).toBe('Link on');
    expect(n[3]!.condition!.label).toBe('Closer off');
    expect(n[3]!.why).toMatch(/last card/);
    const g = forecastNotes([getCard('parry'), getCard('quick-jab')], forecastPass(['parry', 'quick-jab']));
    expect(g[1]!.why).toBe('It follows a Guard. Its Link needs an Attack before it.');
  });

  // DESIGN.md 3.4: the Part B value sources, as they read on the first pass.
  it('reads the next card’s cost, and explains a 0 from the card’s place', () => {
    const d = ['wind-up', 'avalanche', 'set-feet', 'overload', 'coiled-stance', 'jab', 'tincture'];
    const n = forecastNotes(d.map((id) => getCard(id)), forecastPass(d));
    // The amount is the forecast's (Wind-Up: energy equal to the next card's cost).
    expect(n[0]).toMatchObject({ value: { label: 'Next costs 3: adds 3 energy', ok: true, detail: 'The next card, Avalanche, costs 3. That adds 3 energy.' }, why: null });
    expect(n[0]!.value!.marker).toBe('Adds 3 energy');
    // Positional notes with nothing to compute keep their label on the tile.
    expect(n[6]!.value!.marker).toBe('No next card');
    expect(n[2]!.value).toMatchObject({ label: 'Next costs All', ok: false });
    expect(n[2]!.why).toBe('The next card, Overload, costs all your energy, which counts as 0 for the next card’s cost.');
    expect(n[4]!.why).toBe('The next card, Jab, costs 0, so the next card’s cost adds nothing.');
    expect(n[6]!.value).toMatchObject({ label: 'No next card', ok: false });
    expect(n[6]!.why).toMatch(/last in the deck/);
    // Cards that do not read a value source have none.
    expect(n[1]!.value).toBeNull();
  });
  it('counts the cards before, and grows with Reloads', () => {
    const d = ['tempo-cut', 'jab', 'jab', 'unbroken-line', 'long-game', 'rear-guard'];
    const n = forecastNotes(d.map((id) => getCard(id)), forecastPass(d));
    expect(n[0]!.value).toMatchObject({ label: '0 cards before', ok: false });
    expect(n[0]!.why).toBe('It is first in the deck, so it counts no cards before it.');
    expect(n[3]).toMatchObject({ value: { label: '3 cards before: adds 9 damage', ok: true }, why: null });
    expect(n[4]).toMatchObject({ value: { label: 'Grows each Reload', ok: true }, why: null });
    expect(n[4]!.value!.detail).toMatch(/^It counts 0 Reloads on the first pass, 1 on the second, 2 on the third/);
    expect(n[4]!.value!.detail).toMatch(/On the first pass it comes to 0 damage\.$/);
    expect(n[5]!.value!.detail).toBe('It counts the 5 cards ahead of it in your deck. That adds 5 Block, for 8 Block in all.');
    expect(forecastNotes([getCard('jab'), getCard('rear-guard')], forecastPass(['jab', 'rear-guard']))[1]!.value!.label).toBe('1 card before: adds 1 Block');
  });
  it('upgraded and duration-changed cards: the next card’s cost is its resolved cost, and a duration change reads nothing new', () => {
    // Battle Trance+ costs 1 (Battle Trance costs 2): Wind-Up reads the upgraded cost.
    const d = ['wind-up', { cardId: 'battle-trance', upgraded: true }, { cardId: 'tempo-cut', durationDeltaMs: 500 }] as const;
    const cards = d.map((e) => cardView(e));
    const n = forecastNotes(cards, forecastPass([...d]));
    expect(n[0]!.value).toMatchObject({ label: 'Next costs 1: adds 1 energy', detail: 'The next card, Battle Trance+, costs 1. That adds 1 energy.' });
    expect(n[1]!.value!.label).toBe('Grows each Reload');
    expect(n[1]!.value!.detail).toMatch(/On the first pass it comes to 2 Might\.$/);
    expect(n[2]!.value).toMatchObject({ label: '2 cards before: adds 2 damage', ok: true });
  });
  it('an Echo repeating a card that reads its place counts from its own place (DESIGN.md 3.4)', () => {
    const d = ['jab', 'tempo-cut', 'echo'];
    const n = forecastNotes(d.map((id) => getCard(id)), forecastPass(d));
    expect(n[2]).toMatchObject({ echo: 'Echoes Tempo Cut', value: { label: '2 cards before: adds 2 damage', ok: true }, why: null });
    expect(n[2]!.value!.detail).toBe(
      'It repeats Tempo Cut from its own place. It counts the 2 cards ahead of it in your deck. That adds 2 damage, for 5 damage in all.',
    );
    // Echo last, repeating Coiled Stance: there is no card after the Echo, so it adds nothing.
    const e = ['coiled-stance', 'echo'];
    const m = forecastNotes(e.map((id) => getCard(id)), forecastPass(e));
    expect(m[1]).toMatchObject({ echo: 'Echoes Coiled Stance', value: { label: 'No next card', ok: false } });
    expect(m[1]!.why).toMatch(/^It repeats Coiled Stance from its own place\. It is last in the deck/);
  });
  it('Thorns and a met condition: Barbed Retort reads your Thorns; a fizzle or a failed Link keeps its own reason', () => {
    const d = ['barbed-retort', 'avalanche', 'tempo-cut'];
    const n = forecastNotes(d.map((id) => getCard(id)), forecastPass(d));
    // Nothing gives Thorns: the reading adds nothing, and the note says why.
    expect(n[0]!.value).toMatchObject({ label: 'No Thorns', ok: false });
    expect(n[0]!.why).toMatch(/Nothing in your deck or your starting bonus gives you Thorns/);
    // A Thorns card anywhere in the deck, or starting Thorns, makes it a plain reading.
    const t = ['barbed-retort', 'spiked-plate'];
    // Spiked Plate comes after it: 0 Thorns on the first pass, so no amount in the label, but the
    // Thorns carry into the next pass, so it is not flagged.
    const tn = forecastNotes(t.map((id) => getCard(id)), forecastPass(t))[0]!;
    expect(tn).toMatchObject({ value: { label: 'Reads your Thorns', ok: true }, why: null });
    expect(tn.value!.detail).toMatch(/On the first pass it reads 0 Thorns, which adds 0 damage, for 5 damage in all\.$/);
    const b = forecastNotes([getCard('barbed-retort')], forecastPass(['barbed-retort'], { bonus: { thorns: 2 } }), undefined, { bonus: { thorns: 2 } });
    expect(b[0]!.value).toMatchObject({ label: 'Reads your Thorns: adds 4 damage', ok: true });
    expect(b[0]!.value!.marker).toBe('Adds 4 damage');
    expect(tn.value!.marker).toBe('Reads your Thorns');
    expect(n[1]!.fizzle).not.toBeNull();
    expect(n[2]!.value).toMatchObject({ label: '2 cards before: adds 2 damage', ok: true });
    // A failed Link's reason wins over a value note.
    const e = ['guard', 'measured-cut', 'jab', 'seeping-wound'];
    const m = forecastNotes(e.map((id) => getCard(id)), forecastPass(e));
    expect(m[1]!.why).toMatch(/Link needs a Skill/);
  });
  it('flags a card whose source adds nothing where it stands, with the forecast’s amount (Cumulative Dose)', () => {
    // 1 Poison, plus 1 for each 2 cards before: with 1 card before, the source adds 0.
    const d = ['jab', 'cumulative-dose', 'jab', 'cumulative-dose'];
    const f = forecastPass(d);
    const n = forecastNotes(d.map((id) => getCard(id)), f);
    expect(n[1]).toMatchObject({ value: { label: '1 card before: adds 0 Poison', ok: false, marker: 'Adds 0 Poison' } });
    expect(n[1]!.why).toBe('It counts the 1 card ahead of it, which is too few to add anything yet: move it later in the deck.');
    expect(n[3]).toMatchObject({ value: { label: '3 cards before: adds 1 Poison', ok: true }, why: null });
    expect(n[3]!.value!.detail).toBe('It counts the 3 cards ahead of it in your deck. That adds 1 Poison, for 2 Poison in all.');
    // The note's numbers are the forecast's own.
    expect(f.cards[3]!.effects[0]).toMatchObject({ op: 'poison', amount: 2, source: { ref: 'cardsBefore', read: 3, adds: 1 } });
  });
  it('the flag follows the upgraded, duration-changed or Echoed card as the simulation resolved it', () => {
    // Cumulative Dose+ (2, plus 1 for each 2 cards before) still adds 0 with 1 card before; a duration
    // change does not alter that.
    const d = ['jab', { cardId: 'cumulative-dose', upgraded: true, durationDeltaMs: -300 }, 'echo'] as const;
    const n = forecastNotes(d.map((e) => cardView(e)), forecastPass([...d]));
    expect(n[1]).toMatchObject({ value: { label: '1 card before: adds 0 Poison', ok: false } });
    // The Echo repeats it from slot 2: 2 cards before, adds 1, for 3 Poison in all.
    expect(n[2]).toMatchObject({ echo: 'Echoes Cumulative Dose+', value: { label: '2 cards before: adds 1 Poison', ok: true }, why: null });
    expect(n[2]!.value!.detail).toMatch(/That adds 1 Poison, for 3 Poison in all\.$/);
    // An Echo whose place adds nothing is flagged on the Echo: Echo at slot 1 repeating Cumulative Dose.
    const e = ['cumulative-dose', 'echo'];
    const m = forecastNotes(e.map((id) => getCard(id)), forecastPass(e));
    expect(m[1]).toMatchObject({ echo: 'Echoes Cumulative Dose', value: { label: '1 card before: adds 0 Poison', ok: false } });
    expect(m[1]!.why).toMatch(/^It repeats Cumulative Dose from its own place\. It counts the 1 card ahead of it, which is too few/);
  });
  it('Bloodied and missing health at the health the forecast is given, and saying which (DESIGN.md 3.3, 3.4)', () => {
    const d = ['hack', 'cleave'];
    const cards = d.map((id) => getCard(id));
    const full = forecastNotes(cards, forecastPass(d), undefined, {});
    expect(full[0]!.value).toMatchObject({ label: '0 health missing: adds 0 damage', ok: true });
    expect(full[0]!.value!.detail).toMatch(/The forecast starts from full health, with what your cards lose or heal before it, so it reads 0 health missing/);
    expect(full[1]!.condition).toEqual({ met: false, label: 'Not Bloodied' });
    expect(full[1]!.why).toMatch(/^Bloodied needs you at half your maximum health or below when it starts\. The forecast starts from full health, and you are still above half/);
    const hurt = { health: 30, maxHealth: 70 };
    const n = forecastNotes(cards, forecastPass(d, hurt), undefined, hurt);
    expect(n[0]!.value!.label).toBe(`40 health missing: adds ${Math.floor(40 / HACK_PER)} damage`);
    expect(n[0]!.value!.detail).toMatch(/The forecast starts from your current health, 30 of 70, with what your cards lose or heal before it, so it reads 40 health missing/);
    expect(n[1]).toMatchObject({ condition: { met: true, label: 'Bloodied' }, why: null });
    const above = { health: 36, maxHealth: 70 };
    expect(forecastNotes(cards, forecastPass(d, above), undefined, above)[1]!.why).toMatch(/your current health, 36 of 70, and you are still above half/);
    expect(readsHealth(d)).toBe(true);
    expect(readsHealth(['strike', 'guard'])).toBe(false);
  });
  it('a repeat of a card that reads health says what it read, and whether it is Bloodied (DESIGN.md 3.3, 3.4)', () => {
    // Extra energy so Rehearse (cost 2) does not fizzle.
    const hurt = { health: 30, maxHealth: 70, bonus: { energy: 2 } };
    for (const rep of ['echo', 'rehearse', 'encore']) {
      const d = ['hack', rep];
      const n = forecastNotes(d.map((id) => getCard(id)), forecastPass(d, hurt), undefined, hurt);
      expect(n[1]).toMatchObject({ echo: 'Echoes Hack', value: { label: `40 health missing: adds ${Math.floor(40 / HACK_PER)} damage`, ok: true }, why: null });
      expect(n[1]!.value!.detail).toMatch(/^It repeats Hack, reading the health you are missing when the repeat plays\. .*30 of 70.*40 health missing/);
      // Cleave's Bloodied line is repeated as Cleave played: on at 30 of 70, off at full health.
      const c = ['cleave', rep];
      const on = forecastNotes(c.map((id) => getCard(id)), forecastPass(c, hurt), undefined, hurt);
      expect(on[1]).toMatchObject({ echo: 'Echoes Cleave, Bloodied', why: null });
      const off = forecastNotes(c.map((id) => getCard(id)), forecastPass(c, { bonus: hurt.bonus }), undefined, { bonus: hurt.bonus });
      expect(off[1]!.echo).toBe('Echoes Cleave, not Bloodied');
      expect(off[1]!.why).toMatch(/^It repeats Cleave as it played: Cleave was not Bloodied when it started \(the forecast starts from full health\)/);
    }
  });
  it('says plainly when your own cards would defeat you before a card', () => {
    const d = ['berserk', 'berserk', 'hack'];
    // Berserk loses 4: 4 of 70 is 0 before the second Berserk.
    const at = { health: 4, maxHealth: 70 };
    const n = forecastNotes(d.map((id) => getCard(id)), forecastPass(d, at), undefined, at);
    expect(n.map((x) => x.defeated)).toEqual([false, true, true]);
    expect(n[1]!.why).toBe('Starting from your current health, 4 of 70, the health your own cards before it cost takes you to 0: you would be defeated before this card.');
    expect(n[2]!.why).toBe('You would be defeated before Berserk, earlier in the pass, so this card would not play.');
    // Once defeated, every later card is too, even after a heal brings the forecast above 0 again.
    const healed = ['berserk', 'leeching-strike', 'strike'];
    const at3 = { health: 3, maxHealth: 70 };
    const f = forecastPass(healed, at3);
    expect(f.cards[2]!.healthBefore).toBeGreaterThan(0);
    expect(forecastNotes(healed.map((id) => getCard(id)), f, undefined, at3).map((x) => x.defeated)).toEqual([false, true, true]);
    // At full health (or with no health given) no one is defeated.
    expect(forecastNotes(d.map((id) => getCard(id)), forecastPass(d)).some((x) => x.defeated)).toBe(false);
  });
  it('a tile’s accessible label says every flag, and an unflagged reading only when it is the only note', () => {
    const e = ['cumulative-dose', 'echo'];
    const cards = e.map((id) => getCard(id));
    const m = forecastNotes(cards, forecastPass(e));
    // A flagged Echo: the Echo line and the flag.
    expect(tileAriaLabel(1, 2, cards[1]!, m[1]!)).toBe(
      '2 of 2: Echo, skill. Echoes Cumulative Dose. 1 card before: adds 0 Poison.',
    );
    // A flagged card with no other line, and its marks.
    expect(tileAriaLabel(0, 2, cards[0]!, m[0]!, 'Upgraded')).toBe(
      '1 of 2: Cumulative Dose, skill. 0 cards before. Upgraded',
    );
    // An unflagged Echo reading is not repeated; a lone unflagged reading is said.
    const d = ['jab', 'tempo-cut', 'echo'];
    const dc = d.map((id) => getCard(id));
    const n = forecastNotes(dc, forecastPass(d));
    expect(tileAriaLabel(2, 3, dc[2]!, n[2]!)).toBe('3 of 3: Echo, skill. Echoes Tempo Cut.');
    expect(tileAriaLabel(1, 3, dc[1]!, n[1]!)).toBe(`2 of 3: Tempo Cut, attack. ${n[1]!.value!.label}.`);
    // A condition line with a flagged reading says both; a fizzle says only that.
    const note = { slot: 0, fizzle: null, echo: null, defeated: false, why: 'x', condition: { met: true, label: 'Link on' },
      value: { label: 'No next card', ok: false, detail: 'x', marker: 'No next card' } };
    expect(tileAriaLabel(0, 1, { name: 'X', type: 'attack' }, note)).toBe('1 of 1: X, attack. Link on. No next card.');
    expect(tileAriaLabel(0, 1, { name: 'X', type: 'attack' }, { ...note, fizzle: { needUnits: 2, hadUnits: 1 } })).toBe(
      '1 of 1: X, attack. Will fizzle.',
    );
    // Defeated before the card by the player's own cards says only that.
    expect(tileAriaLabel(0, 1, { name: 'X', type: 'attack' }, { ...note, defeated: true })).toBe('1 of 1: X, attack. Defeated before this card.');
  });
});

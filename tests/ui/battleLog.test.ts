// Turning the event log into sentences and floating feedback, and the forecast into markers.
import { describe, expect, it } from 'vitest';
import { forecastPass, getCard, type BattleResult } from '../../src/sim';
import { buildLog, floatsFor, visibleLog, type LogEntry } from '../../src/ui/battleLog';
import { forecastNotes, forecastSummary } from '../../src/ui/forecastView';
import { fight } from '../sim/helpers';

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
    expect(n[0]).toMatchObject({ value: { label: 'Next costs 3', ok: true, detail: 'The next card, Avalanche, costs 3.' }, why: null });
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
    expect(n[3]).toMatchObject({ value: { label: '3 cards before', ok: true }, why: null });
    expect(n[4]).toMatchObject({ value: { label: 'Grows each Reload', ok: true }, why: null });
    expect(n[5]!.value!.detail).toBe('It counts the 5 cards ahead of it in your deck.');
    expect(forecastNotes([getCard('jab'), getCard('rear-guard')], forecastPass(['jab', 'rear-guard']))[1]!.value!.label).toBe('1 card before');
  });
  it('Thorns and a met condition: Barbed Retort reads no place; a fizzle or a failed Link keeps its own reason', () => {
    const d = ['barbed-retort', 'avalanche', 'tempo-cut'];
    const n = forecastNotes(d.map((id) => getCard(id)), forecastPass(d));
    expect(n[0]!.value).toBeNull();
    expect(n[1]!.fizzle).not.toBeNull();
    expect(n[2]!.value).toMatchObject({ label: '2 cards before', ok: true });
    // A failed Link's reason wins over a value note.
    const e = ['guard', 'measured-cut', 'jab', 'seeping-wound'];
    const m = forecastNotes(e.map((id) => getCard(id)), forecastPass(e));
    expect(m[1]!.why).toMatch(/Link needs a Skill/);
  });
});

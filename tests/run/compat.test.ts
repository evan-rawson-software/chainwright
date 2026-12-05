// Stage 6 compatibility (DESIGN.md 4.9, "Order" and "Saved runs"): adding Vex, Brakka and Odalys
// after the first three characters must leave everything made before them reading the same.
//
// The fixtures were written once by the Stage 5 game (commit ad23922), before any Stage 6 change:
// - stage5-links.json: run links made from sensible-bot runs of Kessa, Orrin and Nettle (with
//   upgraded and retimed cards), each with the decks the Stage 5 decoder read from it;
// - stage5-saves.json: runs saved at several points of whole three-floor runs (with the bundled
//   rivals), each with what the run held when it was saved;
// - stage5-rivals.json: the bundled rival pool as Stage 5 shipped it.
// Never regenerate them: they stand for links, saves and pools already out in the world.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createRun,
  decodeRunLink,
  defaultRivals,
  deserializeRun,
  encodeRunLink,
  RIVAL_CHARACTERS,
  serializeRun,
  validateContributedPool,
  validateRivalList,
  type RivalSnapshot,
} from '../../src/run';
import { defaultContent } from '../../src/sim';
import { advanceTo } from './helpers';

const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as T;
const links = fixture<{ links: { characterId: string; payload: string; name: string; snapshots: RivalSnapshot[] }[] }>('stage5-links.json').links;
const saves = fixture<{
  saves: { characterId: string; phase: string; floor: number; health: number; maxHealth: number; gold: number; deck: unknown[]; actions: number; save: string }[];
}>('stage5-saves.json').saves;
const stage5Rivals = fixture<{ rivals: RivalSnapshot[] }>('stage5-rivals.json').rivals;
const rivalsText = readFileSync(new URL('../../content/rivals.json', import.meta.url), 'utf8');
const stage5Text = readFileSync(new URL('./fixtures/stage5-rivals.json', import.meta.url), 'utf8');

describe('run links made before Stage 6 (DESIGN.md 4.9, "Order")', () => {
  it('the fixtures cover all three earlier characters, with upgraded and retimed cards', () => {
    expect(new Set(links.map((l) => l.characterId))).toEqual(new Set(['kessa', 'orrin', 'nettle']));
    const entries = links.flatMap((l) => l.snapshots.flatMap((s) => s.deck));
    expect(entries.some((e) => typeof e !== 'string' && e.upgraded)).toBe(true);
    expect(entries.some((e) => typeof e !== 'string' && e.durationDeltaMs)).toBe(true);
  });

  it.each(links.map((l, i) => [i, l.characterId, l] as const))('link %i (%s) decodes to exactly the decks it did', (_, __, l) => {
    const r = decodeRunLink(l.payload);
    expect(r).toEqual({ ok: true, name: l.name, snapshots: l.snapshots });
    // And the same decks encode to the same link: the character byte did not move.
    expect(encodeRunLink(l.snapshots, l.name)).toBe(l.payload);
  });

  it('the earlier characters keep their place in the encoding; the new ones come after', () => {
    expect(RIVAL_CHARACTERS).toEqual(['kessa', 'orrin', 'nettle', 'vex', 'brakka', 'odalys']);
    expect(defaultContent.characters.map((c) => c.id)).toEqual(RIVAL_CHARACTERS);
  });

  it('collected rivals stored in a browser, and contributed rivals, read the same', () => {
    const snaps = links.flatMap((l) => l.snapshots);
    // The browser stores collected rivals as this list (src/ui/rivalStore.ts).
    const stored = validateRivalList(JSON.parse(JSON.stringify(snaps)));
    expect(stored.rivals).toEqual(snaps);
    expect([stored.invalid, stored.duplicates]).toEqual([0, 0]);
    // A contributed file holds the same snapshots with their issue numbers (at most three per slot).
    const perSlot = new Map<string, number>();
    const contributed = snaps
      .filter((s) => {
        const k = `${s.characterId}|${s.floor}|${s.row}`;
        perSlot.set(k, (perSlot.get(k) ?? 0) + 1);
        return perSlot.get(k)! <= 3;
      })
      .map((rival, i) => ({ issue: i + 1, rival }));
    const c = validateContributedPool({ rivals: JSON.parse(JSON.stringify(contributed)) });
    expect(c).toEqual({ ok: true, value: contributed });
  });
});

describe('runs saved before Stage 6 (DESIGN.md 4.9, "Saved runs")', () => {
  it('the fixtures cover all three earlier characters on every floor, and finished runs', () => {
    expect(new Set(saves.map((s) => s.characterId))).toEqual(new Set(['kessa', 'orrin', 'nettle']));
    expect(new Set(saves.map((s) => s.floor))).toEqual(new Set([1, 2, 3]));
    expect(saves.some((s) => s.phase === 'over')).toBe(true);
  });

  it.each(saves.map((s, i) => [i, s.characterId, s.phase, s] as const))('save %i (%s, %s) opens as the same run', (_, __, ___, s) => {
    const r = deserializeRun(s.save);
    if (!r.ok) throw new Error(r.error);
    const st = r.state;
    expect({ characterId: st.characterId, phase: st.phase, floor: st.floor, health: st.health, maxHealth: st.maxHealth, gold: st.gold, deck: st.deck, actions: st.actions.length }).toEqual({
      characterId: s.characterId,
      phase: s.phase,
      floor: s.floor,
      health: s.health,
      maxHealth: s.maxHealth,
      gold: s.gold,
      deck: s.deck,
      actions: s.actions,
    });
    // Saving it again writes the very same text (same rivals, actions and state check).
    expect(serializeRun(st)).toBe(s.save);
  });

  it('a save whose replay no longer matches its state check is refused with the clear message, never opened as another run', () => {
    // As a change to the content would make it: same actions, a different resulting state.
    const s = JSON.parse(saves[1]!.save) as { check: string };
    s.check = s.check === '00000000' ? '00000001' : '00000000';
    expect(deserializeRun(JSON.stringify(s))).toEqual({ ok: false, error: 'Saved run does not match this version of the game (its content changed).' });
  });

  it('a new character’s run saves and opens like any other', () => {
    for (const c of ['vex', 'brakka', 'odalys'] as const) {
      let st = createRun(42, c, { bundled: defaultRivals });
      st = advanceTo(st, 'map');
      st = applyAction(st, { type: 'chooseNode', nodeId: st.map.nodes.find((n) => n.row === 1)!.id });
      const r = deserializeRun(serializeRun(st));
      expect(r.ok && r.state).toEqual(st);
    }
  });
});

describe('the bundled rival pool (DESIGN.md 4.9, "Rivals")', () => {
  it('keeps the Stage 5 entries byte for byte, in the same order, and adds the new characters after them', () => {
    const lines = (t: string) => t.split('\n').filter((l) => l.startsWith('    {'));
    const before = lines(stage5Text);
    const now = lines(rivalsText);
    expect(before).toHaveLength(135);
    // The earlier lines are the same; only the last one gains the comma that joins it to the next.
    expect(now.slice(0, 134)).toEqual(before.slice(0, 134));
    expect(now[134]!.replace(/,$/, '')).toBe(before[134]);
    expect(defaultRivals.slice(0, 135)).toEqual(stage5Rivals);
    const added = defaultRivals.slice(135);
    expect(new Set(added.map((s) => s.characterId))).toEqual(new Set(['vex', 'brakka', 'odalys']));
    for (const c of ['vex', 'brakka', 'odalys']) {
      for (let floor = 1; floor <= defaultContent.rules.run.floors; floor++) {
        expect(added.some((s) => s.characterId === c && s.floor === floor), `${c} on floor ${floor}`).toBe(true);
      }
    }
  });
});

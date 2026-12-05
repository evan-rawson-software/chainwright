// DESIGN.md 6.1 (Stage 4 Part A): recorded decks, their legality, the bundled pool, Rival nodes'
// opponents chosen at run start, the rival fight and its reward, and collecting rivals.
import { describe, expect, it } from 'vitest';
import rivalsJson from '../../content/rivals.json';
import { defaultContent, loadContent, type Content, type DeckEntry } from '../../src/sim';
import {
  NODE_TYPE_INFO,
  MAX_COLLECTED_RIVALS,
  MAX_RIVAL_NAME_BYTES,
  RIVAL_NAME_FALLBACK,
  applyAction,
  battleOf,
  createRun,
  currentEnemy,
  currentFight,
  currentNode,
  currentOpponent,
  currentRival,
  defaultRivals,
  generatedRivals,
  fightGoldFor,
  fightOpponent,
  generateMap,
  getNode,
  mergeCollectedRivals,
  planRivals,
  rewardOfferForKind,
  rivalBounds,
  rivalHealthFor,
  rivalKey,
  rivalNodeCounts,
  rivalNodesOf,
  sanitizeRivalName,
  shareableSnapshots,
  validateRivalList,
  validateRivalPool,
  validateRivalSnapshot,
  type RivalSnapshot,
  type RunState,
} from '../../src/run';
import { advanceTo, deepFreeze, nextAction, playRun, toRivalEncounter, towardRival, WEAK } from './helpers';

const snap = (over: Partial<Record<keyof RivalSnapshot, unknown>> = {}): Record<string, unknown> => ({
  characterId: 'kessa',
  floor: 1,
  row: 5,
  deck: ['quick-jab', 'strike', { cardId: 'lunge', upgraded: true }],
  bonus: {},
  reloadMs: 3000,
  name: 'Tamsin Reed',
  ...over,
});
const errorsOf = (raw: unknown, content: Content = defaultContent): string => {
  const r = validateRivalSnapshot(raw, content);
  return r.ok ? '' : r.errors.join('\n');
};
/** Content whose rivals have this health at every floor and row (and, by default, weak scripted enemies). */
const rivalHealthContent = (hp: number, base: Content = WEAK): Content =>
  loadContent({
    cards: base.cards,
    characters: base.characters,
    enemies: base.enemies,
    rules: { ...base.rules, run: { ...base.rules.run, rivals: { ...base.rules.run.rivals, health: [0, 1, 2].map(() => [hp, hp, hp, hp, hp]) } } },
  });

describe('legality bounds', () => {
  it('the depth-independent limits come from the rules; the rest depends on floor and row (legality.test.ts)', () => {
    expect(rivalBounds()).toEqual({ floors: 3, rows: { from: 4, to: 8 }, deckSize: { min: 1, max: 40 }, maxCopies: 6, reloadMs: { min: 1000, max: 3000 } });
  });
});

describe('validateRivalSnapshot (DESIGN.md 6.1 legality)', () => {
  it('accepts a legal snapshot and returns a fresh canonical copy', () => {
    const raw = snap({ floor: 2, row: 8, bonus: { might: 1, energy: 1 }, reloadMs: 2500, deck: ['strike', { cardId: 'slam', durationDeltaMs: 500 }] });
    const r = validateRivalSnapshot(raw);
    expect(r).toEqual({ ok: true, value: raw });
    if (r.ok) {
      expect(r.value).not.toBe(raw);
      expect(r.value.deck).not.toBe(raw.deck);
    }
  });

  it('accepts every snapshot of the bundled pool', () => {
    for (const s of defaultRivals) expect(errorsOf(s)).toBe('');
  });

  it.each([
    ['an unknown card', snap({ deck: ['strike', 'not-a-card'] }), /card 2 is not a card this game knows \("not-a-card"\)/],
    ["another character's card", snap({ deck: ['strike', 'shield-wall'] }), /card 2, Shield Wall, is not one of Kessa's cards or a neutral card/],
    ['an empty deck', snap({ deck: [] }), /its deck has 0 cards; a deck must have 1 to 40/],
    ['41 cards', snap({ deck: Array(41).fill('strike') }), /its deck has 41 cards/],
    ['a deck that is not a list', snap({ deck: 'strike' }), /its deck is not a list of cards/],
    ['a malformed instance', snap({ deck: [{ cardId: 'strike', upgraded: 'yes' }] }), /card 1 is not written correctly/],
    ['an instance with an extra field', snap({ deck: [{ cardId: 'strike', extra: 1 }] }), /card 1 is not written correctly/],
    ['a non-canonical instance', snap({ deck: [{ cardId: 'strike' }] }), /card 1, Strike, is not written in its standard form/],
    ['upgraded: false', snap({ deck: [{ cardId: 'strike', upgraded: false }] }), /standard form/],
    ['an over-reduced duration', snap({ deck: [{ cardId: 'quick-jab', durationDeltaMs: -5000 }] }), /standard form/],
    ['a duration change no run can make', snap({ deck: [{ cardId: 'slam', durationDeltaMs: 10600 }] }), /Slam has a duration change of \+10.6s, which Kessa's events could not make by floor 1, row 5/],
    ['a duration change off the step', snap({ deck: [{ cardId: 'slam', durationDeltaMs: 150 }] }), /card 1 is not written correctly/],
    ['Block (no event grants it)', snap({ bonus: { block: 1 } }), /no event Kessa can meet by floor 1, row 5 grants Block/],
    ['too much Might', snap({ bonus: { might: 22 } }), /Might 22, more than Kessa's events could grant/],
    ['a zero bonus field', snap({ bonus: { might: 0 } }), /its starting Might is not a whole number above 0/],
    ['a negative bonus', snap({ bonus: { thorns: -1 } }), /its starting Thorns is not a whole number above 0/],
    ['a bonus above the stat cap', snap({ bonus: { might: 10000 } }), /^rival: its starting Might is 10000, more than the most any stat can be \(9999\)$/],
    ['a fractional bonus', snap({ bonus: { energy: 1.5 } }), /its starting extra energy is not a whole number above 0/],
    ['an unknown bonus', snap({ bonus: { poison: 1 } }), /its starting bonus has an unknown kind "poison"/],
    ['a reload below 1.0s', snap({ reloadMs: 900 }), /its reload is not between 1.0s and 3.0s/],
    ['a longer reload', snap({ reloadMs: 3100 }), /reload/],
    ['a reload off the step', snap({ reloadMs: 2950 }), /100ms steps/],
    ['a fractional reload', snap({ reloadMs: 2500.5 }), /reload/],
    ['floor 0', snap({ floor: 0 }), /its floor is not a floor from 1 to 3/],
    ['floor 4', snap({ floor: 4 }), /floor/],
    ['row 3', snap({ row: 3 }), /its row is not a row from 4 to 8/],
    ['row 9', snap({ row: 9 }), /row/],
    ['a string floor', snap({ floor: '1' }), /floor/],
    ['an unknown character', snap({ characterId: 'zed' }), /its character is not one of Kessa, Orrin, Nettle/],
    ['an inherited character name', snap({ characterId: 'constructor' }), /its character/],
    ['a name that is not text', snap({ name: 7 }), /its name is not text/],
    ['a huge name', snap({ name: 'x'.repeat(201) }), /its name is far too long/],
    ['an unknown field', { ...snap(), health: 99 }, /it has an unknown field "health"/],
    ['a missing field', (({ reloadMs: _r, ...rest }) => rest)(snap()), /it has no reload/],
    ['null', null, /it is not a recorded deck/],
    ['a list', [snap()], /it is not a recorded deck/],
  ])('rejects %s', (_, raw, msg) => {
    expect(errorsOf(raw)).toMatch(msg);
  });

  it('rejects prototype-pollution attempts and leaves Object.prototype alone', () => {
    const evil = JSON.parse('{"characterId":"kessa","floor":1,"row":5,"deck":["strike"],"bonus":{"__proto__":{"might":99}},"reloadMs":3000,"name":"x","__proto__":{"polluted":true}}');
    expect(errorsOf(evil)).toMatch(/unknown field "__proto__"/);
    const inDeck = JSON.parse('{"characterId":"kessa","floor":1,"row":5,"deck":[{"cardId":"strike","__proto__":{"upgraded":true}}],"bonus":{},"reloadMs":3000,"name":"x"}');
    expect(errorsOf(inDeck)).toMatch(/card 1 is not written correctly/);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).might).toBeUndefined();
  });

  it('sanitises the name in the returned copy', () => {
    const r = validateRivalSnapshot(snap({ name: '  Ada\u0000 of\n\tthe   Sluice‮, the long-named  ' }));
    expect(r.ok && r.value.name).toBe('Ada of the Sluice, t');
  });
});

describe('sanitizeRivalName (plain text, 20 characters as a reader sees them, "A rival")', () => {
  const family = '\u{1F468}‍\u{1F469}‍\u{1F467}‍\u{1F466}';
  const rainbowFlag = '\u{1F3F3}️‍\u{1F308}';
  const thumbsDark = '\u{1F44D}\u{1F3FF}';
  const flagJp = '\u{1F1EF}\u{1F1F5}';
  it.each([
    ['Tamsin Reed', 'Tamsin Reed'],
    ['', RIVAL_NAME_FALLBACK],
    ['   ', RIVAL_NAME_FALLBACK],
    ['\u0000\u0007\u001b[31m', '[31m'],
    ['​‍‮﻿', RIVAL_NAME_FALLBACK],
    ['a\nb\r\nc d', 'a b c d'],
    ['<b>bold</b>', '<b>bold</b>'], // plain text: shown as typed, never as markup
    ['Ünïcødé ok', 'Ünïcødé ok'],
    ['abcdefghijklmnopqrstuvwxyz', 'abcdefghijklmnopqrst'],
    ['😀'.repeat(25), '😀'.repeat(20)], // characters, never half a surrogate pair
    ['\ud800lone', 'lone'],
    ['nineteen characters ', 'nineteen characters'],
    // Invisible letters and marks: nothing visible left means the fallback.
    ['ㅤ', RIVAL_NAME_FALLBACK],
    ['⠀⠀⠀', RIVAL_NAME_FALLBACK],
    ['ᅟᅠﾠ', RIVAL_NAME_FALLBACK],
    ['͏͏', RIVAL_NAME_FALLBACK],
    [' ㅤ ⠀ ', RIVAL_NAME_FALLBACK],
    ['AㅤB⠀C͏D', 'ABCD'],
    // Combining marks: kept on a letter, at most two; never alone.
    ['é', 'é'],
    ['Z' + '̀́̂̃̄'.repeat(10) + 'a', 'Z̀́a'],
    ['́́x', 'x'],
    // Emoji sequences stay whole; a joiner between letters goes.
    [family, family],
    [`${family}${family}`, `${family}${family}`],
    [rainbowFlag, rainbowFlag],
    [thumbsDark, thumbsDark],
    [flagJp + flagJp, flagJp + flagJp],
    ['a‍b', 'ab'],
    [`\u{1F468}‍`, '\u{1F468}'],
    // Other scripts, right-to-left included; bidi controls removed.
    ['Ελένη Σ.', 'Ελένη Σ.'],
    ['Кира Волкова', 'Кира Волкова'],
    ['שרה כהן', 'שרה כהן'],
    ['ليلى‏', 'ليلى'],
    ['‮evil‬', 'evil'],
    ['山田 太郎', '山田 太郎'],
    ['한국어 이름', '한국어 이름'],
    ['नमस्ते', 'नमस्ते'],
  ])('%j → %j', (raw, want) => {
    expect(sanitizeRivalName(raw)).toBe(want);
  });

  it('counts what a reader sees: 20 whole emoji or accented letters, never part of one', () => {
    // A family emoji is 25 bytes: eight fit in MAX_RIVAL_NAME_BYTES (200); five whole ones from five.
    expect(sanitizeRivalName(family.repeat(5))).toBe(family.repeat(5));
    expect(sanitizeRivalName(family.repeat(25))).toBe(family.repeat(8));
    expect(sanitizeRivalName('é'.repeat(25))).toBe('é'.repeat(20));
    expect(sanitizeRivalName(flagJp.repeat(21))).toBe(flagJp.repeat(20));
    // Never more than MAX_RIVAL_NAME_BYTES of UTF-8, whole characters only.
    const long = sanitizeRivalName(`${family}${'\u{1F469}‍'.repeat(3)}\u{1F469}`.repeat(20));
    expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(MAX_RIVAL_NAME_BYTES);
    expect(long.endsWith('‍')).toBe(false);
    expect(sanitizeRivalName(sanitizeRivalName('  x́́́  y '))).toBe(sanitizeRivalName('  x́́́  y '));
  });

  it('falls back for anything that is not text', () => {
    for (const v of [undefined, null, 3, {}, ['x']]) expect(sanitizeRivalName(v)).toBe(RIVAL_NAME_FALLBACK);
  });
});

describe('the bundled pool (content/rivals.json and content/rivals-contributed.json)', () => {
  it('is valid content and covers every floor, rows 4 to 8, for all six characters', () => {
    expect(validateRivalPool(rivalsJson).ok).toBe(true);
    expect(defaultRivals.length).toBeGreaterThanOrEqual(45);
    for (let floor = 1; floor <= 3; floor++) {
      for (let row = 4; row <= 8; row++) {
        for (const c of defaultContent.characters.map((ch) => ch.id)) {
          expect(defaultRivals.some((s) => s.floor === floor && s.row === row && s.characterId === c), `${c} f${floor} r${row}`).toBe(true);
        }
      }
    }
    expect(new Set(defaultRivals.map(rivalKey)).size).toBe(defaultRivals.length);
    // The generated decks have names of their own (a contributed deck may be "A rival").
    expect(generatedRivals.every((s) => s.name !== RIVAL_NAME_FALLBACK && s.name.length <= 20)).toBe(true);
  });

  it('a pool file is checked strictly', () => {
    const one = defaultRivals[0]!;
    expect(validateRivalPool({ rivals: [one, one] })).toMatchObject({ ok: false, errors: [expect.stringMatching(/duplicate/)] });
    expect(validateRivalPool({ rivals: [{ ...one, name: ' x ' }] })).toMatchObject({ ok: false, errors: [expect.stringMatching(/not sanitised/)] });
    expect(validateRivalPool({ rivals: [], extra: 1 }).ok).toBe(false);
    expect(validateRivalPool({ rivals: [{ ...one, deck: ['nope'] }] }).ok).toBe(false);
    expect(validateRivalPool([]).ok).toBe(false);
    expect(validateRivalPool({ about: 'x', rivals: [] }).ok).toBe(true);
  });
});

describe('Rival nodes get their opponents at run start (DESIGN.md 6.1)', () => {
  const pool = (floor: number, rows: number[], name: string, character: 'kessa' | 'orrin' | 'nettle' = 'orrin'): RivalSnapshot[] =>
    rows.map((row, i) => ({ characterId: character, floor, row, deck: ['shield-wall', ...Array(i + 1).fill('strike')], bonus: {}, reloadMs: 3000, name }));

  it('one slot per Rival node of every floor, in map order; with no rivals every node falls back to an elite', () => {
    for (let seed = 0; seed < 200; seed++) {
      const run = createRun(seed, 'kessa');
      const nodes = [1, 2, 3].flatMap((f) => generateMap(seed, defaultContent, f).nodes.filter((n) => n.type === 'rival'));
      expect(run.rivals.map((s) => [s.floor, s.nodeId])).toEqual(nodes.map((n) => [n.floor, n.id]));
      expect(run.rivals.every((s) => s.snapshot === null && s.source === null)).toBe(true);
      expect(rivalNodesOf(seed)).toEqual(nodes);
    }
    expect(createRun(3, 'kessa', {})).toEqual(createRun(3, 'kessa'));
    expect(createRun(3, 'kessa', { collected: [], bundled: [] })).toEqual(createRun(3, 'kessa'));
  });

  it('same floor, nearest row, collected preferred over bundled, never used twice, fixed by the seed', () => {
    const bundled = [...pool(1, [4, 5, 6, 7, 8], 'Bundled'), ...pool(2, [4, 5, 6, 7, 8], 'Bundled'), ...pool(3, [4, 5, 6, 7, 8], 'Bundled')];
    const collected = pool(1, [8], 'Friend');
    for (let seed = 0; seed < 300; seed++) {
      const slots = planRivals(seed, { collected, bundled });
      expect(planRivals(seed, { collected, bundled })).toEqual(slots);
      const used = slots.filter((s) => s.snapshot).map((s) => rivalKey(s.snapshot!));
      expect(new Set(used).size).toBe(used.length);
      const firstOnFloor1 = slots.find((s) => s.floor === 1)!;
      // The collected snapshot is taken first, whatever its row.
      expect(firstOnFloor1).toMatchObject({ source: 'collected', snapshot: { name: 'Friend' } });
      for (const s of slots) {
        expect(s.snapshot!.floor).toBe(s.floor);
        if (s.source === 'collected') continue;
        // Bundled: the nearest row among those still unused on the floor.
        const row = generateMap(seed, defaultContent, s.floor).nodes.find((n) => n.id === s.nodeId)!.row;
        const earlier = slots.slice(0, slots.indexOf(s)).filter((x) => x.snapshot).map((x) => rivalKey(x.snapshot!));
        const unused = bundled.filter((b) => b.floor === s.floor && !earlier.includes(rivalKey(b)));
        const best = Math.min(...unused.map((b) => Math.abs(b.row - row)));
        expect(Math.abs(s.snapshot!.row - row)).toBe(best);
      }
    }
  });

  it('draws among equally near snapshots by the seed', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ ...pool(1, [6], 'x')[0]!, deck: ['shield-wall', ...Array(i + 1).fill('guard')] }));
    const picks = new Set<string>();
    for (let seed = 0; seed < 100; seed++) picks.add(rivalKey(planRivals(seed, { bundled: many })[0]!.snapshot!));
    expect(picks.size).toBeGreaterThan(3);
  });

  it('a floor without snapshots falls back to elites; identical snapshots count once; illegal ones are ignored', () => {
    const only1 = pool(1, [5], 'One');
    const dup = [...only1, { ...only1[0]!, name: 'Same deck, other name' }];
    const bad = [{ ...only1[0]!, deck: ['not-a-card'] }, { nonsense: true }] as unknown as RivalSnapshot[];
    for (let seed = 0; seed < 50; seed++) {
      const slots = planRivals(seed, { collected: [...bad, ...dup], bundled: dup });
      expect(slots.filter((s) => s.snapshot)).toHaveLength(1);
      expect(slots.filter((s) => s.floor > 1).every((s) => s.snapshot === null)).toBe(true);
    }
  });

  it('the chosen snapshots are stored in the run: later changes to either list cannot affect it', () => {
    const collected = pool(1, [4, 5, 6, 7, 8], 'Friend');
    const run = createRun(12, 'nettle', { collected, bundled: defaultRivals });
    const copy = JSON.parse(JSON.stringify(run)) as RunState;
    collected.length = 0;
    expect(run).toEqual(copy);
    expect(run.rivals.some((s) => s.source === 'collected')).toBe(true);
    expect(rivalNodeCounts(run)).toEqual({ nodes: run.rivals.filter((s) => s.floor === 1).length, withDeck: run.rivals.filter((s) => s.floor === 1 && s.snapshot).length });
  });

  it('with the bundled pool, every Rival node of every floor has a recorded deck', () => {
    for (let seed = 0; seed < 100; seed++) {
      const run = createRun(seed, 'orrin', { bundled: defaultRivals });
      expect(run.rivals.every((s) => s.source === 'bundled' && s.snapshot)).toBe(true);
    }
  });
});

describe('the rival fight', () => {
  const pools = { bundled: defaultRivals };

  it('nothing about the opponent is exposed before the fight; afterwards the name, character and deck are', () => {
    const content = rivalHealthContent(1);
    let s = toRivalEncounter(createRun(21, 'kessa', pools, content), content);
    const node = currentNode(s)!;
    expect(node.type).toBe('rival');
    expect(s.phase).toBe('encounter');
    expect([currentFight(s), currentRival(s, content), currentOpponent(s, content), currentEnemy(s, content)]).toEqual([null, null, null, null]);
    const slot = s.rivals.find((x) => x.floor === s.floor && x.nodeId === node.id)!;
    deepFreeze(s);
    s = applyAction(s, { type: 'startFight' }, content);
    const f = currentFight(s)!;
    expect(f).toMatchObject({ nodeType: 'rival', nodeId: node.id, eventId: null, enemyId: `rival:${slot.snapshot!.characterId}`, enemyBonus: null });
    expect(f.rival).toEqual({ snapshot: slot.snapshot, source: 'bundled', health: 1 });
    const rival = currentRival(s, content)!;
    expect(rival).toMatchObject({ name: slot.snapshot!.name, characterId: slot.snapshot!.characterId, deck: slot.snapshot!.deck, health: 1, source: 'bundled' });
    expect(rival.characterName).toBe(content.characterById.get(slot.snapshot!.characterId)!.name);
    expect(currentEnemy(s, content)).toBeNull();
    expect(currentOpponent(s, content)).toMatchObject({ kind: 'rival', name: rival.name, health: 1, enemy: null });
    // The battle: the recorded deck, bonus and reload; health from the rules' table.
    const b = battleOf(f, content).input.b;
    expect(b.deck).toEqual(slot.snapshot!.deck);
    expect(b.health).toBe(1);
    expect(b.bonus ?? {}).toEqual(slot.snapshot!.bonus);
    expect(b.reloadMs ?? 3000).toBe(slot.snapshot!.reloadMs);
  });

  it('a win pays an elite’s gold and offers an elite’s card reward; health comes from the floor-and-row table', () => {
    const content = rivalHealthContent(1);
    let s = toRivalEncounter(createRun(22, 'kessa', pools, content), content);
    const node = currentNode(s)!;
    s = applyAction(s, { type: 'startFight' }, content);
    const f = currentFight(s)!;
    expect(f.winner).toBe('a');
    expect(f.gold).toBe(fightGoldFor(s.seed, node, 'elite', content));
    expect(f.gold).toBeGreaterThanOrEqual(35);
    expect(f.gold).toBeLessThanOrEqual(45);
    const gold = s.gold;
    s = applyAction(s, { type: 'finishFight' }, content);
    expect(s.phase).toBe('reward');
    expect(s.gold).toBe(gold + f.gold);
    expect(s.reward!.offer).toEqual(rewardOfferForKind(s.seed, s.characterId, node, 'elite', content));
    expect(rivalHealthFor(1, 4)).toBe(defaultContent.rules.run.rivals.health[0]![0]);
    expect(rivalHealthFor(3, 8)).toBe(defaultContent.rules.run.rivals.health[2]![4]);
    expect(() => rivalHealthFor(1, 3)).toThrow(/no rival health/);
  });

  it('the result is fixed at start; a loss or a draw ends the run, and the rival stays shown', () => {
    const content = rivalHealthContent(9999);
    let s = toRivalEncounter(createRun(21, 'kessa', pools, content), content);
    s = applyAction(s, { type: 'startFight' }, content);
    const f = currentFight(s)!;
    expect(f.winner).not.toBe('a');
    expect(battleOf(f, content).winner).toBe(f.winner);
    expect(() => applyAction(s, { type: 'startFight' }, content)).toThrow(/startFight/);
    s = applyAction(s, { type: 'finishFight' }, content);
    expect(s).toMatchObject({ phase: 'over', outcome: 'defeat', health: f.healthAfter });
    expect(currentRival(s, content)!.name).toBe(f.rival!.snapshot.name);
    expect(fightOpponent(f, content).kind).toBe('rival');
  });

  it('a Rival node with no snapshot fights one of its floor’s elites, exactly as an elite fight', () => {
    let s = toRivalEncounter(createRun(21, 'kessa', WEAK), WEAK);
    const node = currentNode(s)!;
    const prev = s.history[s.history.length - 1]?.enemyId ?? null;
    s = applyAction(s, { type: 'startFight' }, WEAK);
    const f = currentFight(s)!;
    expect(f).toMatchObject({ nodeType: 'elite', rival: null, gold: fightGoldFor(s.seed, node, 'elite', WEAK) });
    const enemy = WEAK.enemyById.get(f.enemyId)!;
    expect(enemy.kind).toBe('elite');
    expect(enemy.floor ?? 1).toBe(node.floor);
    expect(f.enemyId).not.toBe(prev);
    expect(currentRival(s, WEAK)).toBeNull();
    expect(currentEnemy(s, WEAK)!.id).toBe(f.enemyId);
    s = applyAction(s, { type: 'finishFight' }, WEAK);
    expect(s.reward!.offer).toEqual(rewardOfferForKind(s.seed, s.characterId, node, 'elite', WEAK));
  });

  it('whole runs with the bundled pool always end, and rival fights happen on every floor', () => {
    const floors = new Set<number>();
    const content = rivalHealthContent(1);
    for (let seed = 0; seed < 20; seed++) {
      let s = createRun(seed, 'nettle', pools, content);
      for (let guard = 0; s.phase !== 'over'; guard++) {
        if (guard > 3000) throw new Error('run did not end');
        s = applyAction(s, nextAction(s, { path: towardRival }, content), content);
      }
      for (const f of s.history) if (f.nodeType === 'rival') floors.add(f.floor);
    }
    expect([...floors].sort()).toEqual([1, 2, 3]);
  });
});

describe('recording: a run’s shareable snapshots', () => {
  it('one per floor and row 4 to 8, from the recorded fights, legal and named', () => {
    for (let seed = 0; seed < 12; seed++) {
      const { state } = playRun(seed, (['kessa', 'orrin', 'nettle'] as const)[seed % 3]!, WEAK, { path: towardRival });
      const snaps = shareableSnapshots(state, ' My\u0000 name ');
      const want = new Map<string, (typeof state.history)[number]>();
      for (const f of state.history) if (f.row >= 4 && f.row <= 8 && !want.has(`${f.floor}:${f.row}`)) want.set(`${f.floor}:${f.row}`, f);
      expect(snaps.map((s) => `${s.floor}:${s.row}`)).toEqual([...want.keys()].sort((a, b) => a.localeCompare(b)));
      for (const s of snaps) {
        const f = want.get(`${s.floor}:${s.row}`)!;
        expect(s).toEqual({ characterId: state.characterId, floor: f.floor, row: f.row, deck: f.deck, bonus: f.bonus, reloadMs: f.reloadMs, name: 'My name' });
        expect(validateRivalSnapshot(s).ok).toBe(true);
      }
      expect(snaps.length).toBeGreaterThan(0);
    }
  });

  it('a run that ended before row 4 has none; a deck over 40 cards is left out', () => {
    const early = advanceTo(createRun(4, 'kessa'), 'map');
    expect(shareableSnapshots(early, 'x')).toEqual([]);
    const { state } = playRun(3, 'orrin', WEAK, { path: towardRival });
    const big: DeckEntry[] = Array(41).fill('strike');
    const bloated: RunState = { ...state, history: state.history.map((f) => ({ ...f, deck: big })) };
    expect(shareableSnapshots(bloated, 'x')).toEqual([]);
  });
});

describe('collected rivals', () => {
  const s1 = snap() as unknown as RivalSnapshot;
  const s2 = { ...s1, row: 6 };
  const s3 = { ...s1, floor: 2 };

  it('merges with de-duplication (the name does not count) and keeps the first copy', () => {
    const r = mergeCollectedRivals([s1], [{ ...s1, name: 'Other' }, s2, s2, s3]);
    expect(r).toMatchObject({ added: 2, duplicates: 2, invalid: 0, dropped: 0 });
    expect(r.rivals).toEqual([s1, s2, s3]);
  });

  it('drops the oldest past the cap, and never adds an illegal snapshot', () => {
    const r = mergeCollectedRivals([s1, s2], [s3, { ...s1, deck: [] }, 'junk'], 2);
    expect(r).toMatchObject({ added: 1, invalid: 2, dropped: 1, rivals: [s2, s3] });
    expect(MAX_COLLECTED_RIVALS).toBe(300);
    const many = Array.from({ length: 320 }, (_, i) => ({ ...s1, deck: Array(1 + (i % 40)).fill('strike'), row: 4 + (Math.floor(i / 40) % 5), floor: 1 + (Math.floor(i / 200) % 3) }));
    expect(mergeCollectedRivals([], many).rivals.length).toBeLessThanOrEqual(MAX_COLLECTED_RIVALS);
  });

  it('validateRivalList keeps the legal entries of a stored list and counts what it dropped, and why', () => {
    const r = validateRivalList([s1, { ...s1, floor: 9 }, s1, 5]);
    expect(r).toMatchObject({ rivals: [s1], invalid: 2, duplicates: 1, overCap: 0 });
    expect(r.rejected).toHaveLength(2);
    expect(validateRivalList('nope')).toEqual({ rivals: [], invalid: 1, duplicates: 0, overCap: 0, rejected: ['expected a list of rivals'] });
    expect(validateRivalList(undefined)).toEqual({ rivals: [], invalid: 0, duplicates: 0, overCap: 0, rejected: [] });
  });

  it('a stored list is capped when read, keeping the newest; huge lists are not read in full', () => {
    const legal = (i: number): RivalSnapshot => ({ ...s1, deck: ['strike', ...Array(i % 7).fill('jab')], row: 4 + (Math.floor(i / 7) % 5), floor: 1 + (Math.floor(i / 35) % 3), reloadMs: 3000 });
    const distinct = [...new Map(Array.from({ length: 105 }, (_, i) => legal(i)).map((x) => [rivalKey(x), x])).values()];
    expect(distinct.length).toBe(105);
    const r = validateRivalList(distinct, defaultContent, 40);
    expect(r).toMatchObject({ invalid: 0, duplicates: 0, overCap: 65 });
    expect(r.rivals).toEqual(distinct.slice(-40));
    // 1,200 legal entries (the reviewer's case) with the default cap: 300 kept, the newest.
    const big = Array.from({ length: 1200 }, (_, i) => distinct[i % 105]!);
    const rb = validateRivalList(big);
    expect(rb.rivals.length).toBeLessThanOrEqual(MAX_COLLECTED_RIVALS);
    expect(rb.invalid + rb.duplicates + rb.overCap + rb.rivals.length).toBe(1200);
    // planRivals applies the same cap to the collected list.
    const many = Array.from({ length: 400 }, (_, i) => ({ ...distinct[i % 105]!, name: `n${i}` }));
    expect(() => planRivals(1, { collected: many })).not.toThrow();
  });
});

describe('node words for screens', () => {
  it('every node type has a label, a noun and a description; the Rival node names no opponent', () => {
    expect(Object.keys(NODE_TYPE_INFO).sort()).toEqual(['boss', 'combat', 'elite', 'event', 'rest', 'rival', 'shop']);
    expect(NODE_TYPE_INFO.rival).toMatchObject({ type: 'rival', label: 'Rival', noun: 'rival fight', fight: true });
    expect(getNode(createRun(1, 'kessa'), 'boss').type).toBe('boss');
  });
});

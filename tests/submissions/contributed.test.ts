// The contributed pool: its file, how it shares slots with the generated pool, and merging submissions into it.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import contributedJson from '../../content/rivals-contributed.json';
import {
  BUNDLED_PER_SLOT,
  combineRivalPools,
  contributedRivals,
  defaultRivals,
  generatedRivals,
  planRivals,
  readContributedPool,
  rivalKey,
  rivalSlotKey,
  validateContributedPool,
  type RivalSnapshot,
} from '../../src/run';
import { formatContributed, mergeContributions } from '../../scripts/submissions/contributed';
import { fresh, oneRun } from './helpers';

const FILE = new URL('../../content/rivals-contributed.json', import.meta.url);
const GENERATED_FILE = new URL('../../content/rivals.json', import.meta.url);
const EMPTY = formatContributed([]);

describe('the contributed file', () => {
  // The one strict gate: after a content change (a card removed or changed, a rule tightened) an
  // entry of the file may no longer be legal. The game leaves it out (readContributedPool) and the
  // next collection removes it; this test fails until then, and says which entry and why.
  it('has no entry the game would leave out', () => {
    const { dropped } = readContributedPool(contributedJson);
    const listed = dropped.map((d) => `entry ${d.index} (issue ${d.issue ?? '?'}, ${JSON.stringify(d.name)}): ${d.reason}`);
    expect(listed, 'content/rivals-contributed.json has entries the game leaves out; run the collection workflow or delete them (docs/SUBMISSIONS.md, "After a content change")').toEqual([]);
  });

  it('is valid, and formatted exactly as the merge writes it', () => {
    expect(validateContributedPool(contributedJson).ok).toBe(true);
    const text = readFileSync(FILE, 'utf8');
    const parsed = validateContributedPool(JSON.parse(text));
    expect(parsed.ok && formatContributed(parsed.value, JSON.parse(text).about)).toBe(text);
  });

  it('is checked strictly: legal snapshots in stored form, issue numbers, no duplicates, the per-slot cap', () => {
    const s = fresh(oneRun('kessa', 1)[0]!);
    const e = (issue: unknown, rival: unknown) => ({ issue, rival });
    expect(validateContributedPool({ rivals: [] }).ok).toBe(true);
    expect(validateContributedPool({ rivals: [e(3, s)] }).ok).toBe(true);
    expect(validateContributedPool([]).ok).toBe(false);
    expect(validateContributedPool({ rivals: [], extra: 1 }).ok).toBe(false);
    expect(validateContributedPool({ rivals: [s] }).ok).toBe(false);
    for (const n of [0, -1, 1.5, '3', null]) expect(validateContributedPool({ rivals: [e(n, s)] }).ok).toBe(false);
    expect(validateContributedPool({ rivals: [{ ...e(3, s), note: 'x' }] }).ok).toBe(false);
    expect(validateContributedPool({ rivals: [e(3, { ...s, name: ' x ' })] })).toMatchObject({ ok: false, errors: [expect.stringMatching(/not sanitised/)] });
    expect(validateContributedPool({ rivals: [e(3, { ...s, deck: ['nope'] })] }).ok).toBe(false);
    expect(validateContributedPool({ rivals: [e(3, s), e(4, s)] })).toMatchObject({ ok: false, errors: [expect.stringMatching(/duplicate/)] });
    const slot = [1, 2, 3, 4].map((k) => fresh(s, k));
    expect(new Set(slot.map(rivalKey)).size).toBe(4);
    expect(validateContributedPool({ rivals: slot.slice(0, 3).map((x, i) => e(i + 1, x)) }).ok).toBe(true);
    expect(validateContributedPool({ rivals: slot.map((x, i) => e(i + 1, x)) })).toMatchObject({ ok: false, errors: [expect.stringMatching(/more than 3 contributed/)] });
  });

  it('is read tolerantly by the game: an entry that is not legal is left out and reported, never thrown', () => {
    const s = fresh(oneRun('kessa', 1)[0]!);
    const t = fresh(oneRun('kessa', 1)[1]!);
    const e = (issue: unknown, rival: unknown) => ({ issue, rival });
    const r = readContributedPool({
      rivals: [e(3, s), e(4, { ...t, deck: ['nope', ...t.deck.slice(1)] }), 'junk', e(0, t), { ...e(5, t), note: 1 }, e(6, s), e(7, t)],
    });
    expect(r.entries).toEqual([e(3, s), e(7, t)]);
    expect(r.dropped.map((d) => [d.index, d.issue])).toEqual([
      [1, 4],
      [2, null],
      [3, null],
      [4, 5],
      [5, 6],
    ]);
    expect(r.dropped[0]).toMatchObject({ name: t.name, reason: expect.stringMatching(/^contributed\[1\]\.rival: card 1 is not a card this game knows/) });
    expect(r.dropped[4]!.reason).toMatch(/duplicate/);
    // Past the per-slot cap, the oldest go.
    const slot = [1, 2, 3, 4].map((k) => fresh(s, k));
    expect(readContributedPool({ rivals: slot.map((x, i) => e(i + 1, x)) })).toMatchObject({ entries: slot.slice(1).map((x, i) => e(i + 2, x)), dropped: [{ index: 0, issue: 1 }] });
    // A file of the wrong shape: nothing contributed, one report.
    for (const raw of [null, [], { rivals: 3 }, 'x']) expect(readContributedPool(raw)).toEqual({ entries: [], dropped: [expect.objectContaining({ index: -1 })] });
  });

  it('a file with an entry made illegal does not stop the game from loading', async () => {
    const legal = fresh(oneRun('kessa', 1)[0]!, 1, 'Legal');
    const broken = { ...fresh(oneRun('kessa', 1)[1]!, 1, 'Broken') };
    broken.deck = ['no-such-card', ...broken.deck.slice(1)];
    vi.resetModules();
    vi.doMock('../../content/rivals-contributed.json', () => ({ default: { about: 'x', rivals: [{ issue: 1, rival: legal }, { issue: 2, rival: broken }] } }));
    try {
      const run = await import('../../src/run');
      expect(run.contributedRivals.map((c) => c.rival.name)).toEqual(['Legal']);
      expect(run.contributedRivalsDropped).toMatchObject([{ index: 1, issue: 2, name: 'Broken' }]);
      expect(run.defaultRivals.some((x) => x.name === 'Legal')).toBe(true);
      expect(run.defaultRivals.some((x) => x.name === 'Broken')).toBe(false);
      // The generator imports the same module: it loads too.
      await expect(import('../../scripts/lib/lethality')).resolves.toBeDefined();
    } finally {
      vi.doUnmock('../../content/rivals-contributed.json');
      vi.resetModules();
    }
  });

  it('npm run rivals:generate writes only content/rivals.json', () => {
    const script = readFileSync(new URL('../../scripts/generate-rivals.ts', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
    expect(script).toMatch(/new URL\('\.\.\/content\/rivals\.json'/);
    expect(script).not.toMatch(/rivals-contributed/);
    expect((script.match(/writeFileSync\(/g) ?? []).length).toBe(1);
    expect(script).toMatch(/writeFileSync\(OUT, text\)/);
  });
});

describe('combineRivalPools: contributed and generated decks share each slot', () => {
  const g = oneRun('kessa', 1).flatMap((s) => generatedRivals.filter((x) => rivalSlotKey(x) === rivalSlotKey(s)));
  const slotOf = (s: RivalSnapshot) => rivalSlotKey(s);

  it('with nothing contributed it is the generated pool', () => {
    expect(combineRivalPools(generatedRivals, [])).toEqual([...generatedRivals]);
    if (contributedRivals.length === 0) expect(defaultRivals).toEqual(generatedRivals);
  });

  it('contributed decks take a slot’s places first, the newest kept; generated ones fill the rest; never more than the cap', () => {
    const base = g.find((s) => slotOf(s) === slotOf(g[0]!))!;
    const c = [1, 2, 3, 4, 5].map((k) => fresh(base, k, `C${k}`));
    for (let n = 0; n <= 5; n++) {
      const out = combineRivalPools(g, c.slice(0, n));
      const here = out.filter((s) => slotOf(s) === slotOf(base));
      expect(here.length).toBe(BUNDLED_PER_SLOT);
      const contributedHere = here.filter((s) => s.name.startsWith('C')).map((s) => s.name);
      expect(contributedHere).toEqual(c.slice(Math.max(0, n - BUNDLED_PER_SLOT), n).map((s) => s.name));
      // Other slots are untouched.
      expect(out.filter((s) => slotOf(s) !== slotOf(base))).toEqual(g.filter((s) => slotOf(s) !== slotOf(base)));
    }
  });

  it('a contributed deck identical to a generated one counts once; the order is fixed', () => {
    const dup = { ...g[0]!, name: 'Copycat' };
    const out = combineRivalPools(g, [dup]);
    expect(out.filter((s) => rivalKey(s) === rivalKey(dup))).toEqual([dup]);
    expect(new Set(out.map(rivalKey)).size).toBe(out.length);
    expect(combineRivalPools(g, [dup])).toEqual(out);
  });

  it('a contribution is met: planRivals stays deterministic and draws contributed decks', () => {
    const contributed = oneRun('orrin').map((s, i) => fresh(s, 1, `Contrib ${i}`));
    const bundled = combineRivalPools(generatedRivals, contributed);
    let met = 0;
    for (let seed = 0; seed < 300; seed++) {
      const slots = planRivals(seed, { bundled });
      expect(planRivals(seed, { bundled })).toEqual(slots);
      met += slots.filter((s) => s.snapshot?.name.startsWith('Contrib')).length;
    }
    expect(met).toBeGreaterThan(0);
    // 600 plans, each checking the whole bundled pool: several seconds on a slow machine.
  }, 60_000);
});

describe('mergeContributions', () => {
  const kessa = oneRun('kessa').map((s, i) => fresh(s, 1 + i));
  const orrin = oneRun('orrin').map((s, i) => fresh(s, 1 + i));

  it('appends new decks in issue order then floor and row order, and is deterministic', () => {
    const m = mergeContributions(EMPTY, [
      { issue: 20, snapshots: orrin },
      { issue: 7, snapshots: [...kessa].reverse() },
    ]);
    expect(m.added.map((e) => e.issue)).toEqual([...kessa.map(() => 7), ...orrin.map(() => 20)]);
    expect(m.added.filter((e) => e.issue === 7).map((e) => [e.rival.floor, e.rival.row])).toEqual(kessa.map((s) => [s.floor, s.row]));
    expect(m.duplicates).toEqual([]);
    expect(m.displaced).toEqual([]);
    expect(validateContributedPool(JSON.parse(m.text))).toMatchObject({ ok: true });
    const again = mergeContributions(EMPTY, [
      { issue: 7, snapshots: kessa },
      { issue: 20, snapshots: orrin },
    ]);
    expect(again.text).toBe(m.text);
  });

  it('never adds a deck already contributed, already generated, or twice in one merge', () => {
    const first = mergeContributions(EMPTY, [{ issue: 3, snapshots: kessa }]);
    const m = mergeContributions(first.text, [
      { issue: 4, snapshots: kessa.map((s) => ({ ...s, name: 'Other' })) },
      { issue: 5, snapshots: oneRun('nettle', 1) },
      { issue: 6, snapshots: orrin.slice(0, 2) },
      { issue: 9, snapshots: orrin.slice(0, 2) },
    ]);
    expect(m.added.map((e) => e.issue)).toEqual([6, 6]);
    expect(m.duplicates.filter((d) => d.issue === 4).every((d) => d.of === 'contributed pool')).toBe(true);
    expect(m.duplicates.filter((d) => d.issue === 5).every((d) => d.of === 'generated pool')).toBe(true);
    expect(m.duplicates.filter((d) => d.issue === 9).map((d) => d.of)).toEqual(['this merge', 'this merge']);
    expect(m.entries).toHaveLength(kessa.length + 2);
  });

  it('keeps at most 3 per character, floor and row: the newest', () => {
    const base = kessa[0]!;
    const versions = [1, 2, 3, 4, 5].map((k) => fresh(base, k, `V${k}`));
    let text = EMPTY;
    text = mergeContributions(text, [{ issue: 1, snapshots: [versions[0]!] }, { issue: 2, snapshots: [versions[1]!] }]).text;
    const m = mergeContributions(text, [{ issue: 10, snapshots: [versions[2]!] }, { issue: 11, snapshots: [versions[3]!] }, { issue: 12, snapshots: [versions[4]!] }]);
    expect(m.entries.map((e) => e.rival.name)).toEqual(['V3', 'V4', 'V5']);
    // V1 and V2 were merged earlier: removed to make room, not incoming decks left out.
    expect(m.madeRoom.map((e) => e.rival.name)).toEqual(['V1', 'V2']);
    expect(m.displaced).toEqual([]);
    // Incoming decks past the cap in one merge are displaced instead.
    const many = mergeContributions(EMPTY, versions.map((v, i) => ({ issue: 20 + i, snapshots: [v] })));
    expect(many.displaced.map((e) => e.rival.name)).toEqual(['V1', 'V2']);
    expect(many.madeRoom).toEqual([]);
    expect(m.added.map((e) => e.issue)).toEqual([10, 11, 12]);
    // A file grown by many merges never holds more than the cap per slot.
    let grown = EMPTY;
    for (let k = 1; k <= 5; k++) grown = mergeContributions(grown, [{ issue: 100 + k, snapshots: [fresh(base, k, `W${k}`)] }]).text;
    const parsed = validateContributedPool(JSON.parse(grown));
    expect(parsed.ok && parsed.value.map((e) => e.rival.name)).toEqual(['W3', 'W4', 'W5']);
  });

  it('validates every incoming deck again, and refuses a bad file or a bad issue number', () => {
    const bad = { ...kessa[0]!, deck: ['not-a-card'] } as RivalSnapshot;
    const m = mergeContributions(EMPTY, [{ issue: 2, snapshots: [bad, kessa[1]!] }]);
    expect(m.invalid).toHaveLength(1);
    expect(m.added).toHaveLength(1);
    expect(() => mergeContributions('{', [])).toThrow(/not valid JSON/);
    expect(() => mergeContributions('{"rivals": 3}', [])).toThrow(/not an object/);
    for (const issue of [0, -1, 1.5, Number.NaN]) expect(() => mergeContributions(EMPTY, [{ issue, snapshots: [] }])).toThrow(/issue number/);
  });

  it('after a content change: an entry made illegal is removed and reported, and the merge goes on', () => {
    // The reproduction: merge a file, then replace one card id in it, as a card removal would.
    const merged = mergeContributions(EMPTY, [{ issue: 3, snapshots: kessa }]);
    const victim = merged.entries[1]!.rival;
    const raw = JSON.parse(merged.text) as { rivals: { issue: number; rival: RivalSnapshot }[] };
    raw.rivals[1]!.rival.deck[0] = 'card-removed-by-a-content-change';
    const edited = JSON.stringify(raw, null, 2);
    const read = readContributedPool(JSON.parse(edited));
    expect(read.entries).toHaveLength(kessa.length - 1);
    expect(read.dropped).toMatchObject([{ index: 1, issue: 3, name: victim.name, reason: expect.stringMatching(/^contributed\[1\]\.rival: card 1 is not a card this game knows \("card-removed-by-a-content-change"\)/) }]);
    const m = mergeContributions(edited, [{ issue: 9, snapshots: orrin.slice(0, 1) }]);
    expect(m.removedIllegal).toEqual(read.dropped);
    expect(m.added.map((e) => e.issue)).toEqual([9]);
    expect(m.entries).toHaveLength(kessa.length);
    expect(m.text).not.toContain('card-removed-by-a-content-change');
    expect(validateContributedPool(JSON.parse(m.text)).ok).toBe(true);
    // With nothing incoming, the removal alone is a change.
    expect(mergeContributions(edited, []).removedIllegal).toHaveLength(1);
  });

  it('never touches the generated pool file', () => {
    const before = readFileSync(GENERATED_FILE, 'utf8');
    mergeContributions(EMPTY, [{ issue: 1, snapshots: kessa }]);
    expect(readFileSync(GENERATED_FILE, 'utf8')).toBe(before);
    expect(readFileSync(FILE, 'utf8')).toBe(readFileSync(FILE, 'utf8'));
  });
});

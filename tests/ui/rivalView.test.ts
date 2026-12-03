// The rival screens' words: sharing, opening a link, collected rivals, Rival nodes and fought rivals.
import { describe, expect, it } from 'vitest';
import {
  NODE_TYPE_INFO,
  applyAction,
  createRun,
  currentRival,
  decodeRunLink,
  defaultRivals,
  encodeRunLink,
  getNode,
  MAX_COLLECTED_RIVALS,
  rivalKey,
  rivalNodeCounts,
  runLinkPayload,
  type RivalSnapshot,
  type RunState,
} from '../../src/run';
import { defaultContent } from '../../src/sim';
import {
  collectedView,
  dropsWords,
  groupByFloor,
  importView,
  listWords,
  mergeMessage,
  opponentRole,
  rivalFightView,
  rivalNodesNote,
  rowsWords,
  shareView,
  snapshotExtras,
} from '../../src/ui/rivalView';
import { findRunLink } from '../../src/ui/runLinkUrl';
import { describeNode, eliteStoodInForRival, runSummary } from '../../src/ui/runView';
import { multiFloor, playRun, STRONG, toRivalEncounter } from '../run/helpers';

const content = defaultContent;
const HREF = 'https://x.github.io/chainwright/?seed=9';
const kessa = defaultRivals.filter((s) => s.characterId === 'kessa');
const onePerPlace = (list: readonly RivalSnapshot[]): RivalSnapshot[] => {
  const m = new Map<string, RivalSnapshot>();
  for (const s of list) if (!m.has(`${s.floor}:${s.row}`)) m.set(`${s.floor}:${s.row}`, s);
  return [...m.values()];
};

describe('words', () => {
  it('rowsWords and listWords', () => {
    expect(rowsWords([4])).toBe('row 4');
    expect(rowsWords([5, 4])).toBe('rows 4 and 5');
    expect(rowsWords([4, 5, 6, 7, 8])).toBe('rows 4 to 8');
    expect(rowsWords([4, 6, 8, 6])).toBe('rows 4, 6 and 8');
    expect(rowsWords([])).toBe('no rows');
    expect(listWords(['a'])).toBe('a');
    expect(listWords(['a', 'b', 'c'])).toBe('a, b and c');
  });

  it('groupByFloor groups by floor, then character', () => {
    const one = kessa.filter((s) => s.floor === 1).slice(0, 2);
    const orrin = defaultRivals.find((s) => s.characterId === 'orrin' && s.floor === 2)!;
    const groups = groupByFloor([...one, orrin], content);
    expect(groups.map((g) => g.floor)).toEqual([1, 2]);
    expect(groups[0]!.count).toBe(2);
    expect(groups[0]!.line).toMatch(/^Floor 1: 2 decks, rows? .*, all Kessa$/);
    expect(groups[1]!.line).toBe(`Floor 2: 1 deck, row ${orrin.row}, Orrin`);
    const mixed = groupByFloor([one[0]!, defaultRivals.find((s) => s.characterId === 'nettle' && s.floor === 1)!], content);
    expect(mixed[0]!.line).toMatch(/: Kessa 1, Nettle 1$/);
  });

  it('snapshotExtras names a bonus and a non-default reload only', () => {
    expect(snapshotExtras({ bonus: {}, reloadMs: content.rules.reloadMs }, content)).toBeNull();
    expect(snapshotExtras({ bonus: { might: 2 }, reloadMs: 2500 }, content)).toBe('Starts with 2 Might · reload 2.5s');
  });
});

describe('shareView', () => {
  it('a run that ended before row 4 has nothing to share', () => {
    const { state } = playRun(3, 'kessa', STRONG);
    const v = shareView(state, 'Tamsin', HREF, STRONG);
    expect(v.url).toBeNull();
    expect(v.payload).toBeNull();
    expect(v.count).toBe(0);
    expect(v.empty).toMatch(/ended before row 4 of floor 1/);
  });

  it('a finished run gives the link from runLinkPayload, on the game address, with the sanitised name', () => {
    const c = multiFloor(3);
    const { state } = playRun(11, 'orrin', c);
    const v = shareView(state, '  Tamsin   Reed ', HREF, c);
    expect(v.name).toBe('Tamsin Reed');
    expect(v.nameNote).toBeNull();
    expect(v.url).not.toBeNull();
    expect(v.url!.startsWith('https://x.github.io/chainwright/#rivals=cw1.')).toBe(true);
    expect(v.url).not.toContain('seed=');
    expect(findRunLink(v.url!)).toBe(runLinkPayload(state, 'Tamsin Reed', c));
    // The payload a submission carries is the link's own.
    expect(v.payload).toBe(findRunLink(v.url!));
    const decoded = decodeRunLink(findRunLink(v.url!), c);
    expect(decoded.ok && decoded.snapshots.length).toBe(v.count);
    expect(decoded.ok && decoded.name).toBe('Tamsin Reed');
    expect(v.carries).toMatch(new RegExp(`^${v.count} decks: floor 1, rows? `));
    expect(v.floors.reduce((n, f) => n + f.count, 0)).toBe(v.count);
  });

  it('explains names that are empty, too long or hold hidden characters', () => {
    const c = multiFloor(3);
    const { state } = playRun(11, 'orrin', c);
    expect(shareView(state, '', HREF, c)).toMatchObject({ name: 'A rival', nameNote: expect.stringContaining('"A rival"') });
    const long = shareView(state, 'x'.repeat(50), HREF, c);
    expect(long.name).toBe('x'.repeat(20));
    expect(long.nameNote).toMatch(/at most 20 characters/);
    expect(shareView(state, 'Fox‮gnirts', HREF, c).name).toBe('Foxgnirts');
    const invisible = shareView(state, '\u3164\u200b', HREF, c);
    expect(invisible.name).toBe('A rival');
    expect(invisible.nameNote).toBe('Nothing visible is left of that name, so you are shown as "A rival".');
    const markup = shareView(state, '<b>Hi</b> 🦊', HREF, c);
    expect(markup.name).toBe('<b>Hi</b> 🦊');
    expect(markup.nameNote).toBeNull();
  });
});

describe('importView and mergeMessage', () => {
  const snaps = onePerPlace(kessa).slice(0, 4);
  const payload = encodeRunLink(snaps, 'Tamsin <i>', content);
  const decoded = decodeRunLink(payload, content);

  it('an offer lists each deck to look at, and says when the sharer gave no name', () => {
    const v = importView(decoded, [], content);
    if (v.kind !== 'offer') throw new Error('expected an offer');
    expect(v.named).toBe(true);
    expect(v.entries.map((e) => e.where)).toEqual(snaps.map((s) => `Floor ${s.floor}, row ${s.row}`));
    expect(v.entries.map((e) => e.deck)).toEqual(snaps.map((s) => s.deck));
    const anon = importView(decodeRunLink(encodeRunLink(snaps, '\u3164\u200b', content), content), [], content);
    expect(anon.kind === 'offer' && anon.named).toBe(false);
  });

  it('a refused link shows the run module’s reason', () => {
    const bad = decodeRunLink('cw1.AAAA', content);
    expect(importView(bad, [], content)).toEqual({ kind: 'refused', reason: (bad as { reason: string }).reason });
    expect(importView(decodeRunLink('', content), [], content).kind).toBe('refused');
  });

  it('an offer says who it is from, how many decks per floor and character, and what adding would do', () => {
    const v = importView(decoded, [], content);
    if (v.kind !== 'offer') throw new Error('expected an offer');
    expect(v.from).toBe('Tamsin <i>');
    expect(v.count).toBe(4);
    expect(v.lead).toMatch(/^It carries 4 decks recorded by Kessa, from \d floors? of a run\.$/);
    expect(v.floors.reduce((n, f) => n + f.count, 0)).toBe(4);
    expect(v.preview).toBeNull();
    expect(v.canAdd).toBe(true);
    const some = importView(decoded, [snaps[0]!], content);
    expect(some.kind === 'offer' && some.preview).toBe('You already have 1 of them; 3 would be new.');
    const all = importView(decoded, snaps, content);
    expect(all.kind === 'offer' && all.preview).toBe('You already have all 4 of these decks, so adding would change nothing.');
    const blocked = importView(decoded, null, content);
    expect(blocked.kind === 'offer' && blocked.canAdd).toBe(false);
  });

  it('warns when the cap would drop the oldest', () => {
    // MAX_COLLECTED_RIVALS distinct decks: bundled decks in every rotation of their order.
    const taken = new Set(snaps.map(rivalKey));
    const full: RivalSnapshot[] = [];
    for (const s of defaultRivals) {
      for (let k = 0; k < s.deck.length && full.length < MAX_COLLECTED_RIVALS; k++) {
        const r = { ...s, deck: [...s.deck.slice(k), ...s.deck.slice(0, k)] };
        if (!taken.has(rivalKey(r))) {
          taken.add(rivalKey(r));
          full.push(r);
        }
      }
    }
    expect(full).toHaveLength(MAX_COLLECTED_RIVALS);
    const v = importView(decoded, full, content);
    expect(v.kind === 'offer' && v.preview).toBe(`You can keep at most ${MAX_COLLECTED_RIVALS} rivals, so the 4 oldest would be dropped.`);
  });

  it('mergeMessage', () => {
    expect(mergeMessage({ rivals: [], added: 3, duplicates: 1, invalid: 0, dropped: 0 }, 'Tamsin')).toBe(
      'Added 3 rivals from Tamsin. 1 you already had. New runs meet them at Rival nodes on the same floor.',
    );
    expect(mergeMessage({ rivals: [], added: 0, duplicates: 2, invalid: 0, dropped: 0 }, 'Tamsin')).toBe(
      'You already had all 2 of these decks, so nothing was added.',
    );
    expect(mergeMessage({ rivals: [], added: 1, duplicates: 0, invalid: 0, dropped: 2 }, 'T')).toMatch(/The 2 oldest rivals were dropped to stay within 300\./);
    expect(mergeMessage({ rivals: [], added: 0, duplicates: 0, invalid: 0, dropped: 0 }, 'T')).toBe('Nothing was added.');
  });
});

describe('collectedView', () => {
  it('lists newest first with name, character, floor and row and deck size', () => {
    const list = defaultRivals.slice(0, 3).map((s, i) => ({ ...s, name: `R${i}` }));
    const v = collectedView(list, content);
    expect(v.count).toBe(3);
    expect(v.headline).toBe('3 rivals collected');
    expect(v.entries.map((e) => e.name)).toEqual(['R2', 'R1', 'R0']);
    const e = v.entries[2]!;
    const s = list[0]!;
    expect(e.key).toBe(rivalKey(s));
    expect(e.where).toBe(`Floor ${s.floor}, row ${s.row}`);
    expect(e.character).toBe(`${content.characterById.get(s.characterId)!.name}, ${content.characterById.get(s.characterId)!.title}`);
    expect(e.deckLine).toMatch(new RegExp(`^${s.deck.length} cards?`));
    expect(v.ignored).toBeNull();
    expect(collectedView([], content).headline).toBe('No rivals collected');
    const none = { invalid: 0, duplicates: 0, overCap: 0, unreadable: false };
    expect(collectedView([], content, { ...none, invalid: 2 }).ignored).toBe('2 stored rivals are not valid in this version of the game and are ignored.');
    expect(collectedView([], content, { ...none, unreadable: true }).ignored).toMatch(/could not be read/);
    expect(e.extrasFull).toMatch(/^(No starting bonus|Starts with .+) · reload \d\.\ds \((the usual|usually 3\.0s)\)$/);
  });

  it('dropsWords states each kind of dropped entry separately, and nothing when none', () => {
    const none = { invalid: 0, duplicates: 0, overCap: 0, unreadable: false };
    expect(dropsWords(none, 'ignored')).toBeNull();
    expect(dropsWords({ ...none, invalid: 1 }, 'ignored')).toBe('1 stored rival is not valid in this version of the game and is ignored.');
    expect(dropsWords({ ...none, duplicates: 2 }, 'ignored')).toBe('2 stored rivals repeat another one and are ignored.');
    expect(dropsWords({ ...none, overCap: 3 }, 'ignored')).toBe('Only the newest 300 rivals are kept, so the 3 oldest are ignored.');
    expect(dropsWords({ invalid: 1, duplicates: 1, overCap: 1, unreadable: false }, 'removed')).toBe(
      '1 stored rival is not valid in this version of the game and was removed. 1 stored rival repeats another one and was removed. Only the newest 300 rivals are kept, so the oldest one was removed.',
    );
    expect(mergeMessage({ rivals: [], added: 1, duplicates: 0, invalid: 0, dropped: 0 }, 'T', { ...none, duplicates: 1 })).toBe(
      'Added 1 rival from T. New runs meet them at Rival nodes on the same floor. 1 stored rival repeats another one and was removed.',
    );
    expect(mergeMessage({ rivals: [], added: 1, duplicates: 0, invalid: 0, dropped: 0 }, 'T', none)).toBe('Added 1 rival from T. New runs meet them at Rival nodes on the same floor.');
  });
});

describe('Rival nodes and rival fights', () => {
  it('rivalNodesNote counts the floor’s Rival nodes without saying which is which', () => {
    expect(rivalNodesNote({ nodes: 0 })).toBeNull();
    expect(rivalNodesNote({ nodes: 1 })).toBe('This floor has 1 Rival node.');
    // Only the number: the same however many hold a recorded deck.
    expect(rivalNodesNote({ nodes: 3, withDeck: 3 } as { nodes: number })).toBe('This floor has 3 Rival nodes.');
    expect(rivalNodesNote({ nodes: 3, withDeck: 0 } as { nodes: number })).toBe('This floor has 3 Rival nodes.');
    expect(NODE_TYPE_INFO.rival.description).toMatch(/elite's either way/);
    expect(NODE_TYPE_INFO.rival.description).toMatch(/one of this floor's elites instead/);
  });

  const c = multiFloor(3);
  const collectedOne = { ...defaultRivals.find((s) => s.floor === 1)!, deck: [...defaultRivals.find((s) => s.floor === 1)!.deck].reverse(), name: 'Pal 🦊' };

  it('the map strip and the step before the fight name no rival; the fight then shows who', () => {
    let run: RunState = toRivalEncounter(createRun(21, 'kessa', { collected: [collectedOne], bundled: defaultRivals }, c), c);
    const node = getNode(run, run.path[run.path.length - 1]!);
    const slot = run.rivals.find((r) => r.nodeId === node.id && r.floor === run.floor)!;
    const info = describeNode(run, node, c);
    expect(info.title).toBe(`Rival, row ${node.row}`);
    expect(info.text).toBe(NODE_TYPE_INFO.rival.description);
    expect(info.text).not.toContain(slot.snapshot!.name);
    expect(currentRival(run, c)).toBeNull();
    run = applyAction(run, { type: 'startFight' }, c);
    const rv = currentRival(run, c)!;
    const v = rivalFightView(rv, c);
    expect(v.name).toBe(slot.snapshot!.name);
    expect(v.recorded).toBe(`Their deck was recorded on floor ${slot.snapshot!.floor}, row ${slot.snapshot!.row} of their run.`);
    expect(v.source).toBe(slot.source === 'collected' ? 'One of the rivals you collected from a run link.' : "One of the game's bundled rivals.");
    expect(opponentRole({ rival: rv })).toBe(`Rival · ${rv.characterName}, ${rv.characterTitle}`);
    expect(opponentRole({ rival: null })).toBe('Enemy');
    expect(eliteStoodInForRival(run, run.history[run.history.length - 1]!)).toBe(false);
  });

  it('a Rival node with no deck: described exactly as one with a deck before the fight; afterwards the stand-in can be named', () => {
    const withDeck = toRivalEncounter(createRun(21, 'kessa', { bundled: defaultRivals }, c), c);
    let run: RunState = toRivalEncounter(createRun(21, 'kessa', { collected: [], bundled: [] }, c), c);
    expect(rivalNodeCounts(run).withDeck).toBe(0);
    expect(rivalNodeCounts(withDeck).withDeck).toBeGreaterThan(0);
    const node = getNode(run, run.path[run.path.length - 1]!);
    expect(describeNode(run, node, c)).toEqual(describeNode(withDeck, getNode(withDeck, withDeck.path[withDeck.path.length - 1]!), c));
    expect(describeNode(run, node, c).text).not.toMatch(/stands? in|no other player/i);
    run = applyAction(run, { type: 'startFight' }, c);
    const rec = run.history[run.history.length - 1]!;
    expect(rec.nodeType).toBe('elite');
    expect(eliteStoodInForRival(run, rec)).toBe(true);
  });

  it('the run summary names a rival that ended the run', () => {
    // Rivals with a lot of health: the first rival fight is lost.
    const rules = { ...c.rules, run: { ...c.rules.run, rivals: { ...c.rules.run.rivals, health: c.rules.run.rivals.health.map((r) => r.map(() => 999)) } } };
    const wall = { ...c, rules };
    let run: RunState = toRivalEncounter(createRun(21, 'kessa', { bundled: defaultRivals }, wall), wall);
    run = applyAction(run, { type: 'startFight' }, wall);
    run = applyAction(run, { type: 'finishFight' }, wall);
    expect(run.phase).toBe('over');
    const s = runSummary(run, wall);
    const rv = currentRival(run, wall)!;
    expect(s.endedBy).toBe(rv.name);
    expect(s.endedByRival).toBe(`a rival playing ${rv.characterName}, ${rv.characterTitle}`);
    // A loss at a Rival node in rows 4-8 still has that fight's deck to share.
    expect(shareView(run, 'Me', HREF, wall).count).toBeGreaterThan(0);
  });
});

// Development only: reaching the rival screens (DESIGN.md 6.1) reliably from the harness. Never
// imported by src/, so never part of the production bundle.
//
// - Content variants (harness.ts): "rivals" (easy enemies, maps heavy with Rival nodes) and
//   "rivalwall" (the same, but every rival has 999 health, so the first rival ends the run).
// - &collect=sample: adds a few sample collected rivals (bundled decks reversed, so they are new
//   decks, under the names "Harness Friend" and "Lab <b>Partner</b> 🧪") to the harness's own
//   collected rivals.
// - &at=map-rival | rival | rival-collected | rival-bundled | over | win: replaces the harness's
//   saved run with a new one played (by a simple scripted player) to the map with a Rival node
//   reachable, to the step before a floor-1 rival fight (of that source), or to the end of the run
//   (over: heading for Rival nodes; win: avoiding them, and only a victory counts). &seed= and
//   &char= choose the first seed tried and the character; &pool=none plays a run with no rivals at
//   all (every Rival node holds a stand-in elite). The parameters are then removed from the
//   address, so reloading resumes the saved run instead of building it again.
// - &links=1: a page of ready-made run links for this harness content: valid ones and broken ones.

import {
  applyAction,
  createRun,
  currentEvent,
  currentNode,
  defaultRivals,
  encodeRunLink,
  getNode,
  pendingCardChoice,
  selectableNodes,
  validateRivalSnapshot,
  type MapNode,
  type RivalSnapshot,
  type RunAction,
  type RunState,
} from '../src/run';
import { defaultContent, type CharacterId, type Content, type DeckEntry, type Rules } from '../src/sim';
import { h } from '../src/ui/dom';
import type { RivalStore } from '../src/ui/rivalStore';
import { RUN_LINK_PARAM } from '../src/ui/runLinkUrl';
import type { RunStore } from '../src/ui/storage';
import { contentWith } from './labContent';

/** Easy enemies and maps with many Rival nodes; `wall`: every rival has 999 health. */
export function rivalsContent(wall: boolean): Content {
  const base = defaultContent.rules;
  const rivals = base.run.rivals;
  const rules: Rules = {
    ...base,
    run: {
      ...base.run,
      nodeWeights: { ...base.run.nodeWeights, rival: 40 },
      rivals: wall ? { ...rivals, health: rivals.health.map((row) => row.map(() => 999)) } : rivals,
    },
  };
  return contentWith((e) => ({ ...e, health: 12, deck: ['jab'] }), rules);
}

/** Sample collected rivals: two bundled decks per floor, reversed (so they are new decks), renamed. */
export function sampleCollected(content: Content): RivalSnapshot[] {
  const out: RivalSnapshot[] = [];
  const names = ['Harness Friend', 'Lab <b>Partner</b> 🧪'];
  for (let floor = 1; floor <= content.rules.run.floors; floor++) {
    const here = defaultRivals.filter((s) => s.floor === floor && s.deck.length > 1).slice(0, 2);
    here.forEach((s, i) => {
      // Reversed, it is a new deck; if the order matters to its legality, the deck as it is.
      const r = validateRivalSnapshot({ ...s, deck: [...s.deck].reverse(), name: names[i % names.length] }, content);
      const plain = validateRivalSnapshot({ ...s, name: names[i % names.length] }, content);
      if (r.ok) out.push(r.value);
      else if (plain.ok) out.push(plain.value);
    });
  }
  return out;
}

export type HarnessTarget = 'map-rival' | 'rival' | 'rival-collected' | 'rival-bundled' | 'over' | 'win';
const TARGETS: readonly string[] = ['map-rival', 'rival', 'rival-collected', 'rival-bundled', 'over', 'win'];

/** The node on floor 1 a target heads for, or null. */
function targetNode(run: RunState, target: HarnessTarget): string | null {
  if (target === 'over' || target === 'win' || target === 'map-rival') return null;
  const slot = run.rivals.find(
    (r) => r.floor === 1 && (target === 'rival' ? true : target === 'rival-collected' ? r.source === 'collected' : r.source === 'bundled'),
  );
  return slot ? slot.nodeId : null;
}

function nextAction(s: RunState, content: Content, goal: string | null, avoidRivals: boolean): RunAction {
  switch (s.phase) {
    case 'draft':
      return { type: 'draftPick', index: 0 };
    case 'map': {
      const options = selectableNodes(s).map((id) => getNode(s, id));
      const leadsTo = (n: MapNode, id: string): boolean => n.id === id || n.next.some((x) => leadsTo(getNode(s, x), id));
      const leadsToRival = (n: MapNode): boolean => n.type === 'rival' || n.next.some((x) => leadsToRival(getNode(s, x)));
      const pick = avoidRivals
        ? (options.find((n) => n.type !== 'rival') ?? options[0]!)
        : ((goal && s.floor === 1 ? options.find((n) => leadsTo(n, goal)) : undefined) ??
          options.find((n) => n.type === 'rival') ??
          options.find(leadsToRival) ??
          options[0]!);
      return { type: 'chooseNode', nodeId: pick.id };
    }
    case 'encounter':
      return { type: 'startFight' };
    case 'fight':
      return { type: 'finishFight' };
    case 'reward':
      return { type: 'takeReward', index: 0 };
    case 'rest':
      return { type: 'restHeal' };
    case 'shop':
      return { type: 'leaveShop' };
    case 'event': {
      const ev = currentEvent(s, content)!;
      if (ev.chosen === null) {
        const avail = ev.choices.filter((c) => c.available);
        return { type: 'chooseEventOption', index: avail[avail.length - 1]!.index };
      }
      if (ev.done) return { type: 'leaveEvent' };
      const step = ev.step!;
      if (step.kind === 'fight') return { type: 'startFight' };
      if (step.kind === 'takeCard') return { type: 'takeEventCard', index: 0 };
      return { type: 'pickEventCard', index: pendingCardChoice(s, content)!.eligible[0]! };
    }
    case 'floorCleared':
      return { type: 'nextFloor' };
    case 'over':
      throw new Error('over');
  }
}

/**
 * A run, from `seed` on (trying later seeds when one does not get there), played to the target:
 * the step before a floor-1 rival fight of that source, or the end of the run.
 */
export function playTo(content: Content, target: HarnessTarget, seed: number, collected: readonly RivalSnapshot[], character: CharacterId, bundled: readonly RivalSnapshot[] = defaultRivals): RunState | null {
  for (let tries = 0; tries < 200; tries++) {
    let s = createRun(seed + tries, character, { collected, bundled }, content);
    const goal = targetNode(s, target);
    const toEnd = target === 'over' || target === 'win';
    if (target.startsWith('rival') && goal === null) continue;
    const reached = (x: RunState): boolean => {
      if (target === 'over') return x.phase === 'over';
      if (target === 'win') return x.phase === 'over' && x.outcome === 'victory';
      if (target === 'map-rival') return x.phase === 'map' && x.floor === 1 && selectableNodes(x).some((id) => getNode(x, id).type === 'rival');
      return x.phase === 'encounter' && x.floor === 1 && currentNode(x)?.id === goal;
    };
    try {
      for (let guard = 0; guard < 3000; guard++) {
        if (reached(s)) return s;
        if (s.phase === 'over' || (!toEnd && s.floor > 1)) break;
        s = applyAction(s, nextAction(s, content, goal, target === 'win'), content);
      }
    } catch {
      // Try the next seed.
    }
  }
  return null;
}

/** Apply &collect= and &at= before the app starts. Returns a notice for the page, or null. */
export function prepareHarness(params: URLSearchParams, content: Content, store: RunStore, rivals: RivalStore): string | null {
  const notes: string[] = [];
  if (params.get('collect') === 'sample') {
    const r = rivals.add(sampleCollected(content));
    notes.push(r.ok ? `Sample collected rivals: ${r.value.added} added.` : r.error);
  }
  const at = params.get('at') as HarnessTarget | null;
  if (at && TARGETS.includes(at)) {
    const loaded = rivals.load();
    const seed = Number(params.get('seed')) || 1;
    const character = (['kessa', 'orrin', 'nettle', 'vex', 'brakka', 'odalys'].includes(params.get('char') ?? '') ? params.get('char') : 'kessa') as CharacterId;
    // &pool=none: a run with no rivals at all, so every Rival node holds a stand-in elite.
    const none = params.get('pool') === 'none';
    const run = playTo(content, at, seed, none || !loaded.ok ? [] : loaded.rivals, character, none ? [] : defaultRivals);
    if (run) {
      store.save(run);
      notes.push(`Harness: a run (seed ${run.seed}) was played to "${at}".`);
    } else notes.push(`Harness: no seed from ${seed} reached "${at}".`);
  }
  // Reloading must resume the saved run, not build it again.
  if (params.has('at') || params.has('collect')) {
    const url = new URL(location.href);
    url.searchParams.delete('at');
    url.searchParams.delete('collect');
    url.searchParams.delete('seed');
    url.searchParams.delete('char');
    url.searchParams.delete('pool');
    history.replaceState(history.state, '', url.href);
  }
  return notes.length ? notes.join(' ') : null;
}

// ---------------------------------------------------------------------------
// Ready-made links
// ---------------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function toB64(bytes: readonly number[]): string {
  let out = '';
  let acc = 0;
  let bits = 0;
  for (const b of bytes) {
    acc = ((acc << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      out += B64[(acc >> bits) & 63];
    }
  }
  if (bits > 0) out += B64[(acc << (6 - bits)) & 63];
  return out;
}

const fnv1a = (bytes: readonly number[]): number => {
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193);
  return h >>> 0;
};

/** A deck entry as the link's dictionary writes it ("strike", "slam+", "prime~-200", "slam+~500"). */
const keyOf = (e: DeckEntry): string =>
  typeof e === 'string' ? e : `${e.cardId}${e.upgraded ? '+' : ''}${e.durationDeltaMs ? `~${e.durationDeltaMs}` : ''}`;

/**
 * A run link payload written byte by byte in the link format (src/run/runLink.ts, version 1)
 * WITHOUT any check, so the harness can make intact links whose decks the game must refuse.
 * `characterIndex` overrides a deck's character byte (0 Kessa, 1 Orrin, 2 Nettle).
 */
export function rawPayload(snaps: readonly (Pick<RivalSnapshot, 'floor' | 'row' | 'deck' | 'bonus' | 'reloadMs'> & { characterIndex: number })[], name: string): string {
  const utf8 = [...new TextEncoder().encode(name)];
  const dict: string[] = [];
  for (const s of snaps) for (const e of s.deck) if (!dict.includes(keyOf(e))) dict.push(keyOf(e));
  const out: number[] = [utf8.length, ...utf8, dict.length];
  for (const k of dict) out.push(k.length, ...[...k].map((c) => c.charCodeAt(0)));
  out.push(snaps.length);
  for (const s of snaps) {
    out.push(s.characterIndex, s.floor, s.row, s.reloadMs / 100);
    const order = ['block', 'might', 'thorns', 'energy'] as const;
    out.push(order.reduce((m, k, bit) => (s.bonus[k] ? m | (1 << bit) : m), 0));
    for (const k of order) if (s.bonus[k]) out.push(s.bonus[k]!); // values below 128: one varint byte
    out.push(s.deck.length, ...s.deck.map((e) => dict.indexOf(keyOf(e))));
  }
  const hsh = fnv1a(out);
  return `cw1.${toB64([...out, (hsh >>> 24) & 255, (hsh >>> 16) & 255, (hsh >>> 8) & 255, hsh & 255])}`;
}

const CHAR_INDEX: Record<CharacterId, number> = { kessa: 0, orrin: 1, nettle: 2, vex: 3, brakka: 4, odalys: 5 };
const raw = (s: RivalSnapshot, over: Partial<RivalSnapshot> & { characterIndex?: number } = {}) => ({
  characterIndex: CHAR_INDEX[s.characterId],
  floor: s.floor,
  row: s.row,
  deck: s.deck,
  bonus: s.bonus,
  reloadMs: s.reloadMs,
  ...over,
});

/** Ready-made links: [label, payload]. Valid ones first, then each kind of refusal. */
export function harnessLinks(content: Content): [string, string][] {
  // Kessa decks, one per floor and row, as a finished run would carry.
  const kessa = defaultRivals.filter((s) => s.characterId === 'kessa' && s.deck.some((e) => content.cardById.get(typeof e === 'string' ? e : e.cardId)?.owner === 'kessa'));
  const byPlace = new Map<string, RivalSnapshot>();
  for (const s of kessa) if (!byPlace.has(`${s.floor}:${s.row}`)) byPlace.set(`${s.floor}:${s.row}`, s);
  const full = [...byPlace.values()].sort((a, b) => a.floor - b.floor || a.row - b.row);
  const valid = encodeRunLink(full, 'Tamsin Reed', content);
  const small = encodeRunLink(full.filter((s) => s.floor === 1).slice(0, 2), 'Lab <img src=x onerror=alert(1)> Tester', content);
  const emoji = encodeRunLink(full.filter((s) => s.floor === 2).slice(0, 1), '🦊 Fox\u202Egnirts\u200b', content);
  const nameless = encodeRunLink(full.filter((s) => s.floor === 3).slice(0, 1), '\u3164\u2800\u200b', content);
  const longName = encodeRunLink(full.filter((s) => s.floor === 1).slice(0, 1), '👨‍👩‍👧‍👦🦊🧪Ünïcødé Wåndérer the Thirdlongname', content);
  const mid = Math.floor(valid.length / 2);
  const flip = valid[mid] === 'A' ? 'B' : 'A';
  const first = full[0]!;
  // The biggest floor-3 deck, claiming to be from floor 1, row 4: right in form, impossible for that depth.
  const rich = [...defaultRivals].filter((s) => s.floor === 3).sort((a, b) => b.deck.length - a.deck.length)[0]!;
  const sevenStrikes = { ...first, floor: 3, row: 8, deck: [...Array(7).fill('strike'), 'parry'] as DeckEntry[] };
  return [
    ['Valid: a whole run (Tamsin Reed)', valid],
    ['Valid: 2 decks, a name with markup', small],
    ['Valid: 1 deck, an emoji, a bidi override and a zero-width space in the name', emoji],
    ['Valid: 1 deck, a name with nothing visible', nameless],
    ['Valid: 1 deck, a long name with a family emoji and accents', longName],
    ['Damaged: one character changed', `${valid.slice(0, mid)}${flip}${valid.slice(mid + 1)}`],
    ['Truncated: cut in half', valid.slice(0, mid)],
    ['Illegal: a Kessa deck under Orrin', rawPayload([raw(first, { characterIndex: 1 })], 'Pool Swapper')],
    ['Illegal: a floor-3 deck claiming floor 1, row 4', rawPayload([raw(rich, { floor: 1, row: 4 })], 'Time Traveller')],
    ['Illegal: 7 copies of Strike', rawPayload([raw(sevenStrikes)], 'Strike Fan')],
    ['Illegal: a bonus no event grants (Block 5)', rawPayload([raw(first, { bonus: { block: 5 } })], 'Blocky')],
    ['Unknown card', rawPayload([raw(first, { deck: ['strike', 'no-such-card'] })], 'Future Player')],
    ['Two decks from the same floor and row', rawPayload([raw(first), raw(first, { deck: [...first.deck].reverse() })], 'Twice')],
    ['Too many decks (21)', rawPayload(Array.from({ length: 21 }, () => raw(first)), 'Greedy')],
    ['Unknown character', rawPayload([raw(first, { characterIndex: 7 })], 'Stranger')],
    ['Newer version (cw2)', `cw2.${valid.slice(4)}`],
    ['Not a run link', 'hello-there'],
    ['Empty', ''],
    ['Too long', `cw1.${'A'.repeat(9000)}`],
  ];
}

/** The links page (&links=1). */
export function mountLinks(root: HTMLElement, content: Content): void {
  const base = new URL(location.href);
  base.searchParams.delete('links');
  base.hash = '';
  root.replaceChildren(
    h(
      'main',
      { class: 'screen' },
      h('h1', { class: 'section-title', text: 'Harness: ready-made run links' }),
      h('p', { class: 'lede', text: 'Each opens this harness content with the payload in the fragment. The payloads also work on the real game (append #rivals=<payload> to its address).' }),
      h(
        'ol',
        { class: 'runlink__floors' },
        ...harnessLinks(content).map(([label, payload]) =>
          h(
            'li',
            null,
            h('a', { text: label, attrs: { href: `${base.href.replace(/#$/, '')}#${RUN_LINK_PARAM}=${payload}`, 'data-link': label } }),
            h('code', { class: 'muted small', text: ` ${payload.length > 60 ? `${payload.slice(0, 60)}… (${payload.length} chars)` : payload}`, attrs: { 'data-payload': payload }, style: { display: 'block', 'min-width': '0', 'overflow-wrap': 'anywhere' } }),
          ),
        ),
      ),
    ),
  );
}

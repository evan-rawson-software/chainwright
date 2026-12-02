// Saving and loading a run as versioned plain JSON. The run module never touches storage; the UI
// stores the string (e.g. in localStorage) and hands it back.

import { defaultContent, validateDeck, type CharacterId, type Content } from '../sim';
import { findNode } from './map';
import { createRun, recordFight, rewardOfferFor } from './run';
import type { FightRecord, MapNode, RunPhase, RunState } from './types';

export const RUN_SAVE_FORMAT = 'chainwright-run';
/** Bump when RunState changes shape; older saves are then rejected (or migrated here). */
export const RUN_SAVE_VERSION = 1;

export interface RunSave {
  format: typeof RUN_SAVE_FORMAT;
  version: number;
  run: RunState;
}

const PHASES: readonly RunPhase[] = ['draft', 'map', 'encounter', 'fight', 'reward', 'rest', 'over'];
const STATE_KEYS = [
  'seed',
  'characterId',
  'maxHealth',
  'health',
  'deck',
  'phase',
  'map',
  'bossId',
  'draftOffers',
  'path',
  'history',
  'reward',
  'outcome',
] as const;

/** The run as a JSON string: { format, version, run }. */
export function serializeRun(state: RunState): string {
  const save: RunSave = { format: RUN_SAVE_FORMAT, version: RUN_SAVE_VERSION, run: state };
  return JSON.stringify(save);
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isStrArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Deep equality of plain JSON values. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isRec(a) && isRec(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined);
    const kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
  }
  return false;
}

class Corrupt extends Error {}
function check(cond: boolean, message: string): asserts cond {
  if (!cond) throw new Corrupt(message);
}

/**
 * Read a saved run. Never throws: returns { ok: false, error } for anything that is not a valid,
 * current-version save of a reachable run state. Everything derived from the seed (map, boss,
 * draft offers, enemies, reward offers, fight outcomes) is regenerated and must match.
 */
export function deserializeRun(
  text: string,
  content: Content = defaultContent,
): { ok: true; state: RunState } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Saved run is not valid JSON.' };
  }
  try {
    check(isRec(raw) && raw.format === RUN_SAVE_FORMAT, 'Not a Chainwright run save.');
    check(
      raw.version === RUN_SAVE_VERSION,
      `Saved run is version ${String(raw.version)}; this game reads version ${RUN_SAVE_VERSION}.`,
    );
    return { ok: true, state: checkState(raw.run, content) };
  } catch (e) {
    if (e instanceof Corrupt) return { ok: false, error: e.message };
    return { ok: false, error: `Saved run is corrupt (${e instanceof Error ? e.message : String(e)}).` };
  }
}

function checkState(r: unknown, content: Content): RunState {
  check(isRec(r), 'Saved run has no run state.');
  for (const k of Object.keys(r)) check((STATE_KEYS as readonly string[]).includes(k), `Saved run has an unknown field "${k}".`);
  check(isInt(r.seed) && r.seed >= 0 && r.seed <= 0xffffffff, 'Saved run has an invalid seed.');
  check(typeof r.characterId === 'string' && content.characterById.has(r.characterId), 'Saved run has an unknown character.');
  const characterId = r.characterId as CharacterId;
  const fresh = createRun(r.seed, characterId, content);

  check(r.maxHealth === fresh.maxHealth, 'Saved run has the wrong maximum health.');
  check(isInt(r.health) && r.health >= 0 && r.health <= fresh.maxHealth, 'Saved run has invalid health.');
  check(typeof r.phase === 'string' && (PHASES as readonly string[]).includes(r.phase), 'Saved run has an unknown phase.');
  const phase = r.phase as RunPhase;
  check(same(r.map, fresh.map), 'Saved map does not match its seed.');
  check(r.bossId === fresh.bossId, 'Saved boss does not match its seed.');
  check(same(r.draftOffers, fresh.draftOffers), 'Saved draft offers do not match the seed.');

  // Deck.
  check(isStrArray(r.deck), 'Saved deck is not a list of card ids.');
  const deck = r.deck;
  if (deck.length > 0) check(validateDeck(deck, characterId, content).ok, 'Saved deck has unknown or foreign cards.');
  if (phase === 'draft') {
    check(deck.length < fresh.draftOffers.length, 'Saved draft has too many picks.');
    deck.forEach((id, i) => check(fresh.draftOffers[i]!.includes(id), `Saved draft pick ${i + 1} was not offered.`));
  } else {
    check(deck.length >= 1, 'Saved deck is empty.');
  }

  // Path.
  check(isStrArray(r.path), 'Saved path is not a list of node ids.');
  const path: MapNode[] = r.path.map((id) => {
    const n = findNode(fresh.map, id);
    check(n !== undefined, `Saved path has an unknown node "${id}".`);
    return n;
  });
  if (path.length > 0) check(path[0]!.row === 1, 'Saved path does not start in row 1.');
  for (let i = 1; i < path.length; i++) check(path[i - 1]!.next.includes(path[i]!.id), 'Saved path is not connected.');
  if (phase === 'draft') check(path.length === 0, 'Saved run is drafting but has moved on the map.');
  const current = path[path.length - 1];

  // Fights: one record per fight node on the path (none yet for the node of an "encounter").
  check(Array.isArray(r.history), 'Saved fight history is not a list.');
  const history = r.history as unknown[];
  const fightNodes = path.filter((n) => n.type !== 'rest');
  const expected = phase === 'encounter' ? fightNodes.length - 1 : fightNodes.length;
  check(history.length === expected, 'Saved fight history does not match the path.');
  const records: FightRecord[] = history.map((h, i) => {
    check(isRec(h), 'Saved fight record is not an object.');
    check(isStrArray(h.deck) && validateDeck(h.deck, characterId, content).ok, 'Saved fight record has an invalid deck.');
    check(isInt(h.healthBefore) && h.healthBefore >= 1 && h.healthBefore <= fresh.maxHealth, 'Saved fight record has invalid health.');
    const prev = i > 0 ? (history[i - 1] as FightRecord).enemyId : null;
    const { record } = recordFight({ ...fresh, deck: h.deck, health: h.healthBefore }, fightNodes[i]!, prev, content);
    check(same(h, record), `Saved fight ${i + 1} does not match a replay of it.`);
    if (i < history.length - 1) check(record.winner === 'a', 'Saved run continued after a lost fight.');
    return record;
  });
  const last = records[records.length - 1];

  // Phase-specific consistency.
  const reward = r.reward;
  const outcome = r.outcome;
  check(phase === 'reward' ? isRec(reward) : reward === null, 'Saved reward does not fit the phase.');
  check(phase === 'over' ? outcome === 'victory' || outcome === 'defeat' : outcome === null, 'Saved outcome does not fit the phase.');
  const lastIsCurrent = last !== undefined && current !== undefined && last.nodeId === current.id;
  switch (phase) {
    case 'draft':
      break;
    case 'map':
      check(deck.length >= fresh.draftOffers.length || path.length > 0, 'Saved run left the draft early.');
      if (current) {
        check(current.type !== 'boss', 'Saved run is on the map after the boss.');
        check(current.type === 'rest' || (lastIsCurrent && last.winner === 'a'), 'Saved run left a fight unfinished.');
        if (current.type !== 'rest') check(r.health === last!.healthAfter, 'Saved health does not match the last fight.');
      }
      break;
    case 'encounter':
      check(current !== undefined && current.type !== 'rest', 'Saved encounter is not at a fight node.');
      break;
    case 'fight':
      check(lastIsCurrent, 'Saved fight is not at the current node.');
      check(r.health === last!.healthBefore, 'Saved health does not match the fight.');
      break;
    case 'reward':
      check(lastIsCurrent && last!.winner === 'a', 'Saved reward without a won fight.');
      check(r.health === last!.healthAfter, 'Saved health does not match the last fight.');
      check(
        same(reward, { nodeId: current!.id, offer: rewardOfferFor(r.seed, characterId, current!, content) }),
        'Saved reward offer does not match its seed.',
      );
      break;
    case 'rest':
      check(current !== undefined && current.type === 'rest', 'Saved rest is not at a rest site.');
      break;
    case 'over':
      check(lastIsCurrent, 'Saved run ended away from a fight.');
      if (outcome === 'victory') check(current!.type === 'boss' && last!.winner === 'a', 'Saved victory without beating the boss.');
      else check(last!.winner !== 'a' && r.health === last!.healthAfter, 'Saved defeat does not match the last fight.');
      break;
  }

  return {
    seed: r.seed,
    characterId,
    maxHealth: fresh.maxHealth,
    health: r.health,
    deck: [...deck],
    phase,
    map: fresh.map,
    bossId: fresh.bossId,
    draftOffers: fresh.draftOffers,
    path: path.map((n) => n.id),
    history: records,
    reward: phase === 'reward' ? { nodeId: current!.id, offer: [...(reward as { offer: string[] }).offer] } : null,
    outcome: phase === 'over' ? (outcome as RunState['outcome']) : null,
  };
}

// Saving and loading a run as versioned plain JSON. The save is an action log: the seed, the
// character, the rivals the run was given (inputs, like the seed) and the actions applied since
// createRun. Loading replays the actions through applyAction, so a loaded state is one the rules can reach by construction. The run module never
// touches storage; the UI stores the string (e.g. in localStorage) and hands it back.
// A short hash of the resulting state is stored too, so a save made with other game content (a
// different map, offers or fight results from the same actions) is rejected instead of changing.

import { defaultContent, type CharacterId, type Content } from '../sim';
import { applyAction, createRunWithSlots, RunError } from './run';
import type { RivalSlot, RunAction, RunActionType, RunState } from './types';

export const RUN_SAVE_FORMAT = 'chainwright-run';
/**
 * Bump when the save changes shape; older saves are then rejected (or migrated here).
 * 4: Part B (the buyUpgrade action, shops' upgradeBought, and the 108-card pool, which changes
 * what a version-3 save's draft picks would take).
 * 5: Stage 4 Part A (Rival nodes change every map; the save carries the run's rivals).
 */
export const RUN_SAVE_VERSION = 5;
/** The most actions a save may hold (a whole run takes about a hundred). */
export const MAX_SAVE_ACTIONS = 2000;
/** The longest save text read (a whole run is a few kilobytes, its rivals a few more). */
export const MAX_SAVE_LENGTH = 300_000;

export interface RunSave {
  format: typeof RUN_SAVE_FORMAT;
  version: number;
  seed: number;
  characterId: CharacterId;
  /** Every Rival node's opponent, chosen at run start (RunState.rivals). */
  rivals: RivalSlot[];
  actions: RunAction[];
  /** Hash of the state the actions lead to (stateCheck): the replay must give the same state. */
  check: string;
}

/** FNV-1a hash of everything in the state but the action log, as 8 hex digits. */
function stateCheck(s: RunState): string {
  const text = JSON.stringify([
    s.seed, s.characterId, s.maxHealth, s.health, s.gold, s.bonus, s.reloadMs, s.deck, s.phase, s.floor, s.map,
    s.bossId, s.bossIds, s.draftOffers, s.path, s.history, s.reward, s.shop, s.event, s.seenEvents,
    s.removalsBought, s.outcome, s.rivals,
  ]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** The run as a JSON string: { format, version, seed, characterId, rivals, actions, check }. */
export function serializeRun(state: RunState): string {
  const save: RunSave = {
    format: RUN_SAVE_FORMAT,
    version: RUN_SAVE_VERSION,
    seed: state.seed,
    characterId: state.characterId,
    rivals: state.rivals,
    actions: state.actions,
    check: stateCheck(state),
  };
  return JSON.stringify(save);
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
/** A deck entry as JSON: a string, or a plain object with only instance fields (checked fully on replay). */
const isEntryShape = (v: unknown): boolean =>
  typeof v === 'string' ||
  (isRec(v) &&
    Object.keys(v).every((k) => k === 'cardId' || k === 'upgraded' || k === 'durationDeltaMs') &&
    typeof v.cardId === 'string' &&
    (v.upgraded === undefined || typeof v.upgraded === 'boolean') &&
    (v.durationDeltaMs === undefined || isInt(v.durationDeltaMs)));
const isDeck = (v: unknown): boolean => Array.isArray(v) && v.every(isEntryShape);
/** A fresh copy of a deck entry (no inherited or extra fields). */
const copyEntry = (v: unknown): unknown => {
  if (typeof v === 'string') return v;
  const r = v as Rec;
  const out: Rec = { cardId: r.cardId };
  if (r.upgraded !== undefined) out.upgraded = r.upgraded;
  if (r.durationDeltaMs !== undefined) out.durationDeltaMs = r.durationDeltaMs;
  return out;
};

class Corrupt extends Error {}
function check(cond: boolean, message: string): asserts cond {
  if (!cond) throw new Corrupt(message);
}

const SAVE_KEYS = ['format', 'version', 'seed', 'characterId', 'rivals', 'actions', 'check'];

/** The fields each action type has besides `type`, and what each must be. */
const ACTION_FIELDS: Record<RunActionType, Record<string, (v: unknown) => boolean>> = {
  draftPick: { index: isInt },
  chooseNode: { nodeId: (v) => typeof v === 'string' },
  startFight: {},
  finishFight: {},
  takeReward: { index: isInt },
  skipReward: {},
  restHeal: {},
  restUpgrade: { index: isInt },
  buyCard: { index: isInt },
  buyRemoval: { index: isInt },
  buyUpgrade: { index: isInt },
  leaveShop: {},
  chooseEventOption: { index: isInt },
  pickEventCard: { index: isInt },
  takeEventCard: { index: isInt },
  leaveEvent: {},
  nextFloor: {},
  reorderDeck: { deck: isDeck },
};

/** A saved action as a fresh, well-formed RunAction (not yet checked against the rules). */
function readAction(a: unknown, n: number): RunAction {
  check(isRec(a), `Saved action ${n} is not an object.`);
  const type = a.type;
  check(typeof type === 'string' && Object.hasOwn(ACTION_FIELDS, type), `Saved action ${n} has an unknown type.`);
  const fields = ACTION_FIELDS[type as RunActionType];
  const out: Rec = { type };
  for (const k of Object.keys(a)) {
    if (k === 'type') continue;
    check(Object.hasOwn(fields, k), `Saved action ${n} (${type}) has an unknown field "${k}".`);
  }
  for (const [k, ok] of Object.entries(fields)) {
    check(ok(a[k]), `Saved action ${n} (${type}) has an invalid "${k}".`);
    out[k] = Array.isArray(a[k]) ? (a[k] as unknown[]).map(copyEntry) : a[k];
  }
  return out as unknown as RunAction;
}

/**
 * Read a saved run. Never throws: returns { ok: false, error } for anything that is not a
 * current-version save whose actions are all legal when replayed from createRun. The loaded state
 * is the replayed one, so it is always a state the rules can reach.
 */
export function deserializeRun(
  text: string,
  content: Content = defaultContent,
): { ok: true; state: RunState } | { ok: false; error: string } {
  if (typeof text !== 'string') return { ok: false, error: 'Saved run is not text.' };
  if (text.length > MAX_SAVE_LENGTH) return { ok: false, error: 'Saved run is too large.' };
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
    for (const k of Object.keys(raw)) check(SAVE_KEYS.includes(k), `Saved run has an unknown field "${k}".`);
    check(isInt(raw.seed) && raw.seed >= 0 && raw.seed <= 0xffffffff, 'Saved run has an invalid seed.');
    check(
      typeof raw.characterId === 'string' && content.characterById.has(raw.characterId),
      'Saved run has an unknown character.',
    );
    check(Array.isArray(raw.actions), 'Saved run has no action list.');
    check(raw.actions.length <= MAX_SAVE_ACTIONS, 'Saved run has too many actions.');

    let state: RunState;
    try {
      // The rivals are checked strictly: one per Rival node of the run's maps, each a legal snapshot.
      state = createRunWithSlots(raw.seed, raw.characterId as CharacterId, raw.rivals, content);
    } catch (e) {
      if (e instanceof RunError) throw new Corrupt(`Saved run has invalid rivals (${e.message}).`);
      throw e;
    }
    (raw.actions as unknown[]).forEach((a, i) => {
      const action = readAction(a, i + 1);
      try {
        state = applyAction(state, action, content);
      } catch (e) {
        if (e instanceof RunError) throw new Corrupt(`Saved action ${i + 1} is not allowed (${e.message}).`);
        throw e;
      }
    });
    check(raw.check === stateCheck(state), 'Saved run does not match this version of the game (its content changed).');
    return { ok: true, state };
  } catch (e) {
    if (e instanceof Corrupt) return { ok: false, error: e.message };
    return { ok: false, error: `Saved run is corrupt (${e instanceof Error ? e.message : String(e)}).` };
  }
}

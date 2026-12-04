// What the browser remembers about learning the game (DESIGN.md 9.1 and 9.2), each under its own
// key, apart from the run's save, the collected rivals and the effects setting:
//
//   chainwright.training  {"v":1,"finished":["energy",…],"dismissed":false}  Training progress and the offer
//   chainwright.tips      {"v":1,"off":false,"seen":["map",…]}               tips seen, and tips on or off
//   chainwright.played    "1"                                                  a run has been started here
//
// Every access is wrapped: storage can be missing, blocked or full, and anything stored may be
// unreadable. Unreadable progress counts as none and never fails the page. Every change reads what is
// stored now, changes that, and writes it straight back, so two tabs never undo each other's changes.
// None of these keys is the run's save, so the run's stale-tab guard (sync.ts) never looks at them.

import { FX_KEY } from './fxSetting';
import { SHARE_NAME_STORAGE_KEY } from './rivalStore';
import { RUN_STORAGE_KEY, type KeyValueStore } from './storage';

export const TRAINING_KEY = 'chainwright.training';
export const TIPS_KEY = 'chainwright.tips';
export const PLAYED_KEY = 'chainwright.played';

export interface TrainingProgress {
  /** Lesson ids finished, in the order first finished. */
  finished: string[];
  /** The offer on character select was skipped (for good). */
  dismissed: boolean;
}

export interface TipsState {
  /** "Turn off tips": no tip shows. */
  off: boolean;
  /** Tip ids seen (dismissed, or their screen left). */
  seen: string[];
}

const strings = (x: unknown): string[] => (Array.isArray(x) ? [...new Set(x.filter((s): s is string => typeof s === 'string'))] : []);

const parse = (text: string | null): Record<string, unknown> | null => {
  if (text === null) return null;
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) && (v as Record<string, unknown>).v === 1 ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** Stored Training progress, read defensively: anything unreadable is no progress. Pure. */
export function parseTraining(text: string | null): TrainingProgress {
  const v = parse(text);
  return { finished: strings(v?.finished), dismissed: v?.dismissed === true };
}

/** Stored tip state, read defensively: anything unreadable is tips on, none seen. Pure. */
export function parseTips(text: string | null): TipsState {
  const v = parse(text);
  return { off: v?.off === true, seen: strings(v?.seen) };
}

export const serializeTraining = (p: TrainingProgress): string => JSON.stringify({ v: 1, finished: p.finished, dismissed: p.dismissed });
export const serializeTips = (t: TipsState): string => JSON.stringify({ v: 1, off: t.off, seen: t.seen });

/**
 * Whether the Training offer shows on character select (DESIGN.md 9.1, "The offer"): there is no
 * saved run, no run has ever been started in this browser, and Training has neither been finished
 * nor dismissed. Pure.
 */
export function offerTraining(o: { savedRun: boolean; playedBefore: boolean; progress: TrainingProgress; lessonIds: readonly string[] }): boolean {
  const finished = o.lessonIds.every((id) => o.progress.finished.includes(id));
  return !o.savedRun && !o.playedBefore && !finished && !o.progress.dismissed;
}

export interface LearnKeys {
  training: string;
  tips: string;
  played: string;
  /**
   * Keys whose presence shows a run was played here before the played flag existed (migrate): the
   * run's save (any phase, even unreadable), the effects setting (set only from a fight) and the
   * share name (set only from a run's summary). Collected rivals are not one: a new player may open
   * a run link first.
   */
  playedBefore: readonly string[];
}

export const LEARN_KEYS: LearnKeys = {
  training: TRAINING_KEY,
  tips: TIPS_KEY,
  played: PLAYED_KEY,
  playedBefore: [RUN_STORAGE_KEY, FX_KEY, SHARE_NAME_STORAGE_KEY],
};

export interface LearnStore {
  training(): TrainingProgress;
  finishLesson(id: string): void;
  dismissOffer(): void;
  tips(): TipsState;
  setTipsOff(off: boolean): void;
  seeTip(id: string): void;
  /** "Show the tips again": none seen, and tips on. */
  resetTips(): void;
  /** A run has been started in this browser (now, or before this was recorded: see migrate). */
  playedBefore(): boolean;
  markPlayed(): void;
  /**
   * Once per browser, when the page starts: a browser with no Training key yet has not seen this
   * version. If it already holds a save, an effects setting or a share name, a run was played here
   * before the played flag existed, so the flag is set now. The Training key is then written, so
   * later keys (a new player changing the effects setting during Training) never count.
   */
  migrate(): void;
}

/** The learning store over a key-value storage (`getStorage` is called on every access and may throw). */
export function createLearnStore(getStorage: () => KeyValueStore | null | undefined, keys: LearnKeys = LEARN_KEYS): LearnStore {
  const get = (key: string): string | null => {
    try {
      return getStorage()?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const set = (key: string, value: string): void => {
    try {
      getStorage()?.setItem(key, value);
    } catch {
      // Best effort: the page goes on, and the change holds until the page is left.
    }
  };
  // What this page changed, so a page whose storage fails still remembers it until it is left.
  let localTraining: TrainingProgress | null = null;
  let localTips: TipsState | null = null;
  let localPlayed = false;
  const training = (): TrainingProgress => {
    const stored = parseTraining(get(keys.training));
    if (!localTraining) return stored;
    return { finished: [...new Set([...stored.finished, ...localTraining.finished])], dismissed: stored.dismissed || localTraining.dismissed };
  };
  const tips = (): TipsState => {
    const text = get(keys.tips);
    return text === null && localTips ? localTips : parseTips(text);
  };
  const writeTraining = (p: TrainingProgress): void => {
    localTraining = p;
    set(keys.training, serializeTraining(p));
  };
  const writeTips = (t: TipsState): void => {
    localTips = t;
    set(keys.tips, serializeTips(t));
  };
  return {
    training,
    finishLesson(id) {
      const p = training();
      if (!p.finished.includes(id)) writeTraining({ ...p, finished: [...p.finished, id] });
    },
    dismissOffer() {
      writeTraining({ ...training(), dismissed: true });
    },
    tips,
    setTipsOff(off) {
      writeTips({ ...tips(), off });
    },
    seeTip(id) {
      const t = tips();
      if (!t.seen.includes(id)) writeTips({ ...t, seen: [...t.seen, id] });
    },
    resetTips() {
      writeTips({ off: false, seen: [] });
    },
    playedBefore() {
      return localPlayed || get(keys.played) !== null;
    },
    markPlayed() {
      localPlayed = true;
      set(keys.played, '1');
    },
    migrate() {
      if (get(keys.training) !== null) return;
      if (keys.playedBefore.some((k) => get(k) !== null)) {
        localPlayed = true;
        set(keys.played, '1');
      }
      set(keys.training, serializeTraining({ finished: [], dismissed: false }));
    },
  };
}

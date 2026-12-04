// Stage 5's browser-side pieces that need no page: what the browser remembers about learning
// (Training progress, the offer, tips), where the coach panel goes, and when a fight holds for it.
import { describe, expect, it } from 'vitest';
import { defaultTutorial } from '../../src/tutorial';
import { NARROW_PX, overlaps, panelBox, placeCoach, type Box } from '../../src/ui/coach';
import {
  createLearnStore,
  LEARN_KEYS,
  offerTraining,
  parseTips,
  parseTraining,
  PLAYED_KEY,
  serializeTips,
  serializeTraining,
  TIPS_KEY,
  TRAINING_KEY,
} from '../../src/ui/learnStore';
import { holdReached } from '../../src/ui/screens/combat';
import { trainingExit, trainingExitLabel } from '../../src/ui/screens/training';
import { RUN_STORAGE_KEY, type KeyValueStore } from '../../src/ui/storage';

class MemoryStore implements KeyValueStore {
  data = new Map<string, string>();
  writes: string[] = [];
  getItem(k: string) {
    return this.data.has(k) ? this.data.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.writes.push(k);
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

class BrokenStore implements KeyValueStore {
  getItem(): string | null {
    throw new Error('blocked');
  }
  setItem(): void {
    throw new Error('full');
  }
  removeItem(): void {
    throw new Error('blocked');
  }
}

const lessonIds = defaultTutorial.lessons.map((l) => l.id);

describe('stored learning state', () => {
  it('round-trips Training progress and tips', () => {
    const p = { finished: ['energy', 'deck-plays-itself'], dismissed: true };
    expect(parseTraining(serializeTraining(p))).toEqual(p);
    const t = { off: true, seen: ['map', 'draft'] };
    expect(parseTips(serializeTips(t))).toEqual(t);
  });

  it('reads anything unreadable as no progress and tips on', () => {
    for (const bad of [null, '', 'nope', '[]', '{}', '{"v":2,"finished":["x"]}', '{"v":1,"finished":"x","dismissed":"yes"}', 'null']) {
      expect(parseTraining(bad)).toEqual({ finished: [], dismissed: false });
      expect(parseTips(bad)).toEqual({ off: false, seen: [] });
    }
    expect(parseTraining('{"v":1,"finished":["a",3,"a",null,"b"],"dismissed":true}')).toEqual({ finished: ['a', 'b'], dismissed: true });
  });
});

describe('offerTraining (DESIGN.md 9.1, the offer)', () => {
  const none = { finished: [], dismissed: false };
  it('shows only with no saved run, no run ever started, and Training neither finished nor dismissed', () => {
    expect(offerTraining({ savedRun: false, playedBefore: false, progress: none, lessonIds })).toBe(true);
    expect(offerTraining({ savedRun: true, playedBefore: false, progress: none, lessonIds })).toBe(false);
    expect(offerTraining({ savedRun: false, playedBefore: true, progress: none, lessonIds })).toBe(false);
    expect(offerTraining({ savedRun: false, playedBefore: false, progress: { finished: [], dismissed: true }, lessonIds })).toBe(false);
    expect(offerTraining({ savedRun: false, playedBefore: false, progress: { finished: [...lessonIds], dismissed: false }, lessonIds })).toBe(false);
  });
  it('still shows when only some lessons are finished', () => {
    expect(offerTraining({ savedRun: false, playedBefore: false, progress: { finished: lessonIds.slice(0, 3), dismissed: false }, lessonIds })).toBe(true);
  });
});

describe('createLearnStore', () => {
  it('records lessons, the offer, tips and the played flag under their own keys, never the run', () => {
    const mem = new MemoryStore();
    const s = createLearnStore(() => mem);
    s.migrate();
    s.finishLesson('energy');
    s.finishLesson('energy');
    s.dismissOffer();
    s.seeTip('map');
    s.seeTip('map');
    s.setTipsOff(true);
    s.markPlayed();
    expect(s.training()).toEqual({ finished: ['energy'], dismissed: true });
    expect(s.tips()).toEqual({ off: true, seen: ['map'] });
    expect(s.playedBefore()).toBe(true);
    expect(new Set(mem.writes)).toEqual(new Set([TRAINING_KEY, TIPS_KEY, PLAYED_KEY]));
    expect(mem.writes).not.toContain(RUN_STORAGE_KEY);
    s.resetTips();
    expect(s.tips()).toEqual({ off: false, seen: [] });
  });

  it('keeps what another tab wrote when it changes something', () => {
    const mem = new MemoryStore();
    const a = createLearnStore(() => mem);
    const b = createLearnStore(() => mem);
    a.finishLesson('energy');
    b.finishLesson('enemy-fights-back');
    a.seeTip('map');
    b.seeTip('draft');
    expect(a.training().finished).toEqual(['energy', 'enemy-fights-back']);
    expect(b.tips().seen).toEqual(['map', 'draft']);
  });

  it('migrate: a browser that played before this version counts as played, once', () => {
    for (const key of LEARN_KEYS.playedBefore) {
      const mem = new MemoryStore();
      mem.setItem(key, 'anything, even unreadable');
      const s = createLearnStore(() => mem);
      s.migrate();
      expect(s.playedBefore(), key).toBe(true);
    }
  });

  it('migrate: keys set after this version (effects changed during Training) never count', () => {
    const mem = new MemoryStore();
    const s = createLearnStore(() => mem);
    s.migrate(); // a new player's first page
    expect(s.playedBefore()).toBe(false);
    mem.setItem('chainwright.effects', 'off');
    const again = createLearnStore(() => mem);
    again.migrate(); // a later page load
    expect(again.playedBefore()).toBe(false);
  });

  it('collected rivals alone do not count as a run played (a run link opened first)', () => {
    expect(LEARN_KEYS.playedBefore).not.toContain('chainwright.rivals');
  });

  it('never throws on blocked or full storage, and remembers changes for the page', () => {
    const s = createLearnStore(() => new BrokenStore());
    expect(() => s.migrate()).not.toThrow();
    expect(s.training()).toEqual({ finished: [], dismissed: false });
    s.finishLesson('energy');
    s.dismissOffer();
    s.seeTip('map');
    s.markPlayed();
    expect(s.training()).toEqual({ finished: ['energy'], dismissed: true });
    expect(s.tips().seen).toEqual(['map']);
    expect(s.playedBefore()).toBe(true);
    const missing = createLearnStore(() => null);
    expect(missing.tips()).toEqual({ off: false, seen: [] });
  });
});

describe('placeCoach never covers its target', () => {
  const panels = [
    { width: 360, height: 160 },
    { width: 380, height: 240 },
  ];
  const views = [
    { width: 1280, height: 800 },
    { width: 1024, height: 700 },
    { width: 360, height: 740 },
    { width: 390, height: 640 },
  ];
  const targets: Box[] = [];
  for (const left of [0, 20, 300, 900]) {
    for (const top of [-400, 0, 40, 300, 600, 760, 1400]) {
      for (const [width, height] of [
        [80, 110],
        [300, 40],
        [600, 200],
        [340, 60],
      ] as const) {
        targets.push({ left, top, width, height });
      }
    }
  }

  it('beside the target on wide screens, docked on narrow ones, with room to scroll', () => {
    let checked = 0;
    for (const view of views) {
      for (const panel of panels) {
        for (const raw of targets) {
          const target = { ...raw, left: Math.min(raw.left, view.width - raw.width) };
          if (target.left < 0) continue;
          const canScroll = { up: 2000, down: 2000 };
          const p = placeCoach(target, panel, view, canScroll);
          if (view.width < NARROW_PX) expect(p.mode).toBe('dock');
          const moved = { ...target, top: target.top - p.scrollBy };
          // Only the part of the target that fits on screen needs to stay clear.
          const visible = { ...moved, height: Math.min(moved.height, view.height - panel.height - 24) };
          expect(overlaps(panelBox(p, panel, view), visible), JSON.stringify({ view, panel, target, p })).toBe(false);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('floats inside the screen when wide', () => {
    const p = placeCoach({ left: 1200, top: 700, width: 70, height: 90 }, { width: 380, height: 200 }, { width: 1280, height: 800 });
    const box = panelBox(p, { width: 380, height: 200 }, { width: 1280, height: 800 });
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.left + box.width).toBeLessThanOrEqual(1280);
    expect(box.top + box.height).toBeLessThanOrEqual(800);
  });

  it('with no target, keeps out of the way and does not scroll', () => {
    expect(placeCoach(null, { width: 360, height: 160 }, { width: 360, height: 740 })).toEqual({ mode: 'dock', edge: 'bottom', scrollBy: 0 });
    expect(placeCoach(null, { width: 360, height: 160 }, { width: 1280, height: 800 }).scrollBy).toBe(0);
  });

  it('never asks to scroll further than the page can', () => {
    const p = placeCoach({ left: 0, top: 700, width: 300, height: 100 }, { width: 360, height: 300 }, { width: 360, height: 740 }, { up: 0, down: 30 });
    expect(p.scrollBy).toBeLessThanOrEqual(30);
    expect(p.scrollBy).toBeGreaterThanOrEqual(0);
  });
});

describe('holdReached: a fight stops exactly at a coach step', () => {
  const holds = [0, 1000, 4000];
  it('reports the next hold once the clock reaches it, never one already passed', () => {
    expect(holdReached(holds, 0, 0)).toBe(0);
    expect(holdReached(holds, 1, 999)).toBe(null);
    expect(holdReached(holds, 1, 1000)).toBe(1000);
    // A long frame (a hidden tab) jumps past the hold: playback is clamped to it.
    expect(holdReached(holds, 1, 9000)).toBe(1000);
    expect(holdReached(holds, 3, 9000)).toBe(null);
    expect(holdReached([], 0, 9000)).toBe(null);
  });
});

describe('trainingExit: the end of Training never puts a saved run one click from being replaced', () => {
  it('goes back to a saved run that is not over, in every phase', () => {
    for (const phase of ['draft', 'map', 'encounter', 'fight', 'reward', 'rest', 'shop', 'event', 'floorCleared'] as const) {
      expect(trainingExit({ phase }), phase).toBe('backToRun');
    }
  });
  it('offers character select only with no run, or one that is over', () => {
    expect(trainingExit(null)).toBe('chooseCharacter');
    expect(trainingExit({ phase: 'over' })).toBe('chooseCharacter');
  });
});

describe('trainingExitLabel: the button says where it goes', () => {
  it('names a run screen, character select, or plain Back', () => {
    expect(trainingExitLabel('backToRun', 'run')).toBe('Back to my run');
    expect(trainingExitLabel('backToRun', 'select')).toBe('Choose a character');
    expect(trainingExitLabel('backToRun', 'other')).toBe('Back');
    for (const to of ['run', 'select', 'other'] as const) expect(trainingExitLabel('chooseCharacter', to)).toBe('Choose a character');
  });
});

// Saving: versioned plain JSON, round trip at every phase, and rejection of corrupt data.
import { describe, expect, it } from 'vitest';
import { createRng, defaultContent, nextInt } from '../../src/sim';
import {
  applyAction,
  createRun,
  currentBattle,
  deserializeRun,
  RUN_SAVE_FORMAT,
  RUN_SAVE_VERSION,
  serializeRun,
  type RunPhase,
  type RunState,
} from '../../src/run';
import { advanceTo, nextAction, playRun, restFirst, STRONG, WEAK } from './helpers';

const roundTrip = (s: RunState, content = defaultContent): RunState => {
  const r = deserializeRun(serializeRun(s), content);
  if (!r.ok) throw new Error(r.error);
  return r.state;
};

describe('serializeRun / deserializeRun', () => {
  it('writes versioned plain JSON', () => {
    const s = createRun(3, 'kessa');
    const json = JSON.parse(serializeRun(s));
    expect(json).toEqual({ format: RUN_SAVE_FORMAT, version: RUN_SAVE_VERSION, run: JSON.parse(JSON.stringify(s)) });
    expect(RUN_SAVE_VERSION).toBe(1);
  });

  it('round-trips a state at every step of a whole run, in every phase, and play continues identically', () => {
    for (const [content, seed] of [[WEAK, 5], [STRONG, 6], [defaultContent, 7]] as const) {
      const phases = new Set<RunPhase>();
      let s = createRun(seed, 'orrin', content);
      for (let i = 0; i < 200 && s.phase !== 'over'; i++) {
        phases.add(s.phase);
        const loaded = roundTrip(s, content);
        expect(loaded).toEqual(s);
        const a = nextAction(s, { path: restFirst, rest: (st) => (st.deck.length > 3 ? 1 : 'heal') }, content);
        const next = applyAction(s, a, content);
        expect(applyAction(loaded, a, content)).toEqual(next);
        s = next;
      }
      phases.add(s.phase);
      expect(roundTrip(s, content)).toEqual(s);
      if (content === WEAK) expect(phases).toEqual(new Set(['draft', 'map', 'encounter', 'fight', 'reward', 'rest', 'over']));
    }
  });

  it('a loaded fight replays the same battle', () => {
    const s = advanceTo(createRun(9, 'nettle'), 'fight');
    const loaded = roundTrip(s);
    expect(currentBattle(loaded)).toEqual(currentBattle(s));
  });

  it('keeps saves small (the battle log is not stored)', () => {
    const { state } = playRun(10, 'kessa', WEAK, { path: restFirst });
    expect(serializeRun(state).length).toBeLessThan(20_000);
  });

  describe('rejects corrupt or wrong-version data with a clear message, never throwing', () => {
    const fight = advanceTo(createRun(11, 'kessa', WEAK), 'fight', WEAK);
    const reward = advanceTo(fight, 'reward', WEAK);
    const later = advanceTo(applyAction(reward, { type: 'skipReward' }, WEAK), 'reward', WEAK);
    const rest = advanceTo(createRun(11, 'kessa', WEAK), 'rest', WEAK, { path: restFirst });
    const over = playRun(11, 'kessa', STRONG).state;
    const STRONG_FIGHT = advanceTo(createRun(11, 'kessa', STRONG), 'fight', STRONG);

    type Mut = (save: { format: unknown; version: unknown; run: Record<string, any> }) => void;
    const corrupt = (s: RunState, mutate: Mut, msg: RegExp, content = WEAK): void => {
      const save = JSON.parse(serializeRun(s));
      mutate(save);
      const r = deserializeRun(JSON.stringify(save), content);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(msg);
    };

    it('not JSON, not a save, wrong version', () => {
      for (const text of ['', '{', 'null', '42', '"run"']) {
        const r = deserializeRun(text);
        expect(r.ok).toBe(false);
      }
      expect(deserializeRun('{').ok || deserializeRun('{')).toMatchObject({ error: /not valid JSON/ });
      corrupt(fight, (x) => (x.format = 'other-game'), /Not a Chainwright run save/);
      corrupt(fight, (x) => (x.version = 2), /version 2; this game reads version 1/);
      corrupt(fight, (x) => delete (x as Partial<typeof x>).version, /version undefined/);
      corrupt(fight, (x) => ((x as Record<string, unknown>).run = null), /no run state/);
    });

    it('bad fields', () => {
      corrupt(fight, (x) => (x.run.seed = -4), /invalid seed/);
      corrupt(fight, (x) => (x.run.characterId = 'bob'), /unknown character/);
      corrupt(fight, (x) => (x.run.health = 61), /invalid health/);
      corrupt(fight, (x) => (x.run.health = '60'), /invalid health/);
      corrupt(fight, (x) => (x.run.maxHealth = 90), /maximum health/);
      corrupt(fight, (x) => (x.run.phase = 'shop'), /unknown phase/);
      corrupt(fight, (x) => (x.run.gold = 5), /unknown field "gold"/);
      corrupt(fight, (x) => (x.run.deck = 'strike'), /deck is not a list/);
      corrupt(fight, (x) => x.run.deck.push('no-such-card'), /unknown or foreign cards/);
      corrupt(fight, (x) => x.run.deck.push('envenom'), /unknown or foreign cards/); // Nettle's card in Kessa's deck
      corrupt(later, (x) => (x.run.deck = []), /deck is empty/);
    });

    it('anything derived from the seed must match', () => {
      corrupt(fight, (x) => (x.run.map.nodes[0].type = 'elite'), /map does not match/);
      corrupt(fight, (x) => (x.run.bossId = x.run.bossId === 'mire-queen' ? 'foundry-tyrant' : 'mire-queen'), /boss/);
      corrupt(fight, (x) => (x.run.draftOffers[0][0] = 'strike'), /draft offers/);
      corrupt(reward, (x) => (x.run.reward.offer[0] = 'echo'), /reward offer does not match/);
      corrupt(createRun(1, 'kessa'), (x) => x.run.deck.push('jab'), /not offered|draft/);
    });

    it('path and fight history must be consistent', () => {
      corrupt(later, (x) => (x.run.path[1] = 'r9l0'), /unknown node|not connected/);
      corrupt(later, (x) => x.run.path.reverse(), /row 1|not connected/);
      corrupt(later, (x) => x.run.history.pop(), /history does not match the path/);
      corrupt(later, (x) => (x.run.history[0].winner = 'b'), /does not match a replay/);
      corrupt(later, (x) => (x.run.history[0].healthAfter = 3), /does not match a replay/);
      corrupt(later, (x) => (x.run.history[0].enemyId = 'iron-matron'), /does not match a replay/);
      corrupt(later, (x) => (x.run.history[0].deck = ['strike']), /does not match a replay/);
      corrupt(later, (x) => (x.run.history[0] = 7), /not an object/);
    });

    it('never throws on mangled text', () => {
      const text = serializeRun(later);
      const rng = createRng(1234);
      for (let i = 0; i < 300; i++) {
        const at = nextInt(rng, text.length);
        const mangled = text.slice(0, at) + String.fromCharCode(32 + nextInt(rng, 90)) + text.slice(at + 1 + nextInt(rng, 3));
        expect(() => deserializeRun(mangled, WEAK)).not.toThrow();
      }
    });

    it('phase-specific fields must fit the phase', () => {
      corrupt(fight, (x) => ((x.run.phase = 'map'), (x.run.health = 59)), /health does not match the last fight/);
      corrupt(reward, (x) => (x.run.health = 59), /health does not match the last fight/);
      corrupt(STRONG_FIGHT, (x) => (x.run.phase = 'map'), /unfinished/, STRONG);
      corrupt(reward, (x) => (x.run.reward = null), /reward does not fit/);
      corrupt(rest, (x) => (x.run.phase = 'encounter'), /not at a fight node|history/);
      corrupt(rest, (x) => (x.run.outcome = 'victory'), /outcome does not fit/);
      corrupt(over, (x) => (x.run.outcome = 'victory'), /victory without beating the boss/, STRONG);
      corrupt(over, (x) => (x.run.health = 30), /defeat does not match/, STRONG);
      corrupt(fight, (x) => (x.run.health = 59), /health does not match the fight/);
    });
  });
});

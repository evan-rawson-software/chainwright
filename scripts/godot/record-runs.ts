// Worker of the golden generator (scripts/godot/make-golden.ts): plays whole runs and records each
// as a replay (the run module calls and the state after every one). Two drivers:
// - "bot": scripts/lib/bots.ts playBotRun, unchanged; its createRun / applyAction calls are
//   recorded through scripts/godot/record-hooks.mjs (the bots import the recording run module);
// - "random": random and greedy legal actions (as tests/run/legality.test.ts plays), which visit
//   every phase, buy in shops, take events' card steps and reorder the deck.
// Between real steps it also tries actions that are never legal (the refusal is recorded).
// Runs in its own worker so the main thread's caches (legality results) are not touched by them.
import { register } from 'node:module';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import {
  applyAction,
  createRun,
  currentDraftOffer,
  currentEvent,
  defaultRivals,
  moveCard,
  pendingCardChoice,
  REORDER_PHASES,
  runLinkPayload,
  selectableNodes,
  serializeRun,
  shareableSnapshots,
  shopView,
  upgradeableSlots,
  type RivalPools,
  type RunAction,
  type RunState,
} from '../../src/run';
import { createRng, defaultContent, nextInt, type CharacterId, type Rng } from '../../src/sim';
import { BAD_ACTIONS, call, errOf, ReplayEncoder, type Out } from './golden-lib';

export type RunJob =
  | { kind: 'bot'; id: string; seed: number; character: CharacterId; bot: 'sensible' | 'naive' | 'ordered'; rivals: 'default' | 'none' }
  | { kind: 'random'; id: string; seed: number; character: CharacterId; greedy: boolean; rngSeed: number };

/** A deck a run fought with (for the battle suite). */
export interface FightDeck {
  characterId: string;
  deck: unknown[];
  bonus: unknown;
  reloadMs: number;
  maxHealth: number;
  health: number;
}

export interface RunJobResult {
  lines: string[][];
  fights: FightDeck[];
  /** States at the map, kept for the event suite (random runs only). */
  mapStates: RunState[];
  /** The run's save text (for the save suite). */
  save: string;
  steps: number;
}

const content = defaultContent;

function poolsSpec(p: unknown): unknown {
  if (p === undefined) return null;
  const r = p as RivalPools;
  if ('cardById' in (p as object)) return null;
  const out: Record<string, unknown> = {};
  if (r.collected !== undefined) out.collected = r.collected;
  if (r.bundled !== undefined) out.bundled = r.bundled === defaultRivals ? 'default' : r.bundled;
  return out;
}

/** Records one run: createRun, every applyAction, and a refused action every third step. */
class Recording {
  enc = new ReplayEncoder(content);
  lines: string[][] = [];
  last: RunState | null = null;
  n = 0;
  constructor(private id: string) {}
  create(args: unknown[], s: RunState): void {
    if (this.last) throw new Error('createRun called twice in one recording');
    const [seed, characterId, pools] = args;
    this.lines.push(this.enc.start({ id: this.id, p: 'replay', a: { create: { seed, characterId, pools: poolsSpec(pools) } } }, s));
    this.last = s;
  }
  apply(before: RunState, action: RunAction, after: RunState): void {
    if (before !== this.last) throw new Error('the recorded run branched');
    this.lines.push(this.enc.step(++this.n, action, after));
    this.last = after;
    if (this.n % 3 === 0) this.tryBad(after);
  }
  private tryBad(s: RunState): void {
    const bad = BAD_ACTIONS[(this.n / 3) % BAD_ACTIONS.length];
    try {
      applyAction(s, bad as RunAction, content);
    } catch (e) {
      // Only the run's own refusals: a crash on a malformed action is not something to reproduce.
      if (errOf(e).kind === 'RunError') this.lines.push(this.enc.refused(++this.n, bad, e));
    }
  }
  finish(name: string): string {
    const s = this.last!;
    const save = serializeRun(s);
    const extra: Record<string, Out> = {
      shareable: call(() => shareableSnapshots(s, '', content)),
      save: call(() => save),
      link: call(() => runLinkPayload(s, name, content)),
    };
    this.lines.push(this.enc.extra(++this.n, extra, { name }));
    // The header records how many lines follow it.
    const head = JSON.parse(this.lines[0]![0]!) as Record<string, unknown>;
    head.n = this.lines.length - 1;
    this.lines[0]![0] = JSON.stringify(head);
    return save;
  }
}

function fightsOf(s: RunState): FightDeck[] {
  return s.history.map((f) => ({
    characterId: s.characterId,
    deck: f.deck as unknown[],
    bonus: f.bonus,
    reloadMs: f.reloadMs,
    maxHealth: f.maxHealth,
    health: f.healthBefore,
  }));
}

// --- The random / greedy driver (as tests/run/legality.test.ts plays) -------------------------

function randomAction(s: RunState, rng: Rng, greedy: boolean): RunAction | null {
  if (greedy) {
    const g = greedyAction(s, rng);
    if (g) return g;
  }
  if (s.phase === 'over') return null;
  if (REORDER_PHASES.includes(s.phase) && s.deck.length > 1 && nextInt(rng, 5) === 0) {
    return { type: 'reorderDeck', deck: moveCard(s.deck, nextInt(rng, s.deck.length), nextInt(rng, s.deck.length)) };
  }
  switch (s.phase) {
    case 'draft':
      return { type: 'draftPick', index: nextInt(rng, currentDraftOffer(s)!.length) };
    case 'map': {
      const o = selectableNodes(s);
      return { type: 'chooseNode', nodeId: o[nextInt(rng, o.length)]! };
    }
    case 'encounter':
      return { type: 'startFight' };
    case 'fight':
      return { type: 'finishFight' };
    case 'reward':
      return nextInt(rng, 6) === 0 ? { type: 'skipReward' } : { type: 'takeReward', index: nextInt(rng, s.reward!.offer.length) };
    case 'rest': {
      const up = upgradeableSlots(s);
      return up.length > 0 && nextInt(rng, 3) > 0 ? { type: 'restUpgrade', index: up[nextInt(rng, up.length)]! } : { type: 'restHeal' };
    }
    case 'shop': {
      const v = shopView(s)!;
      const buyable = v.items.filter((i) => i.canBuy);
      const r = nextInt(rng, 5);
      if (r <= 1 && buyable.length > 0) return { type: 'buyCard', index: buyable[nextInt(rng, buyable.length)]!.index };
      const up = upgradeableSlots(s);
      if (r === 2 && v.upgrade.canBuy) return { type: 'buyUpgrade', index: up[nextInt(rng, up.length)]! };
      if (r === 3 && v.removal.canBuy) return { type: 'buyRemoval', index: nextInt(rng, s.deck.length) };
      return { type: 'leaveShop' };
    }
    case 'event': {
      const ev = currentEvent(s)!;
      if (ev.chosen === null) {
        const ok = ev.choices.filter((c) => c.available);
        return { type: 'chooseEventOption', index: ok[nextInt(rng, ok.length)]!.index };
      }
      if (ev.done) return { type: 'leaveEvent' };
      const step = ev.step!;
      if (step.kind === 'fight') return { type: 'startFight' };
      if (step.kind === 'takeCard') return { type: 'takeEventCard', index: nextInt(rng, step.offer.length) };
      const el = pendingCardChoice(s)!.eligible;
      return { type: 'pickEventCard', index: el[nextInt(rng, el.length)]! };
    }
    case 'floorCleared':
      return { type: 'nextFloor' };
  }
}

function greedyAction(s: RunState, rng: Rng): RunAction | null {
  if (s.phase === 'map') {
    const o = selectableNodes(s).map((id) => s.map.nodes.find((n) => n.id === id)!);
    const pick = o.find((n) => n.type === 'event') ?? o.find((n) => n.type === 'shop') ?? o.find((n) => n.type === 'rest');
    return pick ? { type: 'chooseNode', nodeId: pick.id } : null;
  }
  if (s.phase === 'shop') {
    const v = shopView(s)!;
    const b = v.items.find((i) => i.canBuy);
    if (b) return { type: 'buyCard', index: b.index };
    const up = upgradeableSlots(s);
    if (v.upgrade.canBuy) return { type: 'buyUpgrade', index: up[nextInt(rng, up.length)]! };
    return { type: 'leaveShop' };
  }
  if (s.phase === 'event') {
    const ev = currentEvent(s)!;
    if (ev.chosen === null) {
      const ok = ev.choices.filter((c) => c.available);
      const pref = ok.find((c) =>
        /startingBonus|changeReload|changeDuration|duplicateCard|upgradeCard|addRandomCard|addCard/.test(JSON.stringify(ev.event.choices[c.index]!.effects)),
      );
      return pref ? { type: 'chooseEventOption', index: pref.index } : null;
    }
  }
  if (s.phase === 'rest') {
    const up = upgradeableSlots(s);
    return up.length ? { type: 'restUpgrade', index: up[0]! } : { type: 'restHeal' };
  }
  return null;
}

async function runJob(job: RunJob, rec: { current: unknown }, play: PlayBotRun): Promise<RunJobResult> {
  const r = new Recording(job.id);
  const mapStates: RunState[] = [];
  let final: RunState;
  if (job.kind === 'bot') {
    rec.current = r;
    try {
      play(job.seed, job.character, job.bot, content, job.rivals === 'default' ? { bundled: defaultRivals } : {});
    } finally {
      rec.current = null;
    }
    final = r.last!;
  } else {
    const rng = createRng(job.rngSeed, 5);
    let s = createRun(job.seed, job.character, { bundled: defaultRivals }, content);
    r.create([job.seed, job.character, { bundled: defaultRivals }], s);
    let maps = 0;
    for (let a = randomAction(s, rng, job.greedy); a; a = randomAction(s, rng, job.greedy)) {
      const next = applyAction(s, a, content);
      r.apply(s, a, next);
      s = next;
      if (s.phase === 'map' && ++maps % 4 === 2) mapStates.push(s);
    }
    final = s;
  }
  const save = r.finish(`Golden ${job.seed}`);
  return { lines: r.lines, fights: fightsOf(final), mapStates, save, steps: r.n };
}

type PlayBotRun = (seed: number, c: CharacterId, bot: 'sensible' | 'naive' | 'ordered', content: typeof defaultContent, rivals: RivalPools) => unknown;

if (!isMainThread) {
  register('./record-hooks.mjs', import.meta.url);
  const recMod = (await import('./recording-run')) as { recorder: { current: unknown } };
  const bots = (await import('../lib/bots')) as unknown as { playBotRun: PlayBotRun };
  const jobs = (workerData as { jobs: RunJob[] }).jobs;
  const out: RunJobResult[] = [];
  for (const job of jobs) out.push(await runJob(job, recMod.recorder, bots.playBotRun));
  parentPort!.postMessage(out);
}

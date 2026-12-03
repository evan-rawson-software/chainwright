import { defaultContent, loadContent, type CharacterId, type Content, type EnemyDef } from '../../src/sim';
import {
  applyAction,
  createRun,
  currentEvent,
  getNode,
  pendingCardChoice,
  selectableNodes,
  type MapNode,
  type RunAction,
  type RunState,
} from '../../src/run';

/** The bundled content with every enemy replaced (cards, characters and rules unchanged). */
export function withEnemies(map: (e: EnemyDef) => EnemyDef, rules = defaultContent.rules): Content {
  return loadContent({
    cards: defaultContent.cards,
    characters: defaultContent.characters,
    enemies: defaultContent.enemies.map((e) => map(JSON.parse(JSON.stringify(e)) as EnemyDef)),
    rules,
  });
}

const strip = (e: EnemyDef): EnemyDef => {
  const { bonus: _b, ...rest } = e;
  return rest;
};

/** Every enemy has 1 health and only gains energy: the player always wins (Overtime at the latest). */
export const WEAK = withEnemies((e) => ({ ...strip(e), health: 1, deck: ['focus'] }));

/** Every enemy is huge and hits hard: the player always loses. */
export const STRONG = withEnemies((e) => ({ ...strip(e), health: 999, deck: ['heavy-blow', 'deep-breath'] }));

/**
 * Test content for a run of `floors` floors (rules.run.floors): every floor-1 enemy is weak (as WEAK)
 * and copied onto each floor with the floor number in its id and name ("rust-warden-f2").
 */
export function multiFloor(floors: number): Content {
  const enemies: EnemyDef[] = [];
  for (let f = 1; f <= floors; f++) {
    for (const e of defaultContent.enemies.filter((x) => (x.floor ?? 1) === 1)) {
      enemies.push({ ...strip(JSON.parse(JSON.stringify(e)) as EnemyDef), id: `${e.id}-f${f}`, name: `${e.name} (floor ${f})`, health: 1, deck: ['focus'], floor: f });
    }
  }
  return loadContent({
    cards: defaultContent.cards,
    characters: defaultContent.characters,
    enemies,
    rules: { ...defaultContent.rules, run: { ...defaultContent.rules.run, floors } },
  });
}

/** Choose a node: by default the first selectable one. */
export type PathChooser = (state: RunState, options: MapNode[]) => MapNode;
export const firstNode: PathChooser = (_s, options) => options[0]!;
/** Prefer a rest site, then an elite, then anything. */
export const restFirst: PathChooser = (_s, o) =>
  o.find((n) => n.type === 'rest') ?? o.find((n) => n.type === 'elite') ?? o[0]!;

export interface Driver {
  path?: PathChooser;
  /** Reward: index to take, or null to skip. Default 0. */
  reward?: (s: RunState) => number | null;
  /** Rest: 'heal' or a deck slot to upgrade. Default heal. */
  rest?: (s: RunState) => 'heal' | number;
  /** Shop: the actions to take before leaving (default none). */
  shop?: (s: RunState) => RunAction | null;
  /** Event: the choice to take (default the first available one). */
  event?: (s: RunState) => number;
  /** Called with every intermediate state (including the first). */
  onState?: (s: RunState, action: RunAction | null) => void;
}

/** The next action a simple scripted player takes. */
export function nextAction(s: RunState, d: Driver = {}, content: Content = defaultContent): RunAction {
  switch (s.phase) {
    case 'draft':
      return { type: 'draftPick', index: 0 };
    case 'map': {
      const options = selectableNodes(s).map((id) => getNode(s, id));
      return { type: 'chooseNode', nodeId: (d.path ?? firstNode)(s, options).id };
    }
    case 'encounter':
      return { type: 'startFight' };
    case 'fight':
      return { type: 'finishFight' };
    case 'reward': {
      const i = d.reward ? d.reward(s) : 0;
      return i === null ? { type: 'skipReward' } : { type: 'takeReward', index: i };
    }
    case 'rest': {
      const r = d.rest ? d.rest(s) : 'heal';
      return r === 'heal' ? { type: 'restHeal' } : { type: 'restUpgrade', index: r };
    }
    case 'shop':
      return d.shop?.(s) ?? { type: 'leaveShop' };
    case 'event': {
      const ev = currentEvent(s, content)!;
      if (ev.chosen === null) {
        const i = d.event ? d.event(s) : ev.choices.find((c) => c.available)!.index;
        return { type: 'chooseEventOption', index: i };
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
      throw new Error('run is over');
  }
  void content;
}

/** Play a whole run with a scripted player; returns the final state and every action taken. */
export function playRun(
  seed: number,
  character: CharacterId,
  content: Content = defaultContent,
  d: Driver = {},
): { state: RunState; actions: RunAction[] } {
  let s = createRun(seed, character, content);
  d.onState?.(s, null);
  const actions: RunAction[] = [];
  for (let guard = 0; s.phase !== 'over'; guard++) {
    if (guard > 2000) throw new Error('run did not end');
    const a = nextAction(s, d, content);
    actions.push(a);
    s = applyAction(s, a, content);
    d.onState?.(s, a);
  }
  return { state: s, actions };
}

/** Apply actions until the phase is reached (or throw). */
export function advanceTo(s: RunState, phase: RunState['phase'], content: Content = defaultContent, d: Driver = {}): RunState {
  for (let guard = 0; s.phase !== phase; guard++) {
    if (guard > 2000 || s.phase === 'over') throw new Error(`never reached ${phase}`);
    s = applyAction(s, nextAction(s, d, content), content);
  }
  return s;
}

/** Deep-freeze a state so any mutation by the code under test throws. */
export function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object') {
    Object.freeze(v);
    for (const x of Object.values(v)) deepFreeze(x);
  }
  return v;
}

/** Head for a Rival node: the rival itself when it is selectable, else a node from which one can be reached. */
export const towardRival: PathChooser = (s, options) => {
  const leads = (n: MapNode): boolean => n.type === 'rival' || n.next.some((id) => leads(getNode(s, id)));
  return options.find((n) => n.type === 'rival') ?? options.find(leads) ?? options[0]!;
};

/** Advance a run to the "encounter" phase at a Rival node (taking rewards, healing, first event choices). */
export function toRivalEncounter(s: RunState, content: Content = defaultContent): RunState {
  for (let guard = 0; ; guard++) {
    if (guard > 2000 || s.phase === 'over') throw new Error('never reached a Rival node');
    if (s.phase === 'encounter' && getNode(s, s.path[s.path.length - 1]!).type === 'rival') return s;
    s = applyAction(s, nextAction(s, { path: towardRival }, content), content);
  }
}

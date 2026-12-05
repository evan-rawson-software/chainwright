// Development only: the real combat screen on hand-built fights, for checking its effects
// (harness.html?fight=chain|poison|overtime|big|defeat|timeout|lastgasp). Never imported by src/.
//
// Each scenario replaces one bundled enemy (Rust Warden) with its own deck, health and bonus and
// mounts renderCombat with a stand-in for the app: as in a run, the fight moves on by itself once
// it has played out (pause, or hold a card open, to stay on its final state; its button then moves
// on), to a small panel with "Watch again", which replays the same fight (review mode), as the real
// fight recap does; the replay's Back returns to that panel.

import type { FightRecord, RunState } from '../src/run';
import { defaultContent, loadContent, type CharacterId, type Content, type DeckEntry, type EnemyDef, type Rules, type StartingBonus } from '../src/sim';
import type { App } from '../src/ui/app';
import { h } from '../src/ui/dom';
import { renderCombat } from '../src/ui/screens/combat';

export interface FightScenario {
  character: CharacterId;
  deck: DeckEntry[];
  health?: number;
  maxHealth?: number;
  bonus?: StartingBonus;
  enemy: Pick<EnemyDef, 'name' | 'health' | 'deck'> & { bonus?: StartingBonus };
  seed?: number;
  /** Rules changed for this fight only. */
  rules?: Partial<Rules>;
}

const ENEMY_ID = 'rust-warden';

/** A 40-card deck: the neutral and Kessa cards, repeated in a fixed order. */
const bigDeck = (): string[] => {
  const ids = defaultContent.cards.filter((c) => c.owner === 'neutral' || c.owner === 'kessa').map((c) => c.id);
  return Array.from({ length: 40 }, (_, i) => ids[(i * 7) % ids.length]!);
};

export const FIGHT_SCENARIOS: Record<string, () => FightScenario> = {
  /** Links and a climbing Chain, multi-hit attacks, Primed, fizzles; the enemy blocks and has Thorns. */
  chain: () => ({
    character: 'kessa',
    deck: ['lunge', 'quick-jab', 'quick-jab', 'measured-step', 'quick-jab', 'long-thrust', 'feint', 'masterstroke', 'flurry', 'thousand-cuts', 'grand-finale'],
    bonus: { energy: 4 },
    health: 80,
    enemy: { name: 'Thorned Matron', health: 110, deck: ['bramble-guard', 'guard', 'jab', 'brace', 'guard', 'slam'], bonus: { block: 8, thorns: 1 } },
  }),
  /** Poison both ways, heals, energy drain, Block removal, losing health. */
  poison: () => ({
    character: 'nettle',
    deck: ['toxic-dart', 'envenom', 'fester', 'seeping-wound', 'leech-vial', 'black-draught', 'miasma', 'plague-bloom', 'catalyst', 'needle-spray'],
    enemy: { name: 'Bog Thief', health: 70, deck: ['short-circuit', 'shove', 'toxic-dart', 'second-wind', 'smoke-veil', 'reckless-swing'] },
  }),
  /** Two walls of Block: the fight runs into Overtime and ends there. */
  overtime: () => ({
    character: 'orrin',
    deck: ['fortify', 'brace', 'shield-wall', 'hunker', 'jab', 'spiked-plate'],
    health: 60,
    enemy: { name: 'Stone Twin', health: 70, deck: ['hunker', 'brace', 'guard', 'jab', 'deep-breath'] },
  }),
  /** A 40-card deck against a long fight. */
  big: () => ({
    character: 'kessa',
    deck: bigDeck(),
    enemy: { name: 'Patient Wall', health: 260, deck: ['guard', 'jab', 'focus', 'focus', 'quick-step', 'twin-strike'] },
  }),
  /** The player loses: big hits, the defeat finish. */
  defeat: () => ({
    character: 'kessa',
    deck: ['jab', 'guard', 'focus'],
    health: 60,
    enemy: { name: 'Iron Giant', health: 300, deck: ['slam', 'prime', 'heavy-blow', 'focus', 'charge-up'] },
  }),
  /** No Overtime: Guard and Jab against three Guards runs to the time limit, the player ahead on health. */
  timeout: () => ({
    character: 'orrin',
    deck: ['guard', 'jab'],
    health: 60,
    enemy: { name: 'Stone Wall', health: 50, deck: ['guard', 'guard', 'guard'] },
    rules: { overtimeStartMs: 10_000_000 },
  }),
  /** Poison applied and energy gained 0.2s before the knockout: their numbers play out in the finale. */
  lastgasp: () => ({
    character: 'nettle',
    deck: ['wind-up', 'hunker', 'miasmic-veil', 'procession', 'counterblow', 'heavy-blow', 'long-infusion'],
    health: 40,
    enemy: { name: 'Needle Kin', health: 47, deck: ['procession', 'strike', 'needle-spray', 'lancet'] },
  }),
};

export function scenarioContent(s: FightScenario): Content {
  return loadContent({
    cards: defaultContent.cards,
    characters: defaultContent.characters,
    enemies: defaultContent.enemies.map((e) =>
      e.id === ENEMY_ID ? ({ ...JSON.parse(JSON.stringify(e)), name: s.enemy.name, health: s.enemy.health, deck: s.enemy.deck, bonus: s.enemy.bonus } as EnemyDef) : e,
    ),
    rules: { ...defaultContent.rules, ...s.rules },
  });
}

export function mountFight(root: HTMLElement, name: string): void {
  const s = (FIGHT_SCENARIOS[name] ?? FIGHT_SCENARIOS.chain!)();
  const content = scenarioContent(s);
  const health = s.health ?? 60;
  const record: FightRecord = {
    floor: 1,
    nodeId: 'lab',
    row: 1,
    nodeType: 'combat',
    eventId: null,
    enemyId: ENEMY_ID,
    rival: null,
    enemyBonus: null,
    deck: s.deck,
    bonus: s.bonus ?? {},
    reloadMs: content.rules.reloadMs,
    battleSeed: s.seed ?? 7,
    healthBefore: health,
    maxHealth: s.maxHealth ?? Math.max(60, health),
    healthAfter: health,
    winner: 'a',
    endMs: 0,
    gold: 0,
    cardReward: false,
  };
  const run = { characterId: s.character, phase: 'fight', history: [record] } as unknown as RunState;
  const main = h('main', { class: 'screen', attrs: { id: 'main', tabindex: '-1' } });
  root.replaceChildren(main);
  let cleanup: (() => void) | void;
  const show = (render: (el: HTMLElement) => (() => void) | void): void => {
    if (cleanup) cleanup();
    main.replaceChildren();
    main.className = 'screen';
    main.removeAttribute('style');
    cleanup = render(main);
  };
  const app = {
    content,
    run,
    act: () => true,
    tip: () => null,
    header: (subtitle: string, middle: Node | null = null, right: Node | null = null) =>
      h(
        'header',
        { class: 'topbar' },
        h('div', { class: 'topbar__left' }, h('span', { class: 'brand', text: 'CHAINWRIGHT' }), h('h1', { class: 'topbar__title', text: subtitle })),
        middle ? h('div', { class: 'topbar__mid' }, middle) : null,
        right ? h('div', { class: 'topbar__right' }, right) : null,
      ),
    // Where the run would go next (the reward, with its recap): here, a small panel.
    go: () =>
      show((el) => {
        el.append(
          h('h1', { text: 'After the fight (fight lab)' }),
          h('button', { class: 'btn btn--big', text: 'Watch the fight again', attrs: { type: 'button' }, on: { click: () => app.watchAgain() } }),
        );
      }),
    watchAgain: () => show((el) => renderCombat(el, app as unknown as App, { review: true })),
  };
  show((el) => renderCombat(el, app as unknown as App, { review: false }));
}

// Development only: test content for the harness (see harness.html). Never imported by src/.
//
// - lab:    easy enemies (Jab and an upgraded Jab+), 300 starting gold, maps heavy with events and
//           shops (where a card upgrade can be bought), and two test events
//           whose choices reach every kind of event step (a card choice with a before/after preview,
//           a removal, a copy, a transform, a duration change, offered cards, a gamble, an event
//           fight with and without a card reward, a permanent bonus and a shorter reload).
// - floors: the bundled events on a three-floor run (every enemy weak), for the between-floors screen.
// - long:   the same three floors with enemies that take 30-60 seconds to beat (many passes,
//           Overtime), for the combat screen on long fights.
// Any variant takes &picks=N (an opening draft of N picks) for big decks: 15, 25 or 40 cards.

import eventsFile from '../content/events.json';
import { withEvents, type RunContent } from '../src/run';
import { defaultContent, loadContent, type Content, type EnemyDef, type Rules } from '../src/sim';

const stripBonus = (e: EnemyDef): EnemyDef => {
  const { bonus: _bonus, ...rest } = JSON.parse(JSON.stringify(e)) as EnemyDef;
  return rest;
};

/** The bundled content with every enemy replaced and other rules (cards and characters unchanged). */
export function contentWith(map: (e: EnemyDef) => EnemyDef, rules: Rules = defaultContent.rules, enemies = defaultContent.enemies): Content {
  return loadContent({
    cards: defaultContent.cards,
    characters: defaultContent.characters,
    enemies: enemies.map((e) => map(stripBonus(e))),
    rules,
  });
}

const LAB_EVENTS = [
  {
    id: 'lab-workbench',
    name: 'The Test Workbench',
    text: 'A bench of tools, a practice ring and a dice cup, set out for testing every kind of event step.',
    choices: [
      {
        label: 'Hone a card',
        summary: 'Choose a card that is not upgraded: upgrade it, and it plays 0.3s faster.',
        effects: [
          { op: 'upgradeCard', mode: 'choose' },
          { op: 'changeDuration', amountMs: -300, mode: 'same' },
        ],
        outcome: 'The file bites, and the card comes away sharper and lighter.',
      },
      {
        label: 'Pick two cards',
        summary: 'Twice, take one of three random cards. They go at the end of your deck.',
        effects: [{ op: 'addRandomCard', count: 2, choiceOf: 3 }],
        outcome: 'Two crates, three cards in each.',
      },
      {
        label: 'Spar for gold',
        summary: 'Fight a normal enemy. No card reward; win 30 gold.',
        effects: [{ op: 'fight', kind: 'normal', standardRewards: false, onWin: [{ op: 'gainGold', amount: 30 }] }],
        outcome: 'The sparring partner raises their guard.',
      },
      {
        label: 'Spar for a reward',
        summary: 'Fight an elite that starts with 5 extra Block, for the usual gold and card reward; then heal 5.',
        effects: [{ op: 'fight', kind: 'elite', enemyBonus: { block: 5 }, standardRewards: true, onWin: [{ op: 'heal', amount: 5 }] }],
        outcome: 'A veteran steps into the ring.',
      },
      {
        label: 'Roll the dice',
        summary: 'Pay 20 gold. 50%: win 60 gold. 50%: nothing.',
        requires: [{ kind: 'goldAtLeast', amount: 20 }],
        effects: [
          { op: 'loseGold', amount: 20 },
          {
            op: 'chance',
            outcomes: [
              { weight: 50, effects: [{ op: 'gainGold', amount: 60 }], outcome: 'Double sixes.' },
              { weight: 50, effects: [], outcome: 'Snake eyes.' },
            ],
          },
        ],
        outcome: 'The dice rattle in the cup.',
      },
      {
        label: 'Throw a card away',
        summary: 'Choose a card to remove from your deck.',
        effects: [{ op: 'removeCard', mode: 'choose' }],
        outcome: 'Into the scrap bin.',
      },
      {
        label: 'Buy the whole bench',
        summary: 'Pay 5000 gold for nothing at all (always unavailable).',
        requires: [{ kind: 'goldAtLeast', amount: 5000 }],
        effects: [{ op: 'loseGold', amount: 5000 }],
        outcome: 'Unreachable.',
      },
      { label: 'Walk on', summary: 'Nothing happens.', effects: [], outcome: 'You leave the bench as you found it.' },
    ],
  },
  {
    id: 'lab-clockwork',
    name: 'The Test Clockwork',
    text: 'Gears and springs on a long table: everything here changes how your deck runs.',
    choices: [
      {
        label: 'Wind the mainspring',
        summary: 'Your reload is 0.5s shorter, and you start every fight with 1 Might and 3 Block, for the rest of the run.',
        effects: [
          { op: 'changeReload', amountMs: -500 },
          { op: 'startingBonus', might: 1, block: 3 },
        ],
        outcome: 'Something in you ticks a little faster.',
      },
      {
        label: 'Copy a card',
        summary: 'Choose a card: a copy goes right after it.',
        effects: [{ op: 'duplicateCard', mode: 'choose' }],
        outcome: 'The press stamps out a twin.',
      },
      {
        label: 'Transform an Attack',
        summary: 'Choose an Attack card: it becomes a random different card.',
        effects: [{ op: 'transformCard', mode: 'choose', filter: { type: 'attack' } }],
        outcome: 'The gears grind it into something new.',
      },
      {
        label: 'Weight a card',
        summary: 'Choose a card: it plays 0.5s slower.',
        effects: [{ op: 'changeDuration', amountMs: 500, mode: 'choose' }],
        outcome: 'A lead weight is riveted on.',
      },
      { label: 'Leave', summary: 'Nothing happens.', effects: [], outcome: 'The clockwork keeps turning without you.' },
    ],
  },
];

/** Easy enemies, lots of gold, event- and shop-heavy maps, and the two lab events. */
export function labContent(): RunContent {
  const base = defaultContent.rules;
  const rules: Rules = {
    ...base,
    run: {
      ...base.run,
      startingGold: 300,
      nodeWeights: { combat: 10, event: 40, elite: 5, rest: 15, shop: 30, rival: 5 },
    },
  };
  // Each enemy's deck holds an upgraded card (DESIGN.md 5.1), shown with its plus sign after a fight.
  const content = contentWith((e) => ({ ...e, health: 12, deck: ['jab', { cardId: 'jab', upgraded: true }] }), rules);
  return withEvents(content, { vocabulary: (eventsFile as { vocabulary: unknown }).vocabulary, events: LAB_EVENTS });
}

/**
 * A run of `floors` floors, every enemy copied onto each floor (as tests/run/helpers multiFloor) and
 * made weak: 1 health and a deck that never attacks, unless `enemy` says otherwise.
 */
export function floorsContent(
  floors = 3,
  enemy: (floor: number) => Pick<EnemyDef, 'health' | 'deck'> = () => ({ health: 1, deck: ['focus'] }),
): Content {
  const enemies: EnemyDef[] = [];
  for (let f = 1; f <= floors; f++) {
    // The floor-1 roster copied onto each floor (the bundled content has its own floors 2 and 3).
    for (const e of defaultContent.enemies.filter((x) => (x.floor ?? 1) === 1)) {
      enemies.push({ ...stripBonus(e), id: `${e.id}-f${f}`, name: `${e.name} (floor ${f})`, floor: f, ...enemy(f) });
    }
  }
  const rules: Rules = { ...defaultContent.rules, run: { ...defaultContent.rules.run, floors } };
  return contentWith((e) => e, rules, enemies);
}

/** Three floors of enemies with a lot of health and a light attack: fights run 30-60 seconds. */
export function longFightsContent(): Content {
  return floorsContent(3, (f) => ({ health: 180 + 30 * f, deck: ['focus', 'focus', 'jab'] }));
}

/** The same content with an opening draft of `picks` cards (big decks from the start). */
export function withOpeningPicks(content: Content, picks: number): Content {
  // A spread keeps the lookups and any events a variant attached (lab); only the draft changes.
  return { ...content, rules: { ...content.rules, draft: { ...content.rules.draft, openingPicks: picks } } };
}

// Pure: the words and numbers the run screens show (top bar, title, node strip, fight recap, run
// summary). Every number comes from the run and simulation modules; nothing here is a rule.

import {
  bossForFloor,
  bossOf,
  canUpgradeCard,
  currentDraftOffer,
  currentFight,
  currentRow,
  fightOpponent,
  fightsWon,
  floorCount,
  getEvent,
  nextFloorInfo,
  playerExtras,
  removalPrice,
  restHealAmount,
  upgradePrice,
  NODE_TYPE_INFO,
  type FightRecord,
  type MapNode,
  type RunState,
} from '../run';
import {
  getCharacter,
  instanceDurationDeltaMs,
  isUpgraded,
  passLengthMs,
  reloadMsOf,
  type CombatantExtras,
  type Content,
  type DeckEntry,
  type StartingBonus,
} from '../sim';
import { cardView, nameWithMarks } from './cardView';
import { formatClock, formatSeconds } from './format';

/** "Row 4 of 9", "The boss", or "Not started" (row 0). */
export function rowLabel(row: number, rows: number): string {
  if (row <= 0) return 'Not started';
  if (row > rows) return 'The boss';
  return `Row ${row} of ${rows}`;
}

/** Where the player is: the floor (with the count when there is more than one), the row, and whether the floor is done. */
interface Place {
  floor: number;
  floors: number;
  /** 0 before the floor's first stop, rows + 1 at the boss. */
  row: number;
  rows: number;
  /** The floor's boss is beaten (between floors, or the run is won). */
  cleared: boolean;
  /** Still in the opening draft. */
  drafting: boolean;
}

function placeOf(run: RunState, content: Content): Place {
  return {
    floor: run.floor,
    floors: floorCount(content),
    row: currentRow(run),
    rows: run.map.rows,
    cleared: run.phase === 'floorCleared' || (run.phase === 'over' && run.outcome === 'victory'),
    drafting: run.phase === 'draft',
  };
}

/**
 * The top bar's place: on a run of several floors, "Floor" with "2 of 3 · row 4 of 9", "2 of 3 ·
 * choosing a first stop", "2 of 3 · the boss" or "1 of 3 · cleared"; on a one-floor run, "Row"
 * with "4 of 9", "Choosing a first stop", "The boss" or "Cleared".
 */
export function placeBar(run: RunState, content: Content): { label: string; value: string } {
  const p = placeOf(run, content);
  const where = p.cleared
    ? 'cleared'
    : p.drafting
      ? 'opening draft'
      : p.row <= 0
        ? 'choosing a first stop'
        : p.row > p.rows
          ? 'the boss'
          : `row ${p.row} of ${p.rows}`;
  if (p.floors > 1) return { label: 'Floor', value: `${p.floor} of ${p.floors} · ${where}` };
  const one = where.replace(/^row /, '');
  return { label: 'Row', value: one.charAt(0).toUpperCase() + one.slice(1) };
}

/**
 * Where the run is (or got to), as a phrase for the title screen and the run summary: "Floor 2 of
 * 3, row 4 of 9", "Floor 2 of 3, choosing a first stop", "Floor 3 of 3, the boss", "Floor 1 of 3
 * cleared", "All 3 floors cleared"; on a one-floor run "Row 4 of 9", "The boss", "The floor
 * cleared"; "Not on the map yet" during the opening draft.
 */
export function placeWords(run: RunState, content: Content): string {
  const p = placeOf(run, content);
  if (p.drafting) return 'Not on the map yet';
  const won = run.phase === 'over' && run.outcome === 'victory';
  if (p.floors > 1) {
    if (won) return `All ${p.floors} floors cleared`;
    const f = `Floor ${p.floor} of ${p.floors}`;
    if (p.cleared) return `${f} cleared`;
    if (p.row <= 0) return `${f}, choosing a first stop`;
    return `${f}, ${p.row > p.rows ? 'the boss' : `row ${p.row} of ${p.rows}`}`;
  }
  if (won) return 'The floor cleared';
  if (p.row <= 0) return 'Choosing a first stop';
  return rowLabel(p.row, p.rows);
}

/** The map's heading: the floor (of how many, on a run of several) and its boss. */
export function mapTitle(floor: number, floors: number, bossName: string): string {
  return `${floors > 1 ? `Floor ${floor} of ${floors}` : 'The floor'} · Boss: ${bossName}`;
}

/** The top bar's warning, or null when no card fizzles on the first pass. */
export function fizzleFlag(fizzles: number): string | null {
  if (fizzles <= 0) return null;
  return `${fizzles} card${fizzles === 1 ? '' : 's'} will fizzle`;
}

/** "9 cards · 12.4s per pass" (the pass includes the reload: the player's own when extras are given). */
export function deckLine(deck: readonly DeckEntry[], content: Content, extras: CombatantExtras = {}): string {
  if (deck.length === 0) return 'No cards yet';
  return `${deck.length} card${deck.length === 1 ? '' : 's'} · ${formatSeconds(passLengthMs(deck, extras, content))} per pass`;
}

/** A starting bonus in words: "3 Block, 1 Might and 1 extra energy" ("" when there is none). */
export function bonusWords(bonus: StartingBonus | null | undefined): string {
  if (!bonus) return '';
  const parts: string[] = [];
  if (bonus.block) parts.push(`${bonus.block} Block`);
  if (bonus.might) parts.push(`${bonus.might} Might`);
  if (bonus.thorns) parts.push(`${bonus.thorns} Thorns`);
  if (bonus.energy) parts.push(`${bonus.energy} extra energy`);
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

export interface ExtrasSummary {
  /** "3 Block and 1 Might" (what the player starts every fight with), or null. */
  bonus: string | null;
  /** "2.5s (usually 3.0s)" when the player's reload is not the rules' default, or null. */
  reload: string | null;
}

/**
 * The player's permanent extras from events (playerExtras): the starting bonus and a non-default
 * reload, in words. Both null for a run with none.
 */
export function extrasSummary(run: RunState, content: Content): ExtrasSummary {
  const extras = playerExtras(run, content);
  const bonus = bonusWords(extras.bonus);
  return {
    bonus: bonus || null,
    reload:
      extras.reloadMs === undefined
        ? null
        : `${formatSeconds(reloadMsOf(extras, content))} (usually ${formatSeconds(reloadMsOf({}, content))})`,
  };
}

/**
 * The fight the recap (recapFight) and "watch again" show: currentFight, or, right after an
 * event's fight that offered no card (the run is back in the event), that event's fight. null when
 * there is none to show.
 */
export function shownFight(run: RunState): FightRecord | null {
  const f = currentFight(run);
  if (f) return f;
  if (run.phase !== 'event' || !run.event) return null;
  const last = run.history[run.history.length - 1];
  if (!last || last.eventId !== run.event.eventId || last.nodeId !== run.event.nodeId || last.floor !== run.floor) return null;
  return run.event.log.some((l) => l.kind === 'fight') ? last : null;
}

/**
 * The fight a screen's recap shows (there is no after-fight screen; DESIGN.md 8): on the reward,
 * the fight it rewards; back at an event, its fight when that gave no reward (one that did was
 * recapped on the reward); on the run summary after a loss or a draw, the fight that ended the run
 * (a won run's last fight was recapped on the boss's reward). null when there is none.
 */
export function recapFight(run: RunState): FightRecord | null {
  switch (run.phase) {
    case 'reward':
      return shownFight(run);
    case 'event': {
      const f = shownFight(run);
      return f && !f.cardReward ? f : null;
    }
    case 'over':
      return run.outcome === 'victory' ? null : currentFight(run);
    default:
      return null;
  }
}

/**
 * Where a run's fight leads once it is finished, for the fight screen's button (known from the
 * record before finishFight): the reward after a win that offers one, the event after an event's
 * fight that offers none, the run summary after a loss or a draw.
 */
export function afterFightLabel(record: FightRecord): string {
  if (record.winner !== 'a') return 'See the run summary';
  if (record.cardReward) return record.nodeType === 'boss' ? "Claim the boss's reward" : 'Choose a reward';
  return record.eventId !== null ? 'Back to the event' : 'Continue';
}

/** "41 / 60". */
export function healthLine(health: number, maxHealth: number): string {
  return `${Math.max(0, health)} / ${maxHealth}`;
}

/** Health as a percentage of maximum, for a bar (0..100). */
export function healthPercent(health: number, maxHealth: number): number {
  if (maxHealth <= 0) return 0;
  return Math.max(0, Math.min(100, (100 * health) / maxHealth));
}

export interface RunBrief {
  character: string;
  /** Where the run is or ended (placeWords): "Floor 2 of 3, row 4 of 9", "All 3 floors cleared"... */
  where: string;
  health: string;
  /** What the player is doing: "Opening draft, pick 3 of 6", "Choosing a path", "At a rest site"... */
  doing: string;
  over: boolean;
}

/** One line about a saved run, for the title screen's Continue. */
export function runBrief(run: RunState, content: Content): RunBrief {
  const doing: Record<RunState['phase'], string> = {
    draft: `Opening draft, pick ${run.deck.length + 1} of ${run.draftOffers.length}`,
    map: currentRow(run) === 0 ? 'Choosing a first stop' : 'Choosing a path',
    encounter: 'About to fight',
    fight: 'In a fight',
    reward: 'Choosing a reward',
    rest: 'At a rest site',
    shop: 'At a shop',
    event: 'At an event',
    floorCleared: `Floor ${run.floor} cleared, about to climb to floor ${run.floor + 1}`,
    over: run.outcome === 'victory' ? 'Victory' : 'Defeated',
  };
  return {
    character: getCharacter(run.characterId, content).name,
    where: placeWords(run, content),
    health: healthLine(run.health, run.maxHealth),
    doing: doing[run.phase],
    over: run.phase === 'over',
  };
}

export interface NodeInfo {
  title: string;
  text: string;
  go: string;
}

/**
 * What the strip under the map says about a node the player has selected. Never names the enemy of a
 * fight or elite node (it is not decided until the fight starts).
 */
export function describeNode(run: RunState, node: MapNode, content: Content): NodeInfo {
  switch (node.type) {
    case 'combat':
      return {
        title: `Fight, row ${node.row}`,
        text: 'A normal fight. You find out who you face when it starts. Win to choose a card.',
        go: 'Go to the fight',
      };
    case 'elite':
      return {
        title: `Elite fight, row ${node.row}`,
        text: 'A tougher enemy, which may start with a bonus. Its reward offers rarer cards.',
        go: 'Go to the elite',
      };
    case 'rival': {
      // The rules' own description; never anything about which rival (or elite) the node holds.
      return {
        title: `Rival, row ${node.row}`,
        text: NODE_TYPE_INFO.rival.description,
        go: 'Go to the rival',
      };
    }
    case 'boss':
      return {
        title: `Boss: ${bossOf(run, content).name}`,
        text:
          run.floor < floorCount(content)
            ? `Beat the boss to clear floor ${run.floor} of ${floorCount(content)} and climb to floor ${run.floor + 1}.`
            : floorCount(content) > 1
              ? 'The last boss: beat it to win the run.'
              : 'Beat the boss to win the run.',
        go: 'Face the boss',
      };
    case 'rest': {
      const heal = restHealAmount(run, content);
      const healText =
        heal > 0
          ? `Heal ${heal} health (${healthLine(run.health, run.maxHealth)} to ${healthLine(run.health + heal, run.maxHealth)})`
          : 'You are at full health, so resting would heal nothing';
      const upgradeText = canUpgradeCard(run)
        ? 'or upgrade one card in your deck.'
        : 'Every card in your deck is already upgraded.';
      return {
        title: `Rest site, row ${node.row}`,
        text: canUpgradeCard(run) ? `${healText}, ${upgradeText}` : `${healText}. ${upgradeText}`,
        go: 'Go to the rest site',
      };
    }
    case 'shop':
      return {
        title: `Shop, row ${node.row}`,
        text: canUpgradeCard(run)
          ? `Five cards for sale, one card upgrade for ${upgradePrice(content)} gold, and card removal for ${removalPrice(run, content)} gold. You have ${run.gold} gold.`
          : `Five cards for sale, one card upgrade for ${upgradePrice(content)} gold (every card you hold now is already upgraded, but a card bought here can be), and card removal for ${removalPrice(run, content)} gold. You have ${run.gold} gold.`,
        go: 'Go to the shop',
      };
    case 'event':
      return {
        title: `Event, row ${node.row}`,
        text: 'Something happens here: a short scene with a choice to make. You see every choice, and what it does, when you arrive.',
        go: 'Go to the event',
      };
  }
}

export interface FightOutcome {
  verdict: 'Victory' | 'Defeat' | 'Draw';
  won: boolean;
  line: string;
  /** The line with the fight's length, for the fight recap: "You beat Rust Warden in 0:09.4." */
  recap: string;
  enemyName: string;
  healthBefore: number;
  healthAfter: number;
  maxHealth: number;
  /** Health lost in the fight (0 or more). */
  lost: number;
  /** "Fight, row 4 of 9", "Boss", "The Ring at Slag Pit, row 5 of 9"; on a run of several floors, prefixed with "Floor 2 · ". */
  where: string;
  /** Gold the win paid (0 after a loss, or for a fight with no standard rewards). */
  gold: number;
  /** The name of the event that started the fight, or null. */
  eventName: string | null;
  /** The enemy's deck in order, by name: an upgraded card with its plus sign ("Jab, Strike+"). */
  enemyDeck: string[];
}

/** The fight recap's verdict and numbers for a recorded fight. */
export function fightOutcome(record: FightRecord, rows: number, content: Content): FightOutcome {
  const enemy = fightOpponent(record, content);
  const won = record.winner === 'a';
  const verdict = won ? 'Victory' : record.winner === 'draw' ? 'Draw' : 'Defeat';
  const floors = floorCount(content);
  const bossOfWhat = floors <= 1 ? 'the boss' : record.floor >= floors ? 'the last boss' : `the boss of floor ${record.floor}`;
  const line = won
    ? record.nodeType === 'boss'
      ? `You beat ${enemy.name}, ${bossOfWhat}.`
      : `You beat ${enemy.name}.`
    : record.winner === 'draw'
      ? `Neither you nor ${enemy.name} came out ahead. A draw counts as a loss, so the run ends.`
      : `${enemy.name} beat you. The run ends.`;
  const clock = formatClock(record.endMs);
  const recap = won
    ? record.nodeType === 'boss'
      ? `You beat ${enemy.name}, ${bossOfWhat}, in ${clock}.`
      : `You beat ${enemy.name} in ${clock}.`
    : record.winner === 'draw'
      ? `Neither you nor ${enemy.name} came out ahead in ${clock}. A draw counts as a loss, so the run ends.`
      : `${enemy.name} beat you in ${clock}. The run ends.`;
  const kind = record.nodeType === 'boss' ? 'Boss' : record.nodeType === 'elite' ? 'Elite fight' : record.nodeType === 'rival' ? 'Rival fight' : 'Fight';
  const eventName = record.eventId ? getEvent(record.eventId, content).name : null;
  const row = rowLabel(record.row, rows).toLowerCase();
  const at = eventName ? `${eventName}, ${row}` : record.nodeType === 'boss' ? kind : `${kind}, ${row}`;
  return {
    verdict,
    won,
    line,
    recap,
    enemyName: enemy.name,
    healthBefore: record.healthBefore,
    healthAfter: record.healthAfter,
    maxHealth: record.maxHealth,
    lost: Math.max(0, record.healthBefore - record.healthAfter),
    where: floors > 1 ? `Floor ${record.floor} · ${at}` : at,
    gold: won ? record.gold : 0,
    eventName,
    enemyDeck: enemy.deck.map((e) => nameWithMarks(cardView(e, content))),
  };
}

/** One floor of the run, for the run summary. */
export interface FloorStat {
  floor: number;
  /** The floor's boss, by name. */
  boss: string;
  /** Whether the run got to this floor. */
  reached: boolean;
  /** Whether its boss was beaten. */
  cleared: boolean;
  fightsWon: number;
  fightsFought: number;
}

export interface RunSummary {
  victory: boolean;
  verdict: string;
  character: string;
  /** How far the run got (placeWords): "Floor 2 of 3, row 4 of 9", "All 3 floors cleared", "Row 4 of 9"... */
  reached: string;
  fightsWon: number;
  fightsFought: number;
  /** The enemy that ended the run (defeat only): an enemy's name, or a rival's display name. */
  endedBy: string | null;
  /** When a rival ended the run: "a rival playing Orrin, the Warden", else null. */
  endedByRival: string | null;
  /** Where that fight was: "Elite fight, row 6 of 9", prefixed "Floor 2 · " on a run of several floors. */
  endedAt: string | null;
  /** True when the run ended on a draw. */
  draw: boolean;
  health: string;
  gold: number;
  /** "Floor 2 of 3", or null for a one-floor run. */
  floor: string | null;
  /** Every floor of the run, in order (one entry for a one-floor run). */
  floors: FloorStat[];
  /** The last boss beaten (victory only). */
  lastBoss: string | null;
  deck: DeckEntry[];
  /** "22 cards, 3 upgraded, 1 with a changed duration". */
  deckLine: string;
  seed: number;
}

/** "22 cards", "22 cards, 3 upgraded", "22 cards, 3 upgraded, 1 with a changed duration". */
export function deckMakeup(deck: readonly DeckEntry[]): string {
  const up = deck.filter((e) => isUpgraded(e)).length;
  const dur = deck.filter((e) => instanceDurationDeltaMs(e) !== 0).length;
  const parts = [`${deck.length} card${deck.length === 1 ? '' : 's'}`];
  if (up) parts.push(`${up} upgraded`);
  if (dur) parts.push(`${dur} with a changed duration`);
  return parts.join(', ');
}

/** The run summary's numbers. */
export function runSummary(run: RunState, content: Content): RunSummary {
  const victory = run.outcome === 'victory';
  const fight = currentFight(run);
  const enemy = !victory && fight ? fightOpponent(fight, content) : null;
  const floors = floorCount(content);
  const perFloor: FloorStat[] = [];
  for (let f = 1; f <= floors; f++) {
    const fights = run.history.filter((r) => r.floor === f);
    perFloor.push({
      floor: f,
      boss: bossForFloor(run, f, content).name,
      reached: f <= run.floor,
      cleared: f < run.floor || (f === run.floor && victory),
      fightsWon: fights.filter((r) => r.winner === 'a').length,
      fightsFought: fights.length,
    });
  }
  return {
    victory,
    verdict: victory ? 'Victory' : 'Defeat',
    character: getCharacter(run.characterId, content).name,
    reached: placeWords(run, content),
    fightsWon: fightsWon(run),
    fightsFought: run.history.length,
    endedBy: enemy ? enemy.name : null,
    endedByRival: enemy?.rival ? `a rival playing ${enemy.rival.characterName}, ${enemy.rival.characterTitle}` : null,
    endedAt: enemy && fight ? fightOutcome(fight, run.map.rows, content).where : null,
    draw: !victory && fight?.winner === 'draw',
    health: healthLine(run.health, run.maxHealth),
    gold: run.gold,
    floor: floors > 1 ? `Floor ${run.floor} of ${floors}` : null,
    floors: perFloor,
    lastBoss: victory ? bossForFloor(run, floors, content).name : null,
    deck: [...run.deck],
    deckLine: deckMakeup(run.deck),
    seed: run.seed,
  };
}

/** The between-floors screen's words and numbers (run phase "floorCleared"). */
export interface FloorClearedView {
  floor: number;
  floors: number;
  /** The boss just beaten. */
  boss: string;
  /** Health right after the boss fight, and now (restored to full). */
  healthBefore: number;
  health: number;
  maxHealth: number;
  /** "34 / 60 → 60 / 60", or "60 / 60 (already full)". */
  healthText: string;
  /** Fights won on the floor just cleared. */
  fightsWon: number;
  nextFloor: number;
  nextBoss: string;
  /** Whether the next floor is the last one. */
  nextIsLast: boolean;
  /** What comes with the player to the next floor, one item each ("Your deck: 11 cards, 2 upgraded"...). */
  carries: string[];
}

/** null outside "floorCleared". */
export function floorClearedView(run: RunState, content: Content): FloorClearedView | null {
  const next = nextFloorInfo(run, content);
  if (!next) return null;
  const floors = floorCount(content);
  const bossFight = [...run.history].reverse().find((r) => r.floor === run.floor && r.nodeType === 'boss');
  const before = bossFight ? bossFight.healthAfter : run.health;
  const extras = extrasSummary(run, content);
  const carries = [`Your deck: ${deckMakeup(run.deck)}, in the order you set`, `${run.gold} gold`, `Maximum health ${run.maxHealth}`];
  if (extras.bonus) carries.push(`Every fight starts with ${extras.bonus}`);
  if (extras.reload) carries.push(`Your reload: ${extras.reload}`);
  return {
    floor: run.floor,
    floors,
    boss: bossForFloor(run, run.floor, content).name,
    healthBefore: before,
    health: run.health,
    maxHealth: run.maxHealth,
    healthText:
      before >= run.health ? `${healthLine(run.health, run.maxHealth)} (already full)` : `${healthLine(before, run.maxHealth)} → ${healthLine(run.health, run.maxHealth)}`,
    fightsWon: run.history.filter((r) => r.floor === run.floor && r.winner === 'a').length,
    nextFloor: next.floor,
    nextBoss: next.boss.name,
    nextIsLast: next.floor >= floors,
    carries,
  };
}

/** The opening draft's progress: "Pick 3 of 6", or null outside the draft. */
export function draftProgress(run: RunState): string | null {
  if (!currentDraftOffer(run)) return null;
  return `Pick ${run.deck.length + 1} of ${run.draftOffers.length}`;
}

/**
 * Whether a recorded fight was at a Rival node that had no other player's deck, so an elite stood in
 * (DESIGN.md 6.1). Only known for fights on the run's current floor.
 */
export function eliteStoodInForRival(run: RunState, record: FightRecord): boolean {
  if (record.nodeType === 'rival' || record.eventId !== null || record.floor !== run.floor) return false;
  return run.map.nodes.some((n) => n.id === record.nodeId && n.type === 'rival');
}

const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

/** "climb three floors of fights, each with a boss at the top." (or one floor, with content of one floor). */
export function climbWords(floors: number): string {
  if (floors <= 1) return 'climb a floor of fights to its boss.';
  return `climb ${NUMBER_WORDS[floors - 1] ?? String(floors)} floors of fights, each with a boss at the top; beat the last boss to win.`;
}

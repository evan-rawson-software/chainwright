// Pure: the words and numbers the run screens show (top bar, title, node strip, after-fight, run
// summary). Every number comes from the run and simulation modules; nothing here is a rule.

import {
  bossOf,
  canUpgradeCard,
  currentDraftOffer,
  currentFight,
  currentRow,
  fightsWon,
  floorCount,
  getEvent,
  playerExtras,
  removalPrice,
  restHealAmount,
  type FightRecord,
  type MapNode,
  type RunState,
} from '../run';
import {
  getCharacter,
  getEnemy,
  passLengthMs,
  reloadMsOf,
  type CombatantExtras,
  type Content,
  type DeckEntry,
  type StartingBonus,
} from '../sim';
import { cardView, nameWithMarks } from './cardView';
import { formatSeconds } from './format';

/** "Row 4 of 9", "The boss", or "Not started" (row 0). */
export function rowLabel(row: number, rows: number): string {
  if (row <= 0) return 'Not started';
  if (row > rows) return 'The boss';
  return `Row ${row} of ${rows}`;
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
 * The fight the after-fight screen (and "watch again") shows: currentFight, or, right after an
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
  /** "Row 4 of 9", "The boss", or "Not on the map yet". */
  row: string;
  health: string;
  /** What the player is doing: "Opening draft, pick 3 of 6", "Choosing a path", "At a rest site"... */
  doing: string;
  over: boolean;
}

/** One line about a saved run, for the title screen's Continue. */
export function runBrief(run: RunState, content: Content): RunBrief {
  const r = currentRow(run);
  const doing: Record<RunState['phase'], string> = {
    draft: `Opening draft, pick ${run.deck.length + 1} of ${run.draftOffers.length}`,
    map: 'Choosing a path',
    encounter: 'About to fight',
    fight: 'In a fight',
    reward: 'Choosing a reward',
    rest: 'At a rest site',
    shop: 'At a shop',
    event: 'At an event',
    floorCleared: `Floor ${run.floor} cleared`,
    over: run.outcome === 'victory' ? 'Victory' : 'Defeated',
  };
  return {
    character: getCharacter(run.characterId, content).name,
    row: r === 0 ? 'Not on the map yet' : rowLabel(r, run.map.rows),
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
    case 'boss':
      return {
        title: `Boss: ${bossOf(run, content).name}`,
        text:
          run.floor < floorCount(content)
            ? `Beat the boss to clear floor ${run.floor} of ${floorCount(content)}.`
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
        text: `Five cards for sale, and card removal for ${removalPrice(run, content)} gold. You have ${run.gold} gold.`,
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
  enemyName: string;
  healthBefore: number;
  healthAfter: number;
  maxHealth: number;
  /** Health lost in the fight (0 or more). */
  lost: number;
  where: string;
  /** Gold the win paid (0 after a loss, or for a fight with no standard rewards). */
  gold: number;
  /** The name of the event that started the fight, or null. */
  eventName: string | null;
  /** The enemy's deck in order, by name: an upgraded card with its plus sign ("Jab, Strike+"). */
  enemyDeck: string[];
}

/** The after-fight screen's verdict and numbers for a recorded fight. */
export function fightOutcome(record: FightRecord, rows: number, content: Content): FightOutcome {
  const enemy = getEnemy(record.enemyId, content);
  const won = record.winner === 'a';
  const verdict = won ? 'Victory' : record.winner === 'draw' ? 'Draw' : 'Defeat';
  const line = won
    ? `You beat ${enemy.name}.`
    : record.winner === 'draw'
      ? `Neither you nor ${enemy.name} came out ahead. A draw counts as a loss, so the run ends.`
      : `${enemy.name} beat you. The run ends.`;
  const kind = record.nodeType === 'boss' ? 'Boss' : record.nodeType === 'elite' ? 'Elite fight' : 'Fight';
  const eventName = record.eventId ? getEvent(record.eventId, content).name : null;
  const row = rowLabel(record.row, rows).toLowerCase();
  return {
    verdict,
    won,
    line,
    enemyName: enemy.name,
    healthBefore: record.healthBefore,
    healthAfter: record.healthAfter,
    maxHealth: record.maxHealth,
    lost: Math.max(0, record.healthBefore - record.healthAfter),
    where: eventName ? `${eventName}, ${row}` : record.nodeType === 'boss' ? kind : `${kind}, ${row}`,
    gold: won ? record.gold : 0,
    eventName,
    enemyDeck: enemy.deck.map((e) => nameWithMarks(cardView(e, content))),
  };
}

export interface RunSummary {
  victory: boolean;
  verdict: string;
  character: string;
  /** "Row 4 of 9" or "The boss". */
  reached: string;
  fightsWon: number;
  fightsFought: number;
  /** The enemy that ended the run (defeat only). */
  endedBy: string | null;
  /** True when the run ended on a draw. */
  draw: boolean;
  health: string;
  gold: number;
  /** "Floor 2 of 3", or null for a one-floor run. */
  floor: string | null;
  deck: DeckEntry[];
  seed: number;
}

/** The run summary's numbers. */
export function runSummary(run: RunState, content: Content): RunSummary {
  const victory = run.outcome === 'victory';
  const fight = currentFight(run);
  const enemy = !victory && fight ? getEnemy(fight.enemyId, content) : null;
  const floors = floorCount(content);
  return {
    victory,
    verdict: victory ? 'Victory' : 'Defeat',
    character: getCharacter(run.characterId, content).name,
    reached: rowLabel(currentRow(run), run.map.rows),
    fightsWon: fightsWon(run),
    fightsFought: run.history.length,
    endedBy: enemy ? enemy.name : null,
    draw: !victory && fight?.winner === 'draw',
    health: healthLine(run.health, run.maxHealth),
    gold: run.gold,
    floor: floors > 1 ? `Floor ${run.floor} of ${floors}` : null,
    deck: [...run.deck],
    seed: run.seed,
  };
}

/** The opening draft's progress: "Pick 3 of 6", or null outside the draft. */
export function draftProgress(run: RunState): string | null {
  if (!currentDraftOffer(run)) return null;
  return `Pick ${run.deck.length + 1} of ${run.draftOffers.length}`;
}

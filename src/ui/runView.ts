// Pure: the words and numbers the run screens show (top bar, title, node strip, after-fight, run
// summary). Every number comes from the run and simulation modules; nothing here is a rule.

import {
  bossOf,
  canRemoveCard,
  currentDraftOffer,
  currentEnemy,
  currentFight,
  currentRow,
  fightsWon,
  restHealAmount,
  type FightRecord,
  type MapNode,
  type RunState,
} from '../run';
import { getCharacter, getEnemy, passLengthMs, type Content } from '../sim';
import { formatSeconds } from './format';
import { nodeTypeName } from './mapLayout';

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

/** "9 cards · 12.4s per pass" (the pass includes the reload). */
export function deckLine(deck: readonly string[], content: Content): string {
  if (deck.length === 0) return 'No cards yet';
  return `${deck.length} card${deck.length === 1 ? '' : 's'} · ${formatSeconds(passLengthMs(deck, content))} per pass`;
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
  /** Where the run is: "Opening draft, pick 3 of 6", "Row 4 of 9", "The boss", "Run over". */
  place: string;
  health: string;
  /** What the player is doing there, e.g. "choosing a path", "at a rest site". */
  doing: string;
  over: boolean;
}

/** One line about a saved run, for the title screen's Continue. */
export function runBrief(run: RunState, content: Content): RunBrief {
  const character = getCharacter(run.characterId, content).name;
  const health = healthLine(run.health, run.maxHealth);
  const rows = run.map.rows;
  const row = currentRow(run);
  let place = rowLabel(row, rows);
  let doing = '';
  switch (run.phase) {
    case 'draft':
      place = `Opening draft, pick ${run.deck.length + 1} of ${run.draftOffers.length}`;
      doing = 'drafting';
      break;
    case 'map':
      if (row === 0) place = 'Start of the floor';
      doing = 'choosing a path';
      break;
    case 'encounter':
      doing = 'about to fight';
      break;
    case 'fight':
      doing = 'in a fight';
      break;
    case 'reward':
      doing = 'choosing a reward';
      break;
    case 'rest':
      doing = 'at a rest site';
      break;
    case 'over':
      doing = run.outcome === 'victory' ? 'victory' : 'defeated';
      break;
  }
  return { character, place, health, doing, over: run.phase === 'over' };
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
        text: 'Beat the boss to win the run.',
        go: 'Face the boss',
      };
    case 'rest': {
      const heal = restHealAmount(run, content);
      const healText =
        heal > 0
          ? `Heal ${heal} health (${healthLine(run.health, run.maxHealth)} to ${healthLine(run.health + heal, run.maxHealth)})`
          : 'You are at full health, so resting would heal nothing';
      const removeText = canRemoveCard(run)
        ? 'or remove one card from your deck.'
        : 'Your deck has only one card, so you cannot remove one.';
      return {
        title: `Rest site, row ${node.row}`,
        text: canRemoveCard(run) ? `${healText}, ${removeText}` : `${healText}. ${removeText}`,
        go: 'Go to the rest site',
      };
    }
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
  return {
    verdict,
    won,
    line,
    enemyName: enemy.name,
    healthBefore: record.healthBefore,
    healthAfter: record.healthAfter,
    maxHealth: record.maxHealth,
    lost: Math.max(0, record.healthBefore - record.healthAfter),
    where: record.nodeType === 'boss' ? kind : `${kind}, ${rowLabel(record.row, rows).toLowerCase()}`,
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
  deck: string[];
  seed: number;
}

/** The run summary's numbers. */
export function runSummary(run: RunState, content: Content): RunSummary {
  const victory = run.outcome === 'victory';
  const fight = currentFight(run);
  const enemy = !victory ? currentEnemy(run, content) : null;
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
    deck: [...run.deck],
    seed: run.seed,
  };
}

/** The opening draft's progress: "Pick 3 of 6", or null outside the draft. */
export function draftProgress(run: RunState): string | null {
  if (!currentDraftOffer(run)) return null;
  return `Pick ${run.deck.length + 1} of ${run.draftOffers.length}`;
}

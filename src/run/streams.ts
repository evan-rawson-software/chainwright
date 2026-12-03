// Seeded stream numbers for the run. Each use draws from its own generator so a choice in one
// (e.g. which enemy) never shifts another (e.g. the map or a reward). The opening draft uses
// the simulation's own draft stream (draftOffers).

import type { MapNode } from './types';

export const RUN_STREAM = {
  /** Per floor: base + FLOOR_STREAM_STEP * (floor - 1). */
  map: 10,
  boss: 11,
  /** Per node: base + nodeKey. */
  enemy: 1_000_000,
  reward: 2_000_000,
  battle: 3_000_000,
  gold: 4_000_000,
  shop: 5_000_000,
  /** Which event an event node presents. */
  event: 6_000_000,
  /** Random cards and random targets inside an event (one generator per event node). */
  eventRandom: 7_000_000,
  /** Chance outcomes: base + nodeKey * 8 + n for the event's nth chance (its own stream, so the odds are fixed by seed and node). */
  eventChance: 10_000_000,
  /** Which snapshot a Rival node is given at run start (per node: base + nodeKey). */
  rival: 20_000_000,
} as const;

/** Map and boss streams of floor f are RUN_STREAM.map / .boss + FLOOR_STREAM_STEP * (f - 1). */
export const FLOOR_STREAM_STEP = 1000;

/**
 * A number unique to a node within a run (rules.run.lanes <= 100, rows <= 100, floors <= 4): floor 1
 * keeps the Stage 2 keys, later floors are offset by 200,000 each, so every key stays below 1,000,000.
 */
export function nodeKey(node: MapNode): number {
  return (node.floor - 1) * 200_000 + node.row * 1000 + (node.lane ?? 999);
}

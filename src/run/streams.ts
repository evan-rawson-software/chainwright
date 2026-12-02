// Seeded stream numbers for the run. Each use draws from its own generator so a choice in one
// (e.g. which enemy) never shifts another (e.g. the map or a reward). The opening draft uses
// the simulation's own draft stream (draftOffers).

import type { MapNode } from './types';

export const RUN_STREAM = {
  map: 10,
  boss: 11,
  /** Per node: base + nodeKey. */
  enemy: 1_000_000,
  reward: 2_000_000,
  battle: 3_000_000,
} as const;

/** A number unique to a node within a map (rules.run.lanes <= 100). */
export function nodeKey(node: MapNode): number {
  return node.row * 1000 + (node.lane ?? 999);
}

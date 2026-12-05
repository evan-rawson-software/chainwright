// Small icons (DESIGN.md 10.1): statuses, resources and map node types. Each is one motif in its
// colour on a clear background, so it sits beside a written name or number.

import type { NodeType } from '../run/types';
import { MOTIFS, type MotifName } from './motifs';
import { BASE, mix, NODE, STAT } from './palette';

export type StatusId = 'block' | 'poison' | 'might' | 'thorns' | 'primed' | 'chain';
export type ResourceId = 'health' | 'energy' | 'gold';

export const STATUS_IDS: readonly StatusId[] = ['block', 'poison', 'might', 'thorns', 'primed', 'chain'];
export const RESOURCE_IDS: readonly ResourceId[] = ['health', 'energy', 'gold'];
export const NODE_TYPES: readonly NodeType[] = ['combat', 'elite', 'rival', 'rest', 'event', 'shop', 'boss'];

const STATUS_MOTIF: Record<StatusId, MotifName> = { block: 'heater', poison: 'drop', might: 'flame', thorns: 'thorns', primed: 'target', chain: 'link' };
const RESOURCE_MOTIF: Record<ResourceId, MotifName> = { health: 'heart', energy: 'bolt', gold: 'coin' };
const NODE_MOTIF: Record<NodeType, MotifName> = { combat: 'crossed', elite: 'helm', rival: 'banner', rest: 'campfire', event: 'scroll', shop: 'pouch', boss: 'crown' };

const icon = (name: MotifName, colour: string): string => MOTIFS[name]({ main: colour, alt: mix(colour, BASE.ink, 62) });

export const statusBody = (id: StatusId): string => icon(STATUS_MOTIF[id], STAT[id]);
export const resourceBody = (id: ResourceId): string => icon(RESOURCE_MOTIF[id], STAT[id]);
/** A node icon; on its node's own dark disc the detail is cut in the node's background. */
export const nodeBody = (type: NodeType): string => MOTIFS[NODE_MOTIF[type]]({ main: NODE[type], alt: mix(NODE[type], BASE.ink, 78) });

// The art registry (DESIGN.md 10.1, 10.4): every picture in the game comes from here, asked for by
// kind and id, as complete SVG markup. Pure: no DOM, no browser, no randomness that does not come
// from the id, so the same request gives the same string on every machine. Pictures use a small,
// portable subset of SVG (basic shapes, path, g, transforms, flat fills, strokes and at most one
// simple gradient), so they can also be written out as .svg files. Real art can replace any entry
// later by kind and id without touching the screens.
//
// The title's wordmark is not a picture: it is the page's own heading text, set in the serif face.

import type { NodeType } from '../run/types';
import type { CardType, CharacterId } from '../sim/types';
import { BAND_H, BAND_W, cardBand, typeMarkBody, type CardArtInput } from './cards';
import { characterBody, CHARACTER_IDS } from './characters';
import { enemyBody, rivalBody, type Tier } from './enemies';
import { nodeBody, resourceBody, statusBody, type ResourceId, type StatusId } from './icons';
import { FLOOR_H, FLOOR_W, floorBody, TITLE_H, TITLE_W, titleBody } from './scenes';
import { svg } from './svg';

export type { CardArtInput } from './cards';
export type { Tier } from './enemies';
export type { ResourceId, StatusId } from './icons';
export { RESOURCE_IDS, STATUS_IDS, NODE_TYPES } from './icons';
export { cardMotif } from './cards';
export { enemyParts } from './enemies';
export { BASE, CHARACTER, NODE, STAT, TYPE, mix } from './palette';
export { CHARACTER_IDS };

export type PictureKind = 'character' | 'enemy' | 'rival' | 'card' | 'typeMark' | 'node' | 'floor' | 'status' | 'resource' | 'title';

/** Common options: `size` sets the picture's width (height follows its shape). */
interface Sized {
  size?: number;
}

export function picture(kind: 'character', id: CharacterId, options?: Sized): string;
/** An enemy portrait; `tier` picks the frame (default normal). */
export function picture(kind: 'enemy', id: string, options?: Sized & { tier?: Tier }): string;
/** A rival: their character's emblem in the rival frame. */
export function picture(kind: 'rival', id: CharacterId, options?: Sized): string;
/** A card's illustration band, drawn from the card's type, owner and effects. */
export function picture(kind: 'card', id: string, options: Sized & Omit<CardArtInput, 'id'>): string;
/** The small type mark of a thin deck-row tile. */
export function picture(kind: 'typeMark', id: CardType, options?: Sized): string;
export function picture(kind: 'node', id: NodeType, options?: Sized): string;
/** A floor's backdrop ("1", "2", "3"; later floors reuse these). */
export function picture(kind: 'floor', id: string, options?: Sized): string;
export function picture(kind: 'status', id: StatusId, options?: Sized): string;
export function picture(kind: 'resource', id: ResourceId, options?: Sized): string;
/** The title screen's backdrop ("backdrop"). */
export function picture(kind: 'title', id: 'backdrop', options?: Sized): string;
export function picture(kind: PictureKind, id: string, opts: object = {}): string {
  const options = opts as Sized & { tier?: Tier };
  const sized = (w: number, h: number) => (options.size ? { w: options.size, h: Math.round((options.size * h) / w) } : undefined);
  switch (kind) {
    case 'character': {
      const p = characterBody(id as CharacterId);
      return svg(100, 100, p.body, p.defs, sized(100, 100));
    }
    case 'enemy': {
      const p = enemyBody(id, options.tier ?? 'normal');
      return svg(100, 100, p.body, p.defs, sized(100, 100));
    }
    case 'rival': {
      const p = rivalBody(id as CharacterId);
      return svg(100, 100, p.body, p.defs, sized(100, 100));
    }
    case 'card': {
      const p = cardBand({ ...(opts as Omit<CardArtInput, 'id'>), id });
      // A band is shown at whatever width its card has: it fills the box, cropping top and bottom.
      return svg(BAND_W, BAND_H, p.body, p.defs, sized(BAND_W, BAND_H)).replace('<svg ', '<svg preserveAspectRatio="xMidYMid slice" ');
    }
    case 'typeMark':
      return svg(48, 48, typeMarkBody(id as CardType), '', sized(48, 48));
    case 'node':
      return svg(48, 48, nodeBody(id as NodeType), '', sized(48, 48));
    case 'status':
      return svg(48, 48, statusBody(id as StatusId), '', sized(48, 48));
    case 'resource':
      return svg(48, 48, resourceBody(id as ResourceId), '', sized(48, 48));
    case 'floor':
      // A floor's scene stands on the bottom edge of whatever box shows it.
      return svg(FLOOR_W, FLOOR_H, floorBody(Number(id) || 1), '', sized(FLOOR_W, FLOOR_H)).replace('<svg ', '<svg preserveAspectRatio="xMidYMax meet" ');
    case 'title': {
      const p = titleBody();
      return svg(TITLE_W, TITLE_H, p.body, p.defs, sized(TITLE_W, TITLE_H)).replace('<svg ', '<svg preserveAspectRatio="xMidYMax slice" ');
    }
  }
}


// Pure: turn the simulation's event log into readable sentences and brief floating feedback.
// Nothing here knows a rule; it only describes events the simulation already resolved.

import { opsFor, playedEntry, resolveCard, type BattleEvent, type Content, type DeckEntry, type PlayRecord, type SideId } from '../sim';
import { conditionName, energyAmount, formatEnergy } from './format';
import { readRefsOfOps, readWords } from './valueReads';

export type LogTone = 'normal' | 'fizzle' | 'pulse' | 'end';

export interface LogEntry {
  /** Fight time of the line. */
  t: number;
  /** Index of the first event the line describes; it is shown once that event has happened. */
  eventIndex: number;
  /** The side the line is about, or null for both. */
  side: SideId | null;
  /** "You", the enemy's name, or a neutral label. */
  who: string;
  text: string;
  tone: LogTone;
  /** For a card play: the side's play index (schedule[side].plays), else null. */
  playIndex: number | null;
  /** For a card play: what its amounts read (DESIGN.md 3.4), e.g. ["2 Reloads"]; else []. */
  reads: string[];
  /** For a card play: what it did ("18 damage, gain 4 Block"), else null. */
  effect: string | null;
}

export interface LogContext {
  /** Display names: the player is "You". */
  names: Record<SideId, string>;
  /** Each side's plays (schedule[side].plays), used for the energy a fizzled card had. */
  plays: Record<SideId, readonly PlayRecord[]>;
  /** The content the fight was simulated with (default: the bundled content). */
  content?: Content;
  /**
   * Each side's deck as it fought (result.input[side].deck). With it, a card whose amounts read
   * the next card's cost says what that card cost; without it, that reading is left out.
   */
  decks?: Record<SideId, readonly DeckEntry[]>;
  /**
   * Each side's maximum health as it fought (result.input[side].maxHealth). With it, a card whose
   * amounts read the health you are missing says how much that was; without it, that is left out.
   */
  maxHealth?: Record<SideId, number>;
}

const other = (s: SideId): SideId => (s === 'a' ? 'b' : 'a');

/** Object form of a side's name for the middle of a sentence ("you", "Rust Warden"). */
function objectName(ctx: LogContext, side: SideId): string {
  return side === 'a' && ctx.names.a === 'You' ? 'you' : ctx.names[side];
}

/** Does event e (at the same millisecond) belong to the card that `side` played? */
function belongsToPlay(e: BattleEvent, side: SideId): boolean {
  switch (e.kind) {
    case 'gainBlock':
    case 'gainEnergy':
    case 'gainMight':
    case 'gainThorns':
    case 'heal':
    case 'loseHealth':
    case 'primed':
    case 'thorns':
      return e.side === side;
    case 'chain':
      return e.side === side && e.reason !== 'reload';
    case 'poisoned':
    case 'energyDrained':
    case 'blockRemoved':
    case 'hit':
      return e.source === side;
    default:
      return false;
  }
}

export interface PlayLine {
  text: string;
  tone: LogTone;
  /** What the card's amounts read (DESIGN.md 3.4): "2 Reloads", "3 cards before it"... */
  reads: string[];
  /** What it did, without the card's name ("18 damage, gain 4 Block"), or null for a fizzle. */
  effect: string | null;
}

/**
 * What a played card's amounts read, from the play itself: its pass, its position, the next card in
 * the deck, the Thorns recorded as it was played, and the health missing (DESIGN.md 3.4: as the card
 * started, plus any health the card itself lost before working out its amounts, which in a card's
 * text always comes first). An Echo reads its own position and next card (DESIGN.md 3.4) with the
 * repeated card's effect, and the health missing as the Echo plays.
 */
function playReads(play: Extract<BattleEvent, { kind: 'play' }>, group: readonly BattleEvent[], ctx: LogContext): string[] {
  const content = ctx.content;
  const source = play.echo ? resolveCard(playedEntry(play.echo), content) : resolveCard(playedEntry(play), content);
  const met = play.echo ? play.echo.conditionMet : play.conditionMet;
  const refs = readRefsOfOps(opsFor(source, met)).filter((r) => r !== 'nextCost' || ctx.decks);
  if (refs.length === 0) return [];
  const max = ctx.maxHealth?.[play.side];
  const lost = group.reduce((n, e) => n + (e.kind === 'loseHealth' && e.side === play.side ? e.amount : 0), 0);
  const missingHealth = max === undefined ? null : Math.max(0, max - play.after.health) + lost;
  return readWords(refs, { pass: play.pass, slot: play.slot, deck: ctx.decks?.[play.side] ?? [], thorns: play.after.thorns, missingHealth, content });
}

/** One sentence for a card play and everything it caused. */
export function describePlay(
  play: Extract<BattleEvent, { kind: 'play' }>,
  group: readonly BattleEvent[],
  ctx: LogContext,
): PlayLine {
  const side = play.side;
  // The card as played: an upgraded card is "Strike+", with its own cost and condition.
  const card = resolveCard(playedEntry(play), ctx.content);
  if (play.fizzled) {
    const record = ctx.plays[side][play.playIndex];
    const need = card.cost === 'all' ? 1 : card.cost;
    const had = record ? `, had ${formatEnergy(record.energyBefore)}` : '';
    return { text: `${card.name} fizzled: needed ${need} energy${had}`, tone: 'fizzle', reads: [], effect: null };
  }

  const reads = playReads(play, group, ctx);
  const readText = reads.join(', ');
  let label = readText ? `${card.name} (${readText})` : card.name;
  const tags: string[] = [];
  if (play.echo) {
    const copied = resolveCard(playedEntry(play.echo), ctx.content);
    const cond = play.echo.conditionMet && copied.conditional ? `, ${conditionName(copied.conditional.condition)}` : '';
    label = `${card.name} (repeats ${copied.name}${cond}${readText ? `; ${readText}` : ''})`;
  } else if (card.effect.some((op) => op.op === 'repeatPrevious')) {
    return { text: `${card.name}: nothing to repeat`, tone: 'normal', reads: [], effect: 'nothing to repeat' };
  }
  if (play.conditionMet && card.conditional) tags.push(conditionName(card.conditional.condition));
  if (group.some((e) => e.kind === 'primed' && !e.primed)) tags.push('Primed');

  const parts: string[] = [];
  const hits = group.filter((e): e is Extract<BattleEvent, { kind: 'hit' }> => e.kind === 'hit');
  if (hits.length > 0) {
    const total = hits.reduce((s, h) => s + h.amount, 0);
    const blocked = hits.reduce((s, h) => s + h.blocked, 0);
    const health = hits.reduce((s, h) => s + h.healthDamage, 0);
    let d = hits.length === 1 ? `${total} damage` : `${hits.length} hits for ${total} damage`;
    if (blocked > 0) d += health === 0 ? ' (all blocked)' : ` (${blocked} blocked)`;
    parts.push(d);
  }
  for (const e of group) {
    switch (e.kind) {
      case 'gainBlock':
        parts.push(`gain ${e.amount} Block`);
        break;
      case 'gainEnergy':
        parts.push(`gain ${energyAmount(e.amount)} energy`);
        break;
      case 'gainMight':
        parts.push(`gain ${e.amount} Might`);
        break;
      case 'gainThorns':
        parts.push(`gain ${e.amount} Thorns`);
        break;
      case 'heal':
        parts.push(`heal ${e.amount}`);
        break;
      case 'loseHealth':
        parts.push(`lose ${e.amount} health`);
        break;
      case 'primed':
        if (e.primed) parts.push('next Attack deals double');
        break;
      case 'poisoned':
        parts.push(`apply ${e.amount} Poison`);
        break;
      case 'energyDrained':
        parts.push(`drain ${energyAmount(e.amount)} energy`);
        break;
      case 'blockRemoved':
        parts.push(`remove ${e.amount} Block`);
        break;
      case 'chain':
        parts.push(e.reason === 'link' ? `Chain ${e.chain}` : 'Chain broken');
        break;
      default:
        break;
    }
  }

  let effect = parts.length ? parts.join(', ') : 'no effect';
  let text = `${label}${tags.length ? `, ${tags.join(', ')}` : ''}: ${effect}`;
  const thorns = group.filter((e): e is Extract<BattleEvent, { kind: 'thorns' }> => e.kind === 'thorns');
  if (thorns.length > 0) {
    const total = thorns.reduce((s, e) => s + e.amount, 0);
    const health = thorns.reduce((s, e) => s + e.healthDamage, 0);
    const blocked = total - health;
    const times = thorns.length > 1 ? ` (${thorns.length} times)` : '';
    const blk = blocked > 0 ? (health === 0 ? ', all blocked' : `, ${blocked} blocked`) : '';
    const back = `. Thorns hits ${objectName(ctx, side)} for ${total}${times}${blk}`;
    text += back;
    effect += back;
  }
  return { text, tone: 'normal', reads, effect };
}

const NOT_A_PLAY = { playIndex: null, reads: [] as string[], effect: null } as const;

/**
 * The whole fight as log lines in time order (oldest first). Block decay is left out as noise;
 * a card play and every effect it caused at that millisecond become one line.
 */
export function buildLog(events: readonly BattleEvent[], ctx: LogContext): LogEntry[] {
  const out: LogEntry[] = [];
  const used = new Uint8Array(events.length);
  for (let i = 0; i < events.length; i++) {
    if (used[i]) continue;
    const e = events[i]!;
    used[i] = 1;
    switch (e.kind) {
      case 'play': {
        const group: BattleEvent[] = [];
        for (let j = i + 1; j < events.length && events[j]!.t === e.t; j++) {
          if (!used[j] && belongsToPlay(events[j]!, e.side)) {
            used[j] = 1;
            group.push(events[j]!);
          }
        }
        const { text, tone, reads, effect } = describePlay(e, group, ctx);
        out.push({ t: e.t, eventIndex: i, side: e.side, who: ctx.names[e.side], text, tone, playIndex: e.playIndex, reads, effect });
        break;
      }
      case 'reload':
        out.push({
          t: e.t,
          eventIndex: i,
          side: e.side,
          who: ctx.names[e.side],
          text: `Reload: ${((e.endMs - e.t) / 1000).toFixed(1)}s, then pass ${e.pass + 1} starts`,
          tone: 'pulse',
          ...NOT_A_PLAY,
        });
        break;
      case 'poisonTick':
        out.push({
          t: e.t,
          eventIndex: i,
          side: e.side,
          who: ctx.names[e.side],
          text: `Poison deals ${e.damage} (Poison now ${e.after.poison})`,
          tone: 'pulse',
          ...NOT_A_PLAY,
        });
        break;
      case 'overtime': {
        let both = false;
        for (let j = i + 1; j < events.length && events[j]!.t === e.t; j++) {
          const o = events[j]!;
          if (!used[j] && o.kind === 'overtime' && o.side === other(e.side) && o.damage === e.damage) {
            used[j] = 1;
            both = true;
            break;
          }
        }
        out.push({
          t: e.t,
          eventIndex: i,
          side: both ? null : e.side,
          who: both ? 'Overtime' : ctx.names[e.side],
          text: both ? `both sides take ${e.damage}` : `Overtime: take ${e.damage}`,
          tone: 'pulse',
          ...NOT_A_PLAY,
        });
        break;
      }
      case 'defeated':
        out.push({
          t: e.t,
          eventIndex: i,
          side: e.side,
          who: ctx.names[e.side],
          text: e.side === 'a' && ctx.names.a === 'You' ? 'You are defeated' : `${ctx.names[e.side]} is defeated`,
          tone: 'end',
          ...NOT_A_PLAY,
        });
        break;
      default:
        // blockDecay, the Chain reset at a reload, and anything already grouped: not shown.
        break;
    }
  }
  return out;
}

/** Log lines that have happened by eventCount (from stateAt), newest first, at most `limit`. */
export function visibleLog(entries: readonly LogEntry[], eventCount: number, limit: number): LogEntry[] {
  // entries are sorted by eventIndex, so find the cut with a binary search.
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (entries[mid]!.eventIndex < eventCount) lo = mid + 1;
    else hi = mid;
  }
  const out: LogEntry[] = [];
  for (let i = lo - 1; i >= 0 && out.length < limit; i--) out.push(entries[i]!);
  return out;
}

export type FloatTone = 'damage' | 'block' | 'heal' | 'buff' | 'poison' | 'fizzle';

export interface FloatLabel {
  side: SideId;
  text: string;
  tone: FloatTone;
}

/**
 * Brief floating feedback for the events in [from, to): per side, total health lost, Block gained,
 * healing, Poison applied, buffs and fizzles. Several events at one moment become a few labels.
 */
export function floatsFor(events: readonly BattleEvent[], from: number, to: number): FloatLabel[] {
  type Acc = {
    damage: number;
    absorbed: number;
    block: number;
    heal: number;
    poison: number;
    might: number;
    thorns: number;
    energy: number;
    fizzle: boolean;
  };
  const acc: Record<SideId, Acc> = {
    a: { damage: 0, absorbed: 0, block: 0, heal: 0, poison: 0, might: 0, thorns: 0, energy: 0, fizzle: false },
    b: { damage: 0, absorbed: 0, block: 0, heal: 0, poison: 0, might: 0, thorns: 0, energy: 0, fizzle: false },
  };
  for (let i = Math.max(0, from); i < Math.min(to, events.length); i++) {
    const e = events[i]!;
    const s = acc[e.side];
    switch (e.kind) {
      case 'hit':
      case 'thorns':
        s.damage += e.healthDamage;
        s.absorbed += e.blocked;
        break;
      case 'poisonTick':
      case 'overtime':
        s.damage += e.damage;
        break;
      case 'loseHealth':
        s.damage += e.amount;
        break;
      case 'gainBlock':
        s.block += e.amount;
        break;
      case 'heal':
        s.heal += e.amount;
        break;
      case 'poisoned':
        s.poison += e.amount;
        break;
      case 'gainMight':
        s.might += e.amount;
        break;
      case 'gainThorns':
        s.thorns += e.amount;
        break;
      case 'gainEnergy':
        s.energy += e.amount;
        break;
      case 'play':
        if (e.fizzled) s.fizzle = true;
        break;
      default:
        break;
    }
  }
  const out: FloatLabel[] = [];
  for (const side of ['a', 'b'] as const) {
    const s = acc[side];
    if (s.fizzle) out.push({ side, text: 'Fizzled', tone: 'fizzle' });
    if (s.damage > 0) out.push({ side, text: `−${s.damage}`, tone: 'damage' });
    else if (s.absorbed > 0) out.push({ side, text: `Blocked ${s.absorbed}`, tone: 'block' });
    if (s.block > 0) out.push({ side, text: `+${s.block} Block`, tone: 'block' });
    if (s.heal > 0) out.push({ side, text: `+${s.heal} health`, tone: 'heal' });
    if (s.poison > 0) out.push({ side, text: `+${s.poison} Poison`, tone: 'poison' });
    if (s.might > 0) out.push({ side, text: `+${s.might} Might`, tone: 'buff' });
    if (s.thorns > 0) out.push({ side, text: `+${s.thorns} Thorns`, tone: 'buff' });
    if (s.energy > 0) out.push({ side, text: `+${energyAmount(s.energy)} energy`, tone: 'buff' });
  }
  return out;
}

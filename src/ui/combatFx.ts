// Pure: turn a finished fight's event log into effect cues for the combat screen's effects layer
// (combatFxStage.ts draws them). Nothing here knows a rule or changes an outcome: every cue
// describes an event the simulation already resolved, at that event's time on the playback clock.
//
// Times are fight milliseconds, the same clock as stateAt, so an effect plays twice as fast at 2×,
// freezes when the clock is paused and is simply past once Skip moves the clock to the end. The
// renderer asks "which cues are live at time t" and draws each one at its own progress.

import { playedEntry, resolveCard, type BattleEvent, type BattleResult, type CardType, type Condition, type Content, type SideId } from '../sim';

export type FxMode = 'full' | 'reduced' | 'off';

/** Colour family of a cue (the renderer maps these to the game's palette). */
export type FxTone =
  | CardType
  | 'block'
  | 'health'
  | 'heal'
  | 'poison'
  | 'energy'
  | 'might'
  | 'thorns'
  | 'primed'
  | 'chain'
  | 'overtime'
  | 'neutral';

export type CueKind =
  /** A card triggered: its tile flashes and pops. `slot` on `side`'s row. */
  | 'fire'
  /** A card fizzled: its tile sputters and cracks. */
  | 'fizzle'
  /** The energy a card paid, drawn from the readout into the tile. `amount` in whole energy. */
  | 'cost'
  /** A card's condition was met (Opener, Closer, …): a stamp on the tile. `label` names it. */
  | 'badge'
  /** One hit (or the last of a capped volley) travelling from `from`'s tile to `side`'s health bar. */
  | 'strike'
  /** Thorns hitting back: from `from`'s panel to `side` (the attacker), who took the damage. */
  | 'thornsJab'
  /** Gained Block: a shield shimmer on `side`'s panel. */
  | 'shieldUp'
  /** `side`'s Block was broken (by hits, or removed by the enemy's card when `from` is set). */
  | 'shieldBreak'
  /** Block lost to the pulse (small). */
  | 'blockDecay'
  | 'heal'
  /** "Lose N health" from the side's own card. */
  | 'selfHarm'
  /** Poison applied to `side` by `from`'s card. */
  | 'poisonSplash'
  /** Poison damage at a pulse. */
  | 'poisonTick'
  | 'energyGain'
  /** `side` lost energy to `from`'s card. `amount` in units. */
  | 'energyDrain'
  | 'might'
  | 'thorns'
  /** `side` became Primed. */
  | 'primed'
  /** A Link triggered: a chain link forms between slot-1 and `slot`; `extra` is the new Chain. */
  | 'link'
  /** Chain dropped from `extra` to 0 (a failed Link or a fizzle). */
  | 'chainBreak'
  /** Screen or panel shake: `side` is the panel shaken; `label` 'screen' shakes the whole screen. */
  | 'shake'
  /** The row winds back across its reload window. */
  | 'reloadSweep'
  /** The row starts a new pass: a ripple across the tiles. */
  | 'rowReset'
  | 'overtimeStart'
  /** An Overtime pulse hurting `side`. */
  | 'overtimeTick'
  /** The finishing blow landed on `side` (the loser). */
  | 'knockout'
  /** The result banner; `side` is the winner (`label` says 'draw' when nobody won). */
  | 'banner';

export interface Cue {
  kind: CueKind;
  /** The side the cue lands on (the target; for tile cues, the row). */
  side: SideId;
  /** The side it comes from (the attacker, the card's owner), or null. */
  from: SideId | null;
  /** The source tile on `from`'s row (or on `side`'s row for tile cues), or null. */
  slot: number | null;
  /** First fight ms the cue is drawn. */
  start: number;
  /** Fight ms it lasts. */
  dur: number;
  /** Fight ms it lands (a strike's impact; otherwise its start). */
  impact: number;
  /** The amount the event reports (damage to health, Block gained, Poison applied…). */
  amount: number;
  /** A second amount: Block that absorbed a hit, the Chain reached or broken, a volley's size. */
  extra: number;
  /** Intensity 0..1 (a hit relative to the target's maximum health, the Chain reached…). */
  mag: number;
  tone: FxTone;
  /** Allowed a bright flash (rate-limited over the whole screen: at most three in any second of real time, at 1× or 2×; see flashAt). */
  flash: boolean;
  /** Short text the cue may show ("Opener", "×2", "screen", …). */
  label: string;
  /** Hit number in a volley (0-based), or another small index. */
  index: number;
  /** A stable number for any per-cue variation (particle angles). */
  seed: number;
  /** The first event this cue describes. */
  eventIndex: number;
}

// ----- timing (fight ms, so they scale with playback speed) -----

/** How long a strike takes from the card to the health bar. */
export const TRAVEL_MS = 160;
/** Gap between the hits of one volley. */
export const VOLLEY_GAP_MS = 80;
/** Hits drawn per volley; the rest fold into the last one. */
export const MAX_VOLLEY = 8;
/** How long an impact (sparks, number) lasts after it lands. */
export const IMPACT_MS = 650;
/**
 * At least this long (fight ms) between any two bright flashes anywhere on the screen. At 2× that is
 * 350 ms of real time, so no one-second window holds more than three (the finale's slow-motion only
 * spreads them further apart).
 */
export const FLASH_GAP_MS = 700;
/** Share of a link cue's life at which its two rings lock together (and its flash, if any, fires). */
export const LINK_LOCK = 0.22;
/** At least this long between two shakes of the same panel, and of the screen. */
export const SHAKE_GAP_MS = 450;
export const SCREEN_SHAKE_GAP_MS = 1200;
/** A hit taking at least this share of maximum health shakes the panel; the larger one the screen. */
export const PANEL_SHAKE_AT = 0.08;
export const SCREEN_SHAKE_AT = 0.22;
/** The finishing moment after the fight's last millisecond (slow-motion, hit-stop, banner). */
export const FINALE_MS = 2900;
/** Clock rate while the finishing blow travels, and during the hit-stop just after it lands. */
export const SLOWMO_RATE = 0.3;
export const HITSTOP_MS = 50;
export const HITSTOP_RATE = 0.2;
/** When the banner comes in and goes, after the finishing blow lands. */
export const BANNER_AT = 650;
export const BANNER_MS = 2000;
/** Health trail: how long the lost segment holds before it catches up, and how long it takes. */
export const TRAIL_HOLD_MS = 380;
export const TRAIL_CATCH_MS = 420;

/**
 * Every event kind the simulation can emit, with whether the effects layer draws it ('cue') or
 * deliberately leaves it to the plain display ('ignored', with the reason in a comment). A new
 * kind fails to type-check here until it is decided.
 */
export const EVENT_HANDLING: Record<BattleEvent['kind'], 'cue' | 'ignored'> = {
  play: 'cue',
  reload: 'cue',
  blockDecay: 'cue',
  poisonTick: 'cue',
  overtime: 'cue',
  chain: 'cue',
  gainBlock: 'cue',
  gainEnergy: 'cue',
  gainMight: 'cue',
  gainThorns: 'cue',
  heal: 'cue',
  loseHealth: 'cue',
  primed: 'cue',
  poisoned: 'cue',
  energyDrained: 'cue',
  blockRemoved: 'cue',
  hit: 'cue',
  thorns: 'cue',
  defeated: 'cue',
};

export interface FxPlan {
  /** The fight's end, how it ended and who won (from the simulation). */
  endMs: number;
  endReason: BattleResult['endReason'];
  winner: BattleResult['winner'];
  /** Every cue, sorted by start. */
  cues: Cue[];
  /** The longest cue, so a renderer can find the cues live at t from a sorted list. */
  maxDur: number;
  /**
   * Fight ms the finishing blow lands: the landing of the cue that brought the loser to 0 health
   * (whatever its kind), the later one when both fall; null without a knockout (a time-limit end).
   */
  koImpact: number | null;
  /** Where the effects clock stops: the end of the finale, after which no cue is live. */
  finaleEnd: number;
  /**
   * Each time a side was Primed and then used it up, per the event log: Primed from event `from`
   * until event `until` (the primed:false event), consumed by the play at `slot` on pass `pass`.
   * `shownFrom` is when its tile takes the charge: once Primed and once that slot's earlier plays
   * (a fizzle of the same card on an earlier pass) are behind it. Primed never used before the
   * fight ended has no entry.
   */
  primed: Record<SideId, { from: number; until: number; shownFrom: number; slot: number; pass: number; playIndex: number }[]>;
  /** Links per side in event order, for the chain drawn on each row (linkedSlotsAt). */
  links: Record<SideId, { eventIndex: number; slot: number; pass: number; chain: number }[]>;
  /** Event indices at which each side's Chain went back to 0. */
  chainResets: Record<SideId, number[]>;
  /** Health lost per side, in time order, for the trailing segment (healthTrail). */
  drops: Record<SideId, { t: number; before: number; after: number }[]>;
  /** Health gained per side, for the heal glow. */
  gains: Record<SideId, { t: number; before: number; after: number }[]>;
}

const other = (s: SideId): SideId => (s === 'a' ? 'b' : 'a');

/** A stable small hash for per-cue variation. */
function seedOf(i: number, k: number): number {
  let x = (i * 2654435761 + k * 40503) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 2246822519) >>> 0;
  x ^= x >>> 13;
  return x >>> 0;
}

/** A hit's intensity: damage to health relative to the target's maximum, eased so small hits still read. */
export function hitMagnitude(healthDamage: number, maxHealth: number): number {
  if (healthDamage <= 0 || maxHealth <= 0) return 0;
  return Math.min(1, Math.sqrt(healthDamage / maxHealth / 0.5));
}

/** Font size (px) of a damage number: 15 for a scratch, up to 44 for half the target's health or more. */
export function numberSize(amount: number, maxHealth: number): number {
  if (amount <= 0) return 14;
  return Math.round(15 + 29 * hitMagnitude(amount, maxHealth));
}

/** Chain intensity: grows with each link and is full at Chain 6. */
export function chainMagnitude(chain: number): number {
  return Math.max(0, Math.min(1, chain / 6));
}

interface PlayInfo {
  slot: number;
  pass: number;
  /** The colour of what it did (an Echo takes the colour of the card it repeated). */
  type: CardType;
  fizzled: boolean;
}

/**
 * Turn the event log into cues. `mode` 'reduced' leaves out what moves the screen (shakes,
 * flashes, travel); 'off' gives no cues at all.
 */
export function planEffects(result: BattleResult, opts: { content?: Content; mode?: FxMode } = {}): FxPlan {
  const mode = opts.mode ?? 'full';
  const calm = mode === 'reduced';
  const events = result.events;
  const maxHealth: Record<SideId, number> = { a: result.input.a.maxHealth, b: result.input.b.maxHealth };
  const deckTypes: Record<SideId, CardType[]> = {
    a: result.input.a.deck.map((e) => resolveCard(e, opts.content).type),
    b: result.input.b.deck.map((e) => resolveCard(e, opts.content).type),
  };
  const conds: Record<SideId, (Condition | null)[]> = {
    a: result.input.a.deck.map((e) => resolveCard(e, opts.content).conditional?.condition ?? null),
    b: result.input.b.deck.map((e) => resolveCard(e, opts.content).conditional?.condition ?? null),
  };
  const endMs = result.endMs;
  const plan: FxPlan = {
    endMs,
    endReason: result.endReason,
    winner: result.winner,
    cues: [],
    maxDur: 0,
    koImpact: null,
    finaleEnd: endMs,
    primed: { a: [], b: [] },
    links: { a: [], b: [] },
    chainResets: { a: [], b: [] },
    drops: { a: [], b: [] },
    gains: { a: [], b: [] },
  };
  // Health and Chain bookkeeping runs in every mode (the static displays use it).
  const health: Record<SideId, number> = { a: result.initial.a.health, b: result.initial.b.health };
  const chain: Record<SideId, number> = { a: result.initial.a.chain, b: result.initial.b.chain };
  const lastPlay: Record<SideId, (PlayInfo & { playIndex: number; prevSameSlot: number }) | null> = { a: null, b: null };
  const primedSince: Record<SideId, number | null> = { a: null, b: null };
  /** The event index of each slot's latest play, per side. */
  const slotPlayedAt: Record<SideId, Map<number, number>> = { a: new Map(), b: new Map() };
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    if (e.kind === 'play') {
      lastPlay[e.side] = { slot: e.slot, pass: e.pass, type: deckTypes[e.side][e.slot]!, fizzled: e.fizzled, playIndex: e.playIndex, prevSameSlot: slotPlayedAt[e.side].get(e.slot) ?? -1 };
      slotPlayedAt[e.side].set(e.slot, i);
    }
    if (e.kind === 'primed') {
      if (e.primed) primedSince[e.side] ??= i;
      else {
        // Used up by the play that resolves with the doubling (the side's play at this millisecond).
        const p = lastPlay[e.side];
        const from = primedSince[e.side];
        if (p && from !== null) plan.primed[e.side].push({ from, until: i, shownFrom: Math.max(from, p.prevSameSlot), slot: p.slot, pass: p.pass, playIndex: p.playIndex });
        primedSince[e.side] = null;
      }
    }
    const h = e.after.health;
    if (h < health[e.side]) plan.drops[e.side].push({ t: e.t, before: health[e.side], after: h });
    else if (h > health[e.side]) plan.gains[e.side].push({ t: e.t, before: health[e.side], after: h });
    health[e.side] = h;
    if (e.kind === 'chain') {
      if (e.reason === 'link' && lastPlay[e.side]) {
        plan.links[e.side].push({ eventIndex: i, slot: lastPlay[e.side]!.slot, pass: lastPlay[e.side]!.pass, chain: e.chain });
      } else if (e.chain === 0) {
        plan.chainResets[e.side].push(i);
      }
      chain[e.side] = e.chain;
    }
  }
  if (mode === 'off') return plan;

  const cues = plan.cues;
  const lastShake: Record<SideId, number> = { a: -Infinity, b: -Infinity };
  let lastScreenShake = -Infinity;
  let overtimeStarted = false;
  const prevChain: Record<SideId, number> = { a: result.initial.a.chain, b: result.initial.b.chain };
  const add = (c: Omit<Cue, 'seed' | 'impact' | 'from' | 'slot' | 'extra' | 'mag' | 'flash' | 'label' | 'index'> & Partial<Cue>): Cue => {
    const cue: Cue = {
      from: null,
      slot: null,
      extra: 0,
      mag: 0,
      flash: false,
      label: '',
      index: 0,
      impact: c.start,
      seed: seedOf(c.eventIndex, cues.length),
      ...c,
    };
    cues.push(cue);
    return cue;
  };
  // Flashes are only candidates here; selectFlashes keeps those the screen-wide limit allows.
  const flashOk = !calm;
  /** When each event is shown landing (the cue that describes it), for timing the knockout. */
  const landAt: number[] = [];
  const land = (indices: readonly number[], at: number): void => {
    for (const k of indices) landAt[k] = at;
  };

  // Walk one millisecond at a time: events at the same ms are coalesced into one cue per side and kind.
  let i = 0;
  while (i < events.length) {
    const t = events[i]!.t;
    let j = i;
    while (j < events.length && events[j]!.t === t) j++;
    const plays: Partial<Record<SideId, { info: PlayInfo; index: number; primedUsed: boolean }>> = {};
    const sums = new Map<string, { kind: CueKind; side: SideId; from: SideId | null; amount: number; eventIndex: number; indices: number[] }>();
    const sum = (kind: CueKind, side: SideId, from: SideId | null, amount: number, eventIndex: number): void => {
      const key = `${kind}:${side}`;
      const s = sums.get(key);
      if (s) {
        s.amount += amount;
        s.indices.push(eventIndex);
      } else sums.set(key, { kind, side, from, amount, eventIndex, indices: [eventIndex] });
    };
    const hits: Record<SideId, { e: Extract<BattleEvent, { kind: 'hit' }>; k: number }[]> = { a: [], b: [] };
    const thorns: Record<SideId, { amount: number; blocked: number; damage: number; index: number; indices: number[] } | null> = { a: null, b: null };
    let defeated: SideId[] = [];

    for (let k = i; k < j; k++) {
      const e = events[k]!;
      switch (e.kind) {
        case 'play': {
          let type = deckTypes[e.side][e.slot]!;
          if (e.echo) type = resolveCard(playedEntry(e.echo), opts.content).type;
          const info: PlayInfo = { slot: e.slot, pass: e.pass, type, fizzled: e.fizzled };
          plays[e.side] = { info, index: k, primedUsed: false };
          if (e.fizzled) {
            add({ kind: 'fizzle', side: e.side, slot: e.slot, start: t, dur: 620, amount: 0, tone: 'neutral', eventIndex: k, flash: false });
          } else {
            add({ kind: 'fire', side: e.side, slot: e.slot, start: t, dur: 520, amount: 0, tone: type, eventIndex: k, flash: flashOk });
            if (e.energySpent > 0) {
              add({ kind: 'cost', side: e.side, slot: e.slot, start: t, dur: 420, amount: Math.round(e.energySpent / 1000), tone: 'energy', eventIndex: k });
            }
            const cond = conds[e.side][e.slot];
            if (e.conditionMet && cond && cond.kind !== 'link' && !e.echo) {
              add({ kind: 'badge', side: e.side, slot: e.slot, start: t, dur: 1100, amount: 0, tone: type, eventIndex: k, label: badgeLabel(cond) });
            }
          }
          break;
        }
        case 'hit':
          hits[e.side].push({ e, k });
          break;
        case 'thorns': {
          const th = thorns[e.side] ?? { amount: 0, blocked: 0, damage: 0, index: k, indices: [] };
          th.amount += e.amount;
          th.blocked += e.blocked;
          th.damage += e.healthDamage;
          th.indices.push(k);
          thorns[e.side] = th;
          break;
        }
        case 'primed':
          if (e.primed) sum('primed', e.side, null, 1, k);
          else if (plays[e.side]) plays[e.side]!.primedUsed = true;
          break;
        case 'gainBlock':
          sum('shieldUp', e.side, null, e.amount, k);
          break;
        case 'blockRemoved':
          sum('shieldBreak', e.side, e.source, e.amount, k);
          break;
        case 'blockDecay':
          sum('blockDecay', e.side, null, e.amount, k);
          break;
        case 'heal':
          sum('heal', e.side, null, e.amount, k);
          break;
        case 'loseHealth':
          sum('selfHarm', e.side, null, e.amount, k);
          break;
        case 'poisoned':
          sum('poisonSplash', e.side, e.source, e.amount, k);
          break;
        case 'poisonTick':
          sum('poisonTick', e.side, null, e.damage, k);
          break;
        case 'gainEnergy':
          sum('energyGain', e.side, null, e.amount, k);
          break;
        case 'energyDrained':
          sum('energyDrain', e.side, e.source, e.amount, k);
          break;
        case 'gainMight':
          sum('might', e.side, null, e.amount, k);
          break;
        case 'gainThorns':
          sum('thorns', e.side, null, e.amount, k);
          break;
        case 'chain': {
          const before = prevChain[e.side];
          prevChain[e.side] = e.chain;
          if (e.reason === 'link') {
            const p = plays[e.side]?.info;
            add({
              kind: 'link',
              side: e.side,
              slot: p ? p.slot : null,
              start: t,
              dur: 900 + 60 * Math.min(6, e.chain),
              amount: e.chain,
              extra: e.chain,
              mag: chainMagnitude(e.chain),
              tone: 'chain',
              eventIndex: k,
              flash: flashOk,
            });
          } else if (e.chain === 0 && before > 0 && e.reason !== 'reload') {
            const p = plays[e.side]?.info;
            add({ kind: 'chainBreak', side: e.side, slot: p ? p.slot : null, start: t, dur: 800, amount: before, extra: before, mag: chainMagnitude(before), tone: 'chain', eventIndex: k });
          }
          break;
        }
        case 'reload': {
          add({ kind: 'reloadSweep', side: e.side, start: t, dur: Math.max(1, e.endMs - t), amount: 0, tone: 'neutral', eventIndex: k, index: e.pass });
          if (e.endMs <= result.endMs) add({ kind: 'rowReset', side: e.side, start: e.endMs, dur: 520, amount: 0, tone: 'neutral', eventIndex: k, index: e.pass + 1 });
          break;
        }
        case 'overtime':
          if (!overtimeStarted) {
            overtimeStarted = true;
            add({ kind: 'overtimeStart', side: 'a', start: t, dur: 1600, amount: e.damage, tone: 'overtime', eventIndex: k, flash: flashOk });
          }
          sum('overtimeTick', e.side, null, e.damage, k);
          break;
        case 'defeated':
          defeated.push(e.side);
          break;
        default: {
          const never: never = e;
          void never;
        }
      }
    }

    // Hits: one volley per attacking side, impacts staggered so a multi-hit card lands as a burst.
    for (const target of ['a', 'b'] as const) {
      const list = hits[target];
      if (!list.length) continue;
      const src = other(target);
      const play = plays[src];
      const charged = !!play?.primedUsed;
      const n = Math.min(list.length, MAX_VOLLEY);
      let totalDamage = 0;
      let blockBefore = -1;
      for (let h = 0; h < n; h++) {
        // The last drawn hit carries any hits beyond the cap.
        const group = h === n - 1 ? list.slice(h) : [list[h]!];
        const healthDamage = group.reduce((s, x) => s + x.e.healthDamage, 0);
        const blocked = group.reduce((s, x) => s + x.e.blocked, 0);
        totalDamage += healthDamage;
        const impact = t + (calm ? 0 : TRAVEL_MS + h * VOLLEY_GAP_MS);
        land(
          group.map((x) => x.k),
          impact,
        );
        add({
          kind: 'strike',
          side: target,
          from: src,
          slot: play ? play.info.slot : null,
          start: t + (calm ? 0 : h * VOLLEY_GAP_MS),
          impact,
          dur: (impact - t - (calm ? 0 : h * VOLLEY_GAP_MS)) + IMPACT_MS,
          amount: healthDamage,
          extra: blocked,
          mag: hitMagnitude(healthDamage, maxHealth[target]),
          tone: play ? play.info.type : 'attack',
          eventIndex: group[0]!.k,
          index: h,
          label: charged ? '×2' : group.length > 1 ? `×${group.length}` : '',
        });
        if (blocked > 0 && group[group.length - 1]!.e.after.block === 0) blockBefore = h;
      }
      if (blockBefore >= 0) {
        const impact = t + (calm ? 0 : TRAVEL_MS + blockBefore * VOLLEY_GAP_MS);
        add({ kind: 'shieldBreak', side: target, start: impact, dur: 700, amount: 0, tone: 'block', eventIndex: list[0]!.k, label: 'broken' });
      }
      const frac = totalDamage / maxHealth[target];
      const landed = t + (calm ? 0 : TRAVEL_MS + (n - 1) * VOLLEY_GAP_MS);
      if (!calm && frac >= PANEL_SHAKE_AT && landed - lastShake[target] >= SHAKE_GAP_MS) {
        lastShake[target] = landed;
        const big = frac >= SCREEN_SHAKE_AT && landed - lastScreenShake >= SCREEN_SHAKE_GAP_MS;
        if (big) lastScreenShake = landed;
        add({
          kind: 'shake',
          side: target,
          start: t + TRAVEL_MS,
          dur: 260 + (n - 1) * VOLLEY_GAP_MS,
          amount: totalDamage,
          mag: Math.min(1, frac / 0.4),
          tone: 'health',
          eventIndex: list[0]!.k,
          label: big ? 'screen' : 'panel',
          flash: flashOk,
        });
      }
    }
    for (const side of ['a', 'b'] as const) {
      const th = thorns[side];
      if (!th) continue;
      const start = t + (calm ? 0 : TRAVEL_MS);
      land(th.indices, start + (calm ? 0 : 140));
      add({
        kind: 'thornsJab',
        side,
        from: other(side),
        start,
        impact: start + (calm ? 0 : 140),
        dur: (calm ? 0 : 140) + IMPACT_MS,
        amount: th.damage,
        extra: th.blocked,
        mag: hitMagnitude(th.damage, maxHealth[side]),
        tone: 'thorns',
        eventIndex: th.index,
      });
    }
    for (const s of sums.values()) {
      // Nothing happened (e.g. removing Block from a side with none): nothing to show.
      if (s.amount <= 0) continue;
      // Pulse effects (Block decay, Poison, Overtime) come from no card, even when one is played at the same millisecond.
      const pulse = s.kind === 'blockDecay' || s.kind === 'poisonTick' || s.kind === 'overtimeTick';
      const play = pulse ? undefined : s.from ? plays[s.from] : plays[s.side];
      const slot = play ? play.info.slot : null;
      // Health lost this way lands when its cue starts.
      land(s.indices, t);
      const base = { side: s.side, from: s.from, slot, amount: s.amount, eventIndex: s.eventIndex };
      switch (s.kind) {
        case 'shieldUp':
          add({ ...base, kind: 'shieldUp', start: t, dur: 760, tone: 'block', mag: Math.min(1, s.amount / 20) });
          break;
        case 'shieldBreak': {
          // Removed by the enemy's card: it travels from that card first.
          const travel = calm ? 0 : TRAVEL_MS;
          add({ ...base, kind: 'shieldBreak', start: t, impact: t + travel, dur: travel + 700, tone: 'block', label: 'removed' });
          break;
        }
        case 'blockDecay':
          add({ ...base, kind: 'blockDecay', start: t, dur: 500, tone: 'block' });
          break;
        case 'heal':
          add({ ...base, kind: 'heal', start: t, dur: 900, tone: 'heal', mag: hitMagnitude(s.amount, maxHealth[s.side]) });
          break;
        case 'selfHarm':
          add({ ...base, kind: 'selfHarm', start: t, dur: 700, tone: 'health', mag: hitMagnitude(s.amount, maxHealth[s.side]) });
          break;
        case 'poisonSplash': {
          const travel = calm ? 0 : TRAVEL_MS + 40;
          add({ ...base, kind: 'poisonSplash', start: t, impact: t + travel, dur: travel + 760, tone: 'poison', mag: Math.min(1, s.amount / 8) });
          break;
        }
        case 'poisonTick':
          add({ ...base, kind: 'poisonTick', slot: null, start: t, dur: 760, tone: 'poison', mag: hitMagnitude(s.amount, maxHealth[s.side]) });
          break;
        case 'energyGain': {
          const travel = calm || slot === null ? 0 : 220;
          add({ ...base, kind: 'energyGain', start: t, impact: t + travel, dur: travel + 560, tone: 'energy', mag: Math.min(1, s.amount / 4000) });
          break;
        }
        case 'energyDrain': {
          const travel = calm ? 0 : 260;
          add({ ...base, kind: 'energyDrain', start: t, impact: t + travel, dur: travel + 520, tone: 'energy', mag: Math.min(1, s.amount / 3000) });
          break;
        }
        case 'might':
          add({ ...base, kind: 'might', start: t, dur: 900, tone: 'might', mag: Math.min(1, s.amount / 4) });
          break;
        case 'thorns':
          add({ ...base, kind: 'thorns', start: t, dur: 900, tone: 'thorns', mag: Math.min(1, s.amount / 4) });
          break;
        case 'primed':
          add({ ...base, kind: 'primed', start: t, dur: 900, tone: 'primed' });
          break;
        case 'overtimeTick':
          // Its flash is the red pulse at the screen's edges (one per pulse, for both sides).
          add({ ...base, kind: 'overtimeTick', start: t, dur: 700, tone: 'overtime', mag: hitMagnitude(s.amount, maxHealth[s.side]), flash: flashOk && s.side === 'a' });
          break;
        default:
          break;
      }
    }

    if (j >= events.length && result.endReason === 'knockout' && defeated.length) {
      // The finish lands with the cue that brought the loser to 0 (a strike, Thorns, a Poison or
      // Overtime pulse, the loser's own card), the later one when both fall; then the banner.
      let ko = t;
      for (const loser of defeated) {
        let hp = k0Health(loser);
        let killer = -1;
        for (let k = i; k < j; k++) {
          const e = events[k]!;
          if (e.side !== loser) continue;
          if (hp > 0 && e.after.health <= 0) killer = k;
          hp = e.after.health;
        }
        if (killer >= 0) ko = Math.max(ko, landAt[killer] ?? t);
      }
      plan.koImpact = ko;
      defeated.forEach((loser, n) => {
        // One full-screen flash for the finish, even when both fall.
        add({ kind: 'knockout', side: loser, start: ko, dur: 1500, amount: 0, tone: 'health', eventIndex: j - 1, mag: 1, flash: flashOk && n === 0, label: defeated.length > 1 ? 'both' : '' });
      });
      if (!calm) add({ kind: 'shake', side: defeated[0]!, start: ko, dur: 420, amount: 0, mag: 1, tone: 'health', eventIndex: j - 1, label: 'screen' });
    }
    defeated = [];
    i = j;
  }

  // The rows' continuing play does not outlive the fight: a reload sweep stops at the end, and a
  // reload or new pass that would begin at or after the end does not begin. Everything else that
  // happened before the end plays out in full into the finale (its travel, impact and number), as
  // do the last millisecond, the knockout and the banner.
  for (let k = cues.length - 1; k >= 0; k--) {
    const c = cues[k]!;
    if (!ROW_PLAY.has(c.kind)) continue;
    if (c.start >= endMs) cues.splice(k, 1);
    else c.dur = Math.min(c.dur, endMs - c.start);
  }

  // The banner, for a knockout or the time limit.
  const bannerAt = (plan.koImpact ?? result.endMs) + (plan.koImpact !== null ? BANNER_AT : 150);
  add({
    kind: 'banner',
    side: result.winner === 'b' ? 'b' : 'a',
    start: bannerAt,
    dur: BANNER_MS,
    amount: 0,
    tone: result.winner === 'a' ? 'chain' : result.winner === 'b' ? 'health' : 'neutral',
    eventIndex: events.length - 1,
    label: result.winner === 'draw' ? 'draw' : result.winner,
  });
  // The effects clock stops once every cue is over, so nothing is left live (or drawn) at the end.
  plan.finaleEnd = cues.reduce((m, c) => Math.max(m, c.start + c.dur), bannerAt + BANNER_MS);

  cues.sort((x, y) => x.start - y.start || x.eventIndex - y.eventIndex);
  plan.maxDur = cues.reduce((m, c) => Math.max(m, c.dur), 0);
  selectFlashes(cues);
  return plan;

  /** A side's health just before the first event at the current millisecond. */
  function k0Health(side: SideId): number {
    let hp = result.initial[side].health;
    for (let k = 0; k < i; k++) if (events[k]!.side === side) hp = events[k]!.after.health;
    return hp;
  }
}

/** Cues of a row's continuing play (reloading, starting the next pass): they stop when the fight ends. */
export const ROW_PLAY: ReadonlySet<CueKind> = new Set<CueKind>(['reloadSweep', 'rowReset']);

/** When a cue's bright flash goes off: at its start, except a link's, when its rings lock. */
export function flashAt(c: Cue): number {
  return c.kind === 'link' ? c.start + LINK_LOCK * c.dur : c.start;
}

/**
 * Keep the flash candidates that the whole screen's limit allows: any two at least FLASH_GAP_MS
 * apart, so at most three go off in any second of real time even at 2×. The knockout comes
 * first, then the start of Overtime, then the rest in time order.
 */
function selectFlashes(cues: Cue[]): void {
  const rank = (c: Cue): number => (c.kind === 'knockout' ? 0 : c.kind === 'overtimeStart' ? 1 : 2);
  const candidates = cues.filter((c) => c.flash).sort((x, y) => rank(x) - rank(y) || flashAt(x) - flashAt(y) || x.eventIndex - y.eventIndex);
  const kept: number[] = [];
  for (const c of candidates) {
    const at = flashAt(c);
    if (kept.some((k) => Math.abs(k - at) < FLASH_GAP_MS)) c.flash = false;
    else kept.push(at);
  }
}

/** The result banner's words: the outcome, and how the fight ended (a knockout or the time limit). */
export function bannerText(winner: BattleResult['winner'], endReason: BattleResult['endReason'], bothDown = false): { word: string; sub: string; tone: 'win' | 'loss' | 'draw' } {
  const word = winner === 'draw' ? 'Draw' : winner === 'a' ? 'Victory' : 'Defeat';
  const tone = winner === 'draw' ? 'draw' : winner === 'a' ? 'win' : 'loss';
  let sub: string;
  if (endReason === 'safetyStop') {
    sub = winner === 'draw' ? 'Time ran out with health level' : winner === 'a' ? 'Time ran out, and you had more health' : 'Time ran out, and the enemy had more health';
  } else if (bothDown) {
    sub = winner === 'draw' ? 'Nobody is left standing' : winner === 'a' ? 'Both fell, and you had more health left' : 'Both fell, and the enemy had more health left';
  } else {
    sub = winner === 'draw' ? 'Nobody is left standing' : winner === 'a' ? 'The enemy is down' : 'You are down';
  }
  return { word, sub, tone };
}

function badgeLabel(c: Condition): string {
  switch (c.kind) {
    case 'opener':
      return 'Opener';
    case 'closer':
      return 'Closer';
    case 'hasBlock':
      return 'Block bonus';
    case 'enemyPoisoned':
      return 'Poison bonus';
    case 'energyAtLeast':
      return `${c.amount}+ energy`;
    case 'link':
      return 'Link';
    case 'bloodied':
      return 'Bloodied';
  }
}

/** Index of the first cue that could still be live at `t` (cues are sorted by start; none lasts over maxDur). */
export function firstLiveIndex(plan: FxPlan, t: number): number {
  const from = t - plan.maxDur;
  let lo = 0;
  let hi = plan.cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (plan.cues[mid]!.start < from) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The cues live at fight time `t`: start <= t < start + dur. */
export function liveCues(plan: FxPlan, t: number): Cue[] {
  const out: Cue[] = [];
  for (let k = firstLiveIndex(plan, t); k < plan.cues.length; k++) {
    const c = plan.cues[k]!;
    if (c.start > t) break;
    if (t < c.start + c.dur) out.push(c);
  }
  return out;
}

/** The deck slots joined by a link on `side`'s row once `eventCount` events have happened (since its Chain last reset). */
export function linkedSlotsAt(plan: FxPlan, side: SideId, eventCount: number): { slot: number; chain: number }[] {
  const resets = plan.chainResets[side];
  let since = -1;
  for (const r of resets) if (r < eventCount) since = r;
  return plan.links[side].filter((l) => l.eventIndex > since && l.eventIndex < eventCount).map((l) => ({ slot: l.slot, chain: l.chain }));
}

const easeOut = (x: number): number => 1 - (1 - x) * (1 - x) * (1 - x);

/**
 * The health shown by the trailing "lost" segment at time t: it holds where health was, then
 * catches up with `current` (never below it). Pure, so a jump in time shows the right trail.
 * `calm` (reduced motion): the segment stays put for the same time, then goes, without sliding.
 */
export function healthTrail(drops: readonly { t: number; before: number; after: number }[], t: number, current: number, calm = false): number {
  let v = current;
  for (let k = drops.length - 1; k >= 0; k--) {
    const d = drops[k]!;
    if (d.t > t) continue;
    const age = t - d.t;
    if (age >= TRAIL_HOLD_MS + TRAIL_CATCH_MS) break;
    const keep = age < TRAIL_HOLD_MS || calm ? 1 : 1 - easeOut((age - TRAIL_HOLD_MS) / TRAIL_CATCH_MS);
    v = Math.max(v, d.after + (d.before - d.after) * keep);
  }
  return v;
}

/** The recently healed span at time t ({ from, to, alpha }), or null: a glow that fades over the heal. */
export function healGlow(gains: readonly { t: number; before: number; after: number }[], t: number): { from: number; to: number; alpha: number } | null {
  for (let k = gains.length - 1; k >= 0; k--) {
    const g = gains[k]!;
    if (g.t > t) continue;
    const age = t - g.t;
    if (age >= 900) return null;
    return { from: g.before, to: g.after, alpha: 1 - age / 900 };
  }
  return null;
}

/** The effects clock's rate at fight time `ft` (before playback speed): slow-motion as the finishing blow travels, then a hit-stop. */
export function clockRate(plan: FxPlan, endMs: number, ft: number, mode: FxMode): number {
  if (mode !== 'full' || plan.koImpact === null) return 1;
  if (ft >= endMs && ft < plan.koImpact) return SLOWMO_RATE;
  if (ft >= plan.koImpact && ft < plan.koImpact + HITSTOP_MS) return HITSTOP_RATE;
  return 1;
}

/**
 * Advance the effects clock by `realMs` of wall time at `speed` (1 or 2). The fight's own clock is
 * min(ft, endMs): slow-motion and the hit-stop only stretch the finale after the outcome.
 */
export function advanceClock(plan: FxPlan, endMs: number, ft: number, realMs: number, speed: number, mode: FxMode): number {
  const stop = mode === 'off' ? endMs : plan.finaleEnd;
  let left = Math.max(0, realMs);
  let at = ft;
  for (let guard = 0; guard < 8 && left > 0 && at < stop; guard++) {
    const rate = clockRate(plan, endMs, at, mode) * speed;
    // The next point where the rate changes.
    const marks = [endMs, plan.koImpact ?? Infinity, (plan.koImpact ?? Infinity) + HITSTOP_MS, stop].filter((m) => m > at);
    const next = Math.min(...marks);
    const need = (next - at) / rate;
    if (need >= left) {
      at += left * rate;
      left = 0;
    } else {
      at = next;
      left -= need;
    }
  }
  return Math.min(at, stop);
}

/** Where a cue is at fight time t: 0 at its start, 1 at its end. */
export function progress(c: Cue, t: number): number {
  return c.dur <= 0 ? 1 : Math.max(0, Math.min(1, (t - c.start) / c.dur));
}

/**
 * The tile that carries the Primed charge on `side`'s row once `eventCount` events have happened:
 * the slot of the play that the simulation used Primed on, while the side is Primed; null when it
 * is not, or when the Primed is never used before the fight ends.
 */
export function chargedSlotAt(plan: FxPlan, side: SideId, eventCount: number): number | null {
  for (const p of plan.primed[side]) if (p.shownFrom < eventCount && eventCount <= p.until) return p.slot;
  return null;
}

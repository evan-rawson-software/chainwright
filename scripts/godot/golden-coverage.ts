// What the goldens exercise (Stage 9 review, M4): make-golden.ts feeds every battle it records and
// every event choice it takes into a Coverage, and fails when some card, upgrade, enemy, event
// choice, effect op, value reference or condition kind in the content was never exercised. A rule
// the goldens never reach is a rule the port could get wrong unnoticed.
import { resolveCard } from '../../src/sim/deck';
import type { Content } from '../../src/sim/types';
import type { CardDef, Op } from '../../src/sim/types';
import { eventsOf } from '../../src/run/events';

interface PlayLike {
  kind: string;
  cardId: string;
  instance?: unknown;
  fizzled: boolean;
  conditionMet: boolean | null;
}

export class Coverage {
  readonly played = new Set<string>();
  readonly playedUpgraded = new Set<string>();
  readonly enemies = new Set<string>();
  readonly choices = new Set<string>();
  readonly ops = new Set<string>();
  readonly refs = new Set<string>();
  readonly condMet = new Set<string>();
  readonly condFailed = new Set<string>();
  battles = 0;

  constructor(private readonly content: Content) {}

  /** A battle fought against this enemy (by id). */
  enemy(id: string): void {
    this.enemies.add(id);
  }

  /** An event choice taken (accepted by the rules). */
  choice(eventId: string, index: number): void {
    this.choices.add(`${eventId} #${index}`);
  }

  /** Every battle result (or engine result) found anywhere in `v`. */
  walk(v: unknown, depth = 0): void {
    if (depth > 8 || v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      for (const x of v) this.walk(x, depth + 1);
      return;
    }
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.events) && 'winner' in o) {
      this.battles++;
      for (const e of o.events as PlayLike[]) if (e && e.kind === 'play') this.play(e);
      return;
    }
    for (const x of Object.values(o)) this.walk(x, depth + 1);
  }

  private play(e: PlayLike): void {
    if (e.fizzled) return;
    let card: CardDef;
    try {
      card = resolveCard((e.instance ?? e.cardId) as never, this.content);
    } catch {
      return;
    }
    this.played.add(card.id);
    if ((card as { upgraded?: boolean }).upgraded) this.playedUpgraded.add(card.id);
    const run = (ops: readonly Op[]): void => {
      for (const op of ops) {
        this.ops.add(op.op);
        const amount = (op as { amount?: unknown }).amount;
        if (amount && typeof amount === 'object' && typeof (amount as { ref?: unknown }).ref === 'string') this.refs.add((amount as { ref: string }).ref);
      }
    };
    const cond = card.conditional;
    if (cond && e.conditionMet !== null) (e.conditionMet ? this.condMet : this.condFailed).add(cond.condition.kind);
    if (cond && e.conditionMet === true) {
      run(cond.effect);
      if (cond.mode === 'also') run(card.effect);
    } else run(card.effect);
  }

  /** What the content has that was never exercised (empty when everything was). */
  missing(): string[] {
    const c = this.content;
    const out: string[] = [];
    const list = (what: string, all: Iterable<string>, seen: Set<string>): void => {
      const miss = [...new Set(all)].filter((x) => !seen.has(x)).sort();
      if (miss.length > 0) out.push(`${what} (${miss.length}): ${miss.join(', ')}`);
    };
    const allOps = new Set<string>();
    const allRefs = new Set<string>();
    const allConds = new Set<string>();
    const scan = (x: unknown): void => {
      if (Array.isArray(x)) return x.forEach(scan);
      if (x && typeof x === 'object') {
        const o = x as Record<string, unknown>;
        if (typeof o.op === 'string') allOps.add(o.op);
        if (typeof o.ref === 'string') allRefs.add(o.ref);
        const cond = o.condition as { kind?: unknown } | undefined;
        if (cond && typeof cond.kind === 'string') allConds.add(cond.kind);
        Object.values(o).forEach(scan);
      }
    };
    scan(c.cards);
    list('cards never played', c.cards.map((x) => x.id), this.played);
    list('cards never played upgraded', c.cards.filter((x) => x.upgrade).map((x) => x.id), this.playedUpgraded);
    list('enemies never fought', c.enemies.map((x) => x.id), this.enemies);
    list('event choices never taken', eventsOf(c).flatMap((ev) => ev.choices.map((_, i) => `${ev.id} #${i}`)), this.choices);
    list('effect ops never executed', allOps, this.ops);
    list('value references never used', allRefs, this.refs);
    list('conditions never met', allConds, this.condMet);
    list('conditions never failed', allConds, this.condFailed);
    return out;
  }
}

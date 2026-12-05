// Shared parts of the golden generator (scripts/godot/make-golden.ts) and its run-recording worker
// (scripts/godot/record-runs.ts). The Godot runner (godot/tests/parity.gd) reads what these write.
//
// A golden file is gzipped text, one record per line. A line is tab-separated fields: the first is
// a JSON header ({ id, p: probe, a: args } for a case, { step, a: action } for a replay step), then
// name / JSON-text pairs. JSON text never holds a raw tab (JSON.stringify escapes it), so the
// expected values stay as the exact text TypeScript wrote and the runner compares text to text.
import { createWriteStream, mkdirSync, type WriteStream } from 'node:fs';
import { join } from 'node:path';
import { createGzip, type Gzip } from 'node:zlib';
import {
  bossOf,
  canUpgradeCard,
  currentDraftOffer,
  currentEnemy,
  currentEvent,
  currentFight,
  currentNode,
  currentOpponent,
  currentRival,
  currentRow,
  deckFizzles,
  fightsWon,
  nextFloorInfo,
  pendingCardChoice,
  pendingCardOffer,
  playerExtras,
  restHealAmount,
  rivalNodeCounts,
  RunError,
  selectableNodes,
  shopView,
  upgradePreview,
  upgradeableSlots,
  type RunAction,
  type RunState,
} from '../../src/run';
import { ContentError, type Content } from '../../src/sim';
import { TutorialTextError } from '../../src/tutorial';

/** An error as the runner compares it: the TypeScript class and the exact message. */
export interface ErrorOut {
  kind: string;
  message: string;
}

export function errOf(e: unknown): ErrorOut {
  if (e instanceof RunError) return { kind: 'RunError', message: e.message };
  if (e instanceof ContentError) return { kind: 'ContentError', message: e.message };
  if (e instanceof TutorialTextError) return { kind: 'TutorialTextError', message: e.message };
  if (e instanceof Error) return { kind: 'Error', message: e.message };
  return { kind: 'Error', message: String(e) };
}

/** A call's outcome: { v: value } (undefined as null) or { e: error }. */
export type Out = { v: unknown } | { e: ErrorOut };
export function call(f: () => unknown): Out {
  try {
    const v = f();
    return { v: v === undefined ? null : v };
  } catch (e) {
    return { e: errOf(e) };
  }
}

/** One gzipped golden file, written as a stream. */
export class GoldenFile {
  private gz: Gzip;
  private out: WriteStream;
  private done: Promise<void>;
  bytes = 0;
  lines = 0;
  constructor(path: string) {
    this.gz = createGzip({ level: 6 });
    this.out = createWriteStream(path);
    this.gz.pipe(this.out);
    this.done = new Promise((resolve, reject) => {
      this.out.on('finish', () => resolve());
      this.out.on('error', reject);
    });
  }
  line(fields: string[]): void {
    const text = fields.join('\t') + '\n';
    this.bytes += text.length;
    this.lines++;
    this.gz.write(text);
  }
  close(): Promise<void> {
    this.gz.end();
    return this.done;
  }
}

/**
 * A suite's cases, split into numbered files of about `chunkBytes` uncompressed (the runner holds
 * one file in memory at a time). Files are named NN-suite-KKK.jsonl.gz: the runner replays them in
 * name order, which is the order the generator ran them in.
 */
export class SuiteWriter {
  private file: GoldenFile | null = null;
  private part = 0;
  private closing: Promise<void>[] = [];
  cases = 0;
  constructor(
    private dir: string,
    private order: number,
    readonly name: string,
    private chunkBytes = 8_000_000,
  ) {
    mkdirSync(dir, { recursive: true });
  }
  private current(): GoldenFile {
    if (!this.file || this.file.bytes > this.chunkBytes) {
      if (this.file) this.closing.push(this.file.close());
      const n = String(this.order).padStart(2, '0');
      const k = String(this.part++).padStart(3, '0');
      this.file = new GoldenFile(join(this.dir, `${n}-${this.name}-${k}.jsonl.gz`));
    }
    return this.file;
  }
  /** One case: probe `p` with args `a`, and the outcome. */
  add(id: string, p: string, a: unknown, out: Out): void {
    this.cases++;
    this.current().line([JSON.stringify({ id, p, a }), 'o', JSON.stringify(out)]);
  }
  /** Several lines that must stay in one file (a replay). */
  group(lines: string[][]): void {
    this.cases++;
    const f = this.current();
    for (const l of lines) f.line(l);
  }
  async close(): Promise<void> {
    if (this.file) this.closing.push(this.file.close());
    await Promise.all(this.closing);
  }
}

// ---------------------------------------------------------------------------
// Replays: a run state after every action, as per-key JSON text
// ---------------------------------------------------------------------------

/** What the run module's queries say about a state (each one's value, or its error). */
export function views(s: RunState, content: Content): Record<string, Out> {
  const up = (() => {
    try {
      return upgradeableSlots(s);
    } catch {
      return [];
    }
  })();
  return {
    node: call(() => currentNode(s)),
    row: call(() => currentRow(s)),
    selectable: call(() => selectableNodes(s)),
    draftOffer: call(() => currentDraftOffer(s)),
    boss: call(() => bossOf(s, content)),
    nextFloor: call(() => nextFloorInfo(s, content)),
    fight: call(() => currentFight(s)),
    enemy: call(() => currentEnemy(s, content)),
    rival: call(() => currentRival(s, content)),
    opponent: call(() => currentOpponent(s, content)),
    rivalCounts: call(() => rivalNodeCounts(s)),
    restHeal: call(() => restHealAmount(s, content)),
    upgradeable: call(() => upgradeableSlots(s)),
    canUpgrade: call(() => canUpgradeCard(s)),
    preview: call(() => (up.length > 0 ? upgradePreview(s.deck[up[up.length - 1]!]!, content) : null)),
    fizzles: call(() => deckFizzles(s, content)),
    won: call(() => fightsWon(s)),
    extras: call(() => playerExtras(s, content)),
    shop: call(() => shopView(s, content)),
    event: call(() => currentEvent(s, content)),
    cardChoice: call(() => pendingCardChoice(s, content)),
    cardOffer: call(() => pendingCardOffer(s)),
  };
}

/** The state's top-level keys (those JSON keeps) and each one's JSON text. */
function keyTexts(s: RunState): Map<string, string> {
  const m = new Map<string, string>();
  for (const [k, v] of Object.entries(s)) if (v !== undefined) m.set(k, JSON.stringify(v));
  return m;
}

/**
 * Encodes a replay: the first state in full, then for each step only what changed (top-level keys,
 * the key order, the query views). `@err` marks a refused action (the state stays as it was).
 */
export class ReplayEncoder {
  private prev = new Map<string, string>();
  private prevKeys = '';
  private prevViews = '';
  constructor(private content: Content) {}

  private pairs(s: RunState, full: boolean): string[] {
    const out: string[] = [];
    const now = keyTexts(s);
    const keys = JSON.stringify([...now.keys()]);
    if (full || keys !== this.prevKeys) out.push('@keys', keys);
    for (const [k, t] of now) if (full || this.prev.get(k) !== t) out.push(k, t);
    const v = JSON.stringify(views(s, this.content));
    if (full || v !== this.prevViews) out.push('@views', v);
    this.prev = now;
    this.prevKeys = keys;
    this.prevViews = v;
    return out;
  }
  start(header: unknown, s: RunState): string[] {
    return [JSON.stringify(header), ...this.pairs(s, true)];
  }
  step(i: number, action: RunAction | unknown, s: RunState): string[] {
    return [JSON.stringify({ step: i, a: action }), ...this.pairs(s, false)];
  }
  refused(i: number, action: unknown, e: unknown): string[] {
    return [JSON.stringify({ step: i, a: action }), '@err', JSON.stringify(errOf(e))];
  }
  /** Extra values checked at the end of a replay (name, JSON text pairs). */
  extra(i: number, values: Record<string, Out>, info: unknown): string[] {
    const out = [JSON.stringify({ step: i, a: null, x: info })];
    for (const [k, v] of Object.entries(values)) out.push(k, JSON.stringify(v));
    return out;
  }
}

/** Actions that are never legal in a run's state, tried between real steps (refused the same way). */
export const BAD_ACTIONS: unknown[] = [
  { type: 'draftPick', index: 99 },
  { type: 'chooseNode', nodeId: 'nowhere' },
  { type: 'takeReward', index: -1 },
  { type: 'buyCard', index: 1.5 },
  { type: 'reorderDeck', deck: [] },
  { type: 'bogus' },
  { type: 'restUpgrade', index: 'x' },
  { type: 'pickEventCard', index: null },
  { type: 'takeEventCard', index: 7 },
  { type: 'buyRemoval', index: 999 },
  { type: 'chooseEventOption', index: 42 },
  { type: 'reorderDeck', deck: ['strike'] },
  { type: 'reorderDeck', deck: null },
  { type: 'buyUpgrade', index: -3 },
];

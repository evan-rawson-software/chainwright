// Golden generator for the GDScript port of the rules (godot/rules, DESIGN-draft 11.1/11.2): runs
// the TypeScript rules (src/sim, src/run, src/tutorial) on many inputs and writes what they return,
// for godot/tests/parity.gd to replay in Godot and compare value for value.
//
//   npm run godot:golden                     the default set (CI)
//   npm run godot:golden -- --large          a larger set (GOLDEN_SET=large does the same)
//   options: --out <dir> (default godot/golden, git-ignored), --threads <n> (run recording workers)
//
// The goldens are never committed: they are regenerated from the current TypeScript and content,
// so nothing here depends on today's numbers (every input is drawn from the content or a seed).
//
// Suites run in a fixed order, the order of their file numbers; the Godot runner replays them in
// the same order. Order matters where the rules keep a cache whose contents can show in a result
// (src/run/legality.ts keeps depthProblem results keyed by a normal form of the snapshot): the main
// thread makes exactly the calls the runner makes, in the same order. Whole runs are played in
// worker threads (scripts/godot/record-runs.ts), whose caches are their own.
import { readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { checkRivalSlots } from '../../src/run/rivals';
import {
  applyAction,
  combineRivalPools,
  contributedRivals,
  contributedRivalsDropped,
  createRun,
  decodeRunLink,
  defaultRivals,
  depthBudget,
  depthLimits,
  deserializeRun,
  encodeRunLink,
  eventsOf,
  findNode,
  generateMap,
  generatedRivals,
  isLegalRivalSnapshot,
  loadContributedPool,
  loadRivalPool,
  mergeCollectedRivals,
  planRivals,
  readContributedPool,
  rivalBounds,
  rivalHealthFor,
  rivalKey,
  rivalNodesOf,
  rivalSlotKey,
  rivalSnapshotProblems,
  sanitizeRivalName,
  serializeRun,
  validateContributedPool,
  validateRivalList,
  validateRivalPool,
  validateRivalSnapshot,
  selectableNodes,
  currentEvent,
  pendingCardChoice,
  chooseBoss,
  chooseEnemy,
  chooseEventEnemy,
  enemiesOnFloor,
  tierForRow,
  fightKindOf,
  rewardKindOf,
  rewardOfferFor,
  rewardOfferForKind,
  battleSeedFor,
  fightGoldFor,
  drawCandidates,
  drawCard,
  drawDistinctCards,
  cardPrice,
  shopStockFor,
  validateEvents,
  type RivalSnapshot,
  type RunAction,
  type RunState,
  type MapNode,
  type FightNodeType,
  type CardDrawSpec,
} from '../../src/run';
import { maxReloadRise } from '../../src/run/legality';
import { nodeKey, RUN_STREAM } from '../../src/run/streams';
import {
  changeInstanceDuration,
  createRng,
  defaultContent,
  draftOffers,
  enemyCombatant,
  extrasErrors,
  forecastPass,
  generateOffer,
  generateOfferWith,
  getEnemy,
  instanceCardId,
  instanceDurationDeltaMs,
  instanceErrors,
  instanceKey,
  isUpgraded,
  nextInt,
  nextU32,
  normalizeInstance,
  passLengthMs,
  pickEnemy,
  pickWeighted,
  reloadMsOf,
  resolveCard,
  sameInstance,
  shuffled,
  simulateBattle,
  stateAt,
  upgradeInstance,
  validateContent,
  validateDeck,
  type BattleInput,
  type CharacterId,
  type Combatant,
  type DeckEntry,
  type Rng,
} from '../../src/sim';
import { runEngine } from '../../src/sim/engine';
import { firstPassFizzles, MAX_LINK_LENGTH, MAX_SAVE_LENGTH, MAX_RAW_RIVAL_NAME_LENGTH } from '../../src/run';
import {
  allOrders,
  decimal,
  defaultTutorial,
  fillText,
  judgeOrder,
  judgeTask,
  lessonBattle,
  lessonEndMs,
  lessonFights,
  loadTutorial,
  placeholderNames,
  placeholderProblems,
  placeholderText,
  planLessonFight,
  resolveTarget,
  rulesPlaceholders,
  satisfyingOrders,
  secondsWords,
  triggerTime,
  tutorialTexts,
  writtenNumbers,
} from '../../src/tutorial';
import { call, ReplayEncoder, SuiteWriter, errOf, type Out } from './golden-lib';
import { Coverage } from './golden-coverage';
import type { FightDeck, RunJob, RunJobResult } from './record-runs';
import { viewSuites } from './view-golden';

const ROOT = resolve(new URL('../..', import.meta.url).pathname);
const content = defaultContent;
const CHARACTERS = content.characters.map((c) => c.id) as CharacterId[];

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const LARGE = argv.includes('--large') || process.env.GOLDEN_SET === 'large';
const OUT = resolve(opt('--out') ?? join(ROOT, 'godot/golden'));
const THREADS = Math.max(1, Number(opt('--threads') ?? Math.min(4, availableParallelism())));
/** The size factor of the large set. */
const K = LARGE ? 4 : 1;

/** Seed i of a spread (Knuth's multiplicative step, as scripts/lib/bots.ts runSeed). */
const seedOf = (base: number, i: number): number => (base + i * 2654435761) >>> 0;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

let order = 0;
const suites: SuiteWriter[] = [];
/** What the goldens exercise: checked at the end (golden-coverage.ts). */
const coverage = new Coverage(content);
function suite(name: string): SuiteWriter {
  const s = new SuiteWriter(OUT, ++order, name);
  suites.push(s);
  if (name === 'battles' || name === 'forecast') {
    const add = s.add.bind(s);
    s.add = (id: string, p: string, a: unknown, out: Out): void => {
      coverage.walk(out);
      add(id, p, a, out);
    };
  }
  return s;
}

// ---------------------------------------------------------------------------
// 1. JavaScript semantics the port must reproduce (godot/rules/core/js.gd and friends)
// ---------------------------------------------------------------------------

function suiteJs(): void {
  const s = suite('js');
  const rng = createRng(77, 1);
  const big = [0, 1, -1, 2 ** 31 - 1, 2 ** 31, -(2 ** 31), 2 ** 32 - 1, 2 ** 32, 2 ** 32 + 5, -(2 ** 32) - 7, 2 ** 53 - 1, -(2 ** 53 - 1), 0x9e3779b9, 0x045d9f3b, 123456789];
  for (let i = 0; i < 40; i++) big.push(nextU32(rng) * (i % 3 === 0 ? -1 : 1) + (i % 5 === 0 ? nextU32(rng) * 2 ** 20 : 0));
  big.forEach((x, i) => s.add(`u32 ${i}`, 'js.u32', { x }, call(() => x >>> 0)));
  for (let i = 0; i + 1 < big.length; i++) {
    const x = big[i]! >>> 0;
    const y = big[i + 1]! >>> 0;
    s.add(`imul ${i}`, 'js.imul', { x, y }, call(() => Math.imul(x, y) >>> 0));
    s.add(`xorshift ${i}`, 'js.xor', { x, y }, call(() => [(x ^ y) >>> 0, x >>> 16, (x << 7) >>> 0, x & 0xff, (x | y) >>> 0]));
  }
  const nums = [7, -7, 6, -6, 1, -1, 0, 13, -13, 1000, -1000, 999, -999, 2 ** 31, -(2 ** 31) - 3];
  for (const x of nums) {
    for (const y of [1, -1, 2, -2, 3, -3, 7, -7, 1000, -1000]) {
      s.add(`div ${x}/${y}`, 'js.div', { x, y }, call(() => ({ floor: Math.floor(x / y), trunc: Math.trunc(x / y), rem: x % y, round: Math.round(x / y), ceil: Math.ceil(x / y) })));
    }
  }
  // Stable sorting with ties, numbers and strings (UTF-16 code unit order).
  for (let i = 0; i < 20; i++) {
    const items = Array.from({ length: 5 + nextInt(rng, 40) }, (_, j) => [nextInt(rng, 6) - 3, j]);
    s.add(`sort ${i}`, 'js.sort', { items }, call(() => [...items].sort((a, b) => a[0]! - b[0]!)));
  }
  const strs = ['a', 'B', 'b', 'A', '', 'ab', 'a b', 'Z', 'é', 'é', 'Ａ', '😀', '', '𝔘', 'ß', 'ss', '10', '9', '-1', 'zz', '~', 'ǅ', '\u0000x'.slice(1), 'Ω', 'ω'];
  for (let i = 0; i < 12; i++) {
    const items = shuffled(rng, strs).slice(0, 6 + nextInt(rng, strs.length - 6));
    s.add(`strsort ${i}`, 'js.strsort', { items }, call(() => ({ sorted: [...items].sort(), less: items.map((a) => items.map((b) => (a < b ? -1 : a > b ? 1 : 0))) })));
  }
  // JSON text: key order (integer-like keys first), number forms, duplicates, grammar. Two things
  // a Godot String cannot reproduce are left out (README.md, "Godot port of the rules"):
  // lone surrogates ("\ud800" alone) and subnormal numbers (below about 2.2e-308).
  const texts = [
    '{"b":1,"a":2,"2":3,"1":4,"01":5,"-1":6,"1.5":7,"4294967295":8,"4294967294":9}',
    '{"x":1,"x":2,"y":3}',
    '[1,2.5,-0,0.1,1e21,1e-7,123456789012345680000,0.000001,-1.5e300,2.5e-5,1e-6,123e-20]',
    '{"a":[1,{"c":null,"b":true}],"\\u00e9":"\\ud83d\\ude00"}',
    '"\\u2028\\u2029\\b\\f\\n\\r\\t\\u0001\\"\\\\/"',
    ' [ 1 , 2 ] ',
    '[1,]',
    '{"a":1,}',
    '01',
    '1.',
    '.5',
    '+1',
    'NaN',
    "'x'",
    '"\t"',
    '{"__proto__":1,"constructor":2}',
    '[1e400]',
    '-',
    '{"a" 1}',
    'true false',
    ' []',
    '[]\n',
    '"\\x41"',
    '"\\u004"',
    '[9007199254740993]',
    '[1.0, 2.50, 100e-2]',
  ];
  texts.forEach((text, i) =>
    s.add(`json ${i}`, 'js.json', { text }, call(() => {
      try {
        return { ok: true, out: JSON.stringify(JSON.parse(text)) };
      } catch {
        return { ok: false };
      }
    })),
  );
  // undefined, null and missing keys; array holes.
  s.add('undefined', 'js.undef', {}, call(() => [JSON.stringify({ a: undefined, b: null, c: 1 }), JSON.stringify([undefined, null]), JSON.stringify({ ...{ a: 1, b: 2 }, ...{ a: undefined } }), String(undefined), String(null)]));
  for (const n of [0, 1, 3]) s.add(`holes ${n}`, 'js.holes', { n }, call(() => JSON.stringify(new Array(n))));
  // Base64url and UTF-8.
  for (let i = 0; i < 30; i++) {
    const bytes = Array.from({ length: nextInt(rng, 20) }, () => nextInt(rng, 256));
    s.add(`b64 ${i}`, 'js.b64', { bytes }, call(() => Buffer.from(bytes).toString('base64url')));
  }
  const words = ['', 'Ada', 'Tamsin Reed', 'é', 'é', '日本語', '😀🎉', '‍', 'a\u0000b'.replace('\u0000', ''), 'Ω≈ç√', '𐀀', '￿', '߿ࠀ'];
  words.forEach((w, i) => {
    s.add(`utf8 ${i}`, 'js.utf8', { s: w }, call(() => [...Buffer.from(w, 'utf8')]));
    s.add(`len ${i}`, 'js.len', { s: w }, call(() => w.length));
  });
  const spaces = [' a ', '\t\n x \r\n', ' y ', ' z　', '﻿q﻿', '​w​', ' r᠎', ' s ', '\u0085t\u0085'];
  spaces.forEach((w, i) => s.add(`trim ${i}`, 'js.trim', { s: w }, call(() => w.trim())));
  const numTexts = ['1', '-0', '0.1', '1.5', '2.25', '1e21', '1e-7', '123.456', '0.3', '100', '-2.5', '1234567.125', '0.000001',
    // Shortest digits that need 16 or 17 (String.num_scientific gave 17 for some 16).
    '5400.599999999999', '4167.599999999999', '0.30000000000000004', '50.099999999999994', '1.0000000000000002', '9007199254740993', '0.1', '2.220446049250313e-16', '1.7976931348623157e308', '4.35'];
  numTexts.forEach((t, i) => s.add(`num ${i}`, 'js.num', { text: t }, call(() => [String(Number(t)), JSON.stringify(Number(t)), (Number(t) / 1000).toString()])));
}

// ---------------------------------------------------------------------------
// 2. The generator and every seeded helper
// ---------------------------------------------------------------------------

function suiteRng(): void {
  const s = suite('rng');
  const rng = createRng(2024, 3);
  for (let i = 0; i < 300 * K; i++) {
    const seed = i < 20 ? [0, 1, 2, 0xffffffff, 0x80000000, -1, 2 ** 32, 2 ** 33 + 1, 12345, 2 ** 53 - 1, -(2 ** 31), 7, 99, 1000, 65535, 65536, 3000000, 0x7fffffff, 42, 31][i]! : nextU32(rng);
    const stream = i % 7 === 0 ? 0 : i % 7 === 1 ? nextU32(rng) : nextInt(rng, 30_000_000);
    const ops: unknown[] = [];
    for (let j = 0; j < 12; j++) {
      const k = nextInt(rng, 4);
      if (k === 0) ops.push(['u', 1 + nextInt(rng, 4)]);
      else if (k === 1) ops.push(['i', [1, 2, 3, 6, 7, 10, 100, 1000, 2 ** 31, 2 ** 32 - 1][nextInt(rng, 10)]]);
      else if (k === 2) ops.push(['w', Array.from({ length: 1 + nextInt(rng, 5) }, () => nextInt(rng, 5) * (nextInt(rng, 3) === 0 ? 0 : 7))]);
      else ops.push(['s', Array.from({ length: nextInt(rng, 9) }, (_, x) => `c${x}`)]);
    }
    const args = { seed, stream, ops };
    s.add(`seq ${i}`, 'rng.seq', args, call(() => {
      const r = createRng(seed, stream);
      const out: unknown[] = [{ ...r }];
      for (const [op, x] of ops as [string, unknown][]) {
        if (op === 'u') for (let n = 0; n < (x as number); n++) out.push(nextU32(r));
        else if (op === 'i') out.push(nextInt(r, x as number));
        else if (op === 'w') out.push(call(() => pickWeighted(r, x as number[])));
        else out.push(shuffled(r, x as string[]));
      }
      out.push({ ...r });
      return out;
    }));
  }
  // Errors: nextInt with a bad bound.
  for (const n of [0, -1, 1.5]) s.add(`int error ${n}`, 'rng.int', { n }, call(() => nextInt(createRng(1), n)));

  // Floors, bosses, tiers.
  const floors = content.rules.run.floors;
  for (let i = 0; i < 60 * K; i++) {
    const seed = seedOf(5, i);
    for (let floor = 1; floor <= floors + 1; floor++) {
      s.add(`floor ${i}/${floor}`, 'seeded.floor', { seed, floor }, call(() => ({
        enemies: call(() => enemiesOnFloor(floor, content).map((e) => e.id)),
        boss: call(() => chooseBoss(seed, content, floor).id),
      })));
    }
  }
  s.add('tiers', 'seeded.tiers', {}, call(() => Array.from({ length: content.rules.run.rows + 3 }, (_, r) => call(() => tierForRow(r - 1, content)))));
  // Node helpers on generated maps: keys, kinds, enemies, rewards, gold, battle seeds, shop stock.
  for (let i = 0; i < 40 * K; i++) {
    const seed = seedOf(9, i);
    const c = CHARACTERS[i % CHARACTERS.length]!;
    for (let floor = 1; floor <= floors; floor++) {
      const map = generateMap(seed, content, floor);
      const bossId = chooseBoss(seed, content, floor).id;
      let prev: string | null = null;
      for (const node of map.nodes) {
        const args = { seed, characterId: c, floor, nodeId: node.id, bossId, prev };
        s.add(`node ${i}/${floor}/${node.id}`, 'seeded.node', args, call(() => nodeProbe(seed, c, node, bossId, prev)));
        const e = call(() => chooseEnemy(seed, node, bossId, prev, content).id);
        if ('v' in e && i % 2 === 0) prev = e.v as string;
      }
    }
  }
  // Draws: candidates, single cards, distinct cards, with every spec shape.
  const specs: CardDrawSpec[] = [
    {},
    { pool: 'character' },
    { pool: 'neutral' },
    { rarity: 'rare' },
    { rarity: 'common', type: 'attack' },
    { pool: 'character', type: 'guard' },
    { pool: 'neutral', rarity: 'uncommon', type: 'skill' },
    { rarityWeights: { common: 0, uncommon: 0, rare: 1 } },
    { rarityWeights: { common: 1, uncommon: 0, rare: 0 }, pool: 'character' },
    { type: 'skill', rarity: 'rare', pool: 'character' },
  ];
  for (let i = 0; i < 80 * K; i++) {
    const c = CHARACTERS[i % CHARACTERS.length]!;
    const spec = specs[i % specs.length]!;
    const seed = seedOf(13, i);
    const ids = content.cards.map((x) => x.id);
    const exclude = shuffled(createRng(seed, 9), ids).slice(0, i % 3 === 0 ? 0 : nextInt(rng, ids.length));
    const n = 1 + nextInt(rng, 8);
    const args = { seed, characterId: c, spec, exclude, n };
    s.add(`draw ${i}`, 'seeded.draw', args, call(() => {
      const r = createRng(seed, 4);
      return {
        cands: drawCandidates(c, spec, new Set(exclude), content).map((x) => x.id),
        card: drawCard(r, c, spec, new Set(exclude), content),
        distinct: drawDistinctCards(r, c, spec, n, content),
        rng: { ...r },
      };
    }));
  }
  s.add('prices', 'seeded.prices', { ids: [...content.cards.map((c) => c.id), 'not-a-card'] }, call(() => [...content.cards.map((c) => c.id), 'not-a-card'].map((id) => call(() => cardPrice(id, content)))));
}

function nodeProbe(seed: number, c: CharacterId, node: MapNode, bossId: string, prev: string | null): unknown {
  const kind = fightKindOf(node);
  const kinds: FightNodeType[] = ['combat', 'elite', 'rival', 'boss'];
  const eventKinds = ['normal', 'elite', 'boss'] as const;
  return {
    key: nodeKey(node),
    kind,
    battleSeed: battleSeedFor(seed, node),
    enemy: call(() => chooseEnemy(seed, node, bossId, prev, content).id),
    eventEnemies: eventKinds.map((k) => call(() => chooseEventEnemy(seed, node, k as 'normal' | 'elite', prev, content).id)),
    reward: call(() => rewardOfferFor(seed, c, node, content)),
    rewardKinds: kinds.map((k) => [rewardKindOf(k), call(() => rewardOfferForKind(seed, c, node, k, content)), call(() => fightGoldFor(seed, node, k, content))]),
    shop: call(() => shopStockFor(seed, c, node, content)),
  };
}

// ---------------------------------------------------------------------------
// 3. Opening drafts, offers, Stage 1's enemy pick, maps
// ---------------------------------------------------------------------------

function suiteDraft(): void {
  const s = suite('draft');
  for (let i = 0; i < 100 * K; i++) {
    const seed = i < 3 ? [0, 0xffffffff, 1][i]! : seedOf(17, i);
    for (const c of CHARACTERS) {
      s.add(`offers ${i} ${c}`, 'draft.offers', { seed, characterId: c, picks: null }, call(() => draftOffers(seed, c, undefined, content)));
    }
    s.add(`enemy ${i}`, 'draft.enemy', { seed }, call(() => pickEnemy(seed, content).id));
    const c = CHARACTERS[i % CHARACTERS.length]!;
    const picks = i % 9;
    s.add(`offers picks ${i}`, 'draft.offers', { seed, characterId: c, picks }, call(() => draftOffers(seed, c, picks, content)));
    const weights = [content.rules.run.rewardRarityWeights.combat, content.rules.run.rewardRarityWeights.elite, content.rules.run.rewardRarityWeights.boss, { common: 0, uncommon: 0, rare: 1 }][i % 4]!;
    s.add(`offer ${i}`, 'draft.offer', { seed, stream: i, characterId: c, weights }, call(() => {
      const r = createRng(seed, i);
      return [generateOffer(r, c, content), generateOfferWith(r, c, weights, content), { ...r }];
    }));
  }
  s.add('unknown character', 'draft.offers', { seed: 1, characterId: 'nobody', picks: null }, call(() => draftOffers(1, 'nobody' as CharacterId, undefined, content)));
}

function suiteMaps(): void {
  const s = suite('maps');
  for (let i = 0; i < 150 * K; i++) {
    const seed = i < 4 ? [0, 1, 0xffffffff, 0x80000000][i]! : seedOf(21, i);
    for (let floor = 1; floor <= content.rules.run.floors + 1; floor++) {
      s.add(`map ${i}/${floor}`, 'map.gen', { seed, floor }, call(() => {
        const m = generateMap(seed, content, floor);
        return { map: m, find: ['r1l0', 'boss', 'r3l2', 'nope'].map((id) => findNode(m, id) ?? null) };
      }));
    }
  }
  // Floors outside the run (the rules only ask for 1..floors; the map is still made).
  for (const floor of [0, -1, 5]) {
    s.add(`odd floor ${floor}`, 'map.gen', { seed: 3, floor }, call(() => {
      const m = generateMap(3, content, floor);
      return { map: m, find: ['r1l0', 'boss', 'r3l2', 'nope'].map((id) => findNode(m, id) ?? null) };
    }));
  }
}

// ---------------------------------------------------------------------------
// 4. Battles, stateAt, forecasts, the engine's options, deck helpers
// ---------------------------------------------------------------------------

interface DeckSpec {
  characterId: string;
  deck: DeckEntry[];
  health: number;
  maxHealth: number;
  bonus?: Combatant['bonus'];
  reloadMs?: number;
  label: string;
}

function draftedDecks(c: CharacterId, n: number): DeckSpec[] {
  const ch = content.characterById.get(c)!;
  const out: DeckSpec[] = [];
  for (let i = 0; i < n; i++) {
    const seed = seedOf(31 + CHARACTERS.indexOf(c), i);
    const r = createRng(seed, 77);
    const deck = draftOffers(seed, c, undefined, content).map((o) => o[nextInt(r, o.length)]!);
    out.push({ characterId: c, deck: i % 2 ? shuffled(r, deck) : deck, health: ch.startingHealth, maxHealth: ch.startingHealth, label: `drafted ${c} ${i}` });
  }
  return out;
}

/** Drafted decks changed the way runs change them: upgrades, duration changes, bonuses, reloads. */
function changedDecks(base: DeckSpec[], n: number): DeckSpec[] {
  const out: DeckSpec[] = [];
  const r = createRng(base.length, 41);
  const step = content.rules.durationStepMs;
  for (let i = 0; i < n; i++) {
    const b = base[i % base.length]!;
    const deck = b.deck.map((e, j) => {
      let x: DeckEntry = e;
      if ((i + j) % 2 === 0) x = upgradeInstance(x, content);
      if ((i + j) % 3 === 0) {
        try {
          x = changeInstanceDuration(x, (nextInt(r, 7) - 3) * step, content);
        } catch {
          // a change below the card's minimum: keep the card
        }
      }
      return x;
    });
    const extra = i % 2 === 0 ? deck.slice(0, 2).map((e) => clone(e)) : [];
    const reloadMs = content.rules.minReloadMs + nextInt(r, Math.floor((content.rules.reloadMs + 1000 - content.rules.minReloadMs) / 100) + 1) * 100;
    const bonus = { block: nextInt(r, 3) * 2, might: nextInt(r, 3), thorns: nextInt(r, 2) * 2, energy: nextInt(r, 3) };
    out.push({ ...b, deck: [...deck, ...extra], bonus: i % 4 === 3 ? {} : bonus, reloadMs, label: `changed ${b.label} ${i}` });
  }
  return out;
}

/** Bot-built decks of a character from the recorded runs, spread over the run (with their bonus and reload). */
function botDecks(fights: FightDeck[], c: CharacterId, n: number): DeckSpec[] {
  const mine = fights.filter((f) => f.characterId === c && f.health > 0);
  // Prefer variety: sort by deck size, take evenly spaced ones.
  const sorted = [...mine].sort((a, b) => a.deck.length - b.deck.length);
  const out: DeckSpec[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < n && sorted.length > 0; i++) {
    const f = sorted[Math.floor(((i + 0.5) * sorted.length) / n)]!;
    const key = JSON.stringify(f);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ characterId: c, deck: f.deck as DeckEntry[], health: f.health, maxHealth: f.maxHealth, bonus: f.bonus as Combatant['bonus'], reloadMs: f.reloadMs, label: `bot ${c} ${i}` });
  }
  return out;
}

const combatantOf = (d: DeckSpec): Record<string, unknown> => {
  const o: Record<string, unknown> = { deck: d.deck, health: d.health, maxHealth: d.maxHealth };
  if (d.bonus !== undefined) o.bonus = d.bonus;
  if (d.reloadMs !== undefined) o.reloadMs = d.reloadMs;
  return o;
};
const rivalCombatant = (r: RivalSnapshot): Record<string, unknown> => {
  const h = rivalHealthFor(r.floor, r.row, content);
  return { deck: r.deck, health: h, maxHealth: h, bonus: r.bonus, reloadMs: r.reloadMs };
};

/** A battle's input from args: `b` may be { enemy: id } (enemyCombatant of that enemy). */
function battleInput(a: { a: unknown; b: unknown; seed: number }): BattleInput {
  const side = (x: unknown): Combatant => {
    const r = x as Record<string, unknown>;
    return typeof r.enemy === 'string' ? enemyCombatant(getEnemy(r.enemy, content)) : (r as unknown as Combatant);
  };
  return { a: side(a.a), b: side(a.b), seed: a.seed };
}

function battleTimes(endMs: number, r: Rng, events: { t: number }[]): number[] {
  const ts = [0, 1, endMs, endMs + 1, endMs + 5000, Math.floor(endMs / 2)];
  for (let i = 0; i < 4; i++) ts.push(nextInt(r, endMs + 1));
  if (events.length > 0) {
    const e = events[nextInt(r, events.length)]!;
    ts.push(e.t, Math.max(0, e.t - 1));
  }
  return ts;
}

function suiteBattles(fights: FightDeck[]): DeckSpec[] {
  const s = suite('battles');
  const decks: DeckSpec[] = [];
  for (const c of CHARACTERS) {
    const drafted = draftedDecks(c, 4 * K);
    decks.push(...drafted, ...botDecks(fights, c, 8 * K), ...changedDecks(drafted, 2 * K));
  }
  const r = createRng(99, 1);
  let n = 0;
  const add = (label: string, a: unknown, b: unknown, seed: number, withTimes: boolean): void => {
    const args: Record<string, unknown> = { a, b, seed, times: null };
    for (const x of [a, b]) if (typeof (x as { enemy?: unknown }).enemy === 'string') coverage.enemy((x as { enemy: string }).enemy);
    let pre: Out;
    try {
      pre = { v: simulateBattle(battleInput({ a, b, seed }), content) };
    } catch (e) {
      pre = { e: errOf(e) };
    }
    if (withTimes && 'v' in pre) {
      const res = pre.v as ReturnType<typeof simulateBattle>;
      const times = battleTimes(res.endMs, r, res.events);
      args.times = times;
      s.add(`${n++} ${label}`, 'battle', args, { v: { result: res, views: times.map((t) => call(() => stateAt(res, t, content))) } });
    } else {
      s.add(`${n++} ${label}`, 'battle', args, 'v' in pre ? { v: { result: pre.v, views: null } } : pre);
    }
  };
  // Every deck against every scripted enemy, elite and boss.
  for (const d of decks) {
    for (const e of content.enemies) add(`${d.label} vs ${e.id}`, combatantOf(d), { enemy: e.id }, nextU32(r), n % 8 === 0);
  }
  // Mirrored matchups and decks against each other (both sides players).
  for (let i = 0; i < decks.length; i++) {
    const d = decks[i]!;
    add(`${d.label} mirror`, combatantOf(d), combatantOf(d), nextU32(r), i % 4 === 0);
    const o = decks[(i * 7 + 3) % decks.length]!;
    add(`${d.label} vs ${o.label}`, combatantOf(d), combatantOf(o), nextU32(r), i % 4 === 1);
  }
  // The bundled rivals: against an enemy of their floor, against each other, and played by a player deck.
  defaultRivals.forEach((rv, i) => {
    const pool = enemiesOnFloor(rv.floor, content);
    const e = pool[i % pool.length]!;
    add(`rival ${i} vs ${e.id}`, rivalCombatant(rv), { enemy: e.id }, nextU32(r), i % 8 === 0);
    if (i % 2 === 0 || LARGE) {
      const o = defaultRivals[(i * 13 + 5) % defaultRivals.length]!;
      add(`rival ${i} vs rival`, rivalCombatant(rv), rivalCombatant(o), nextU32(r), i % 8 === 2);
    }
    if (i % 3 === 0 || LARGE) add(`deck vs rival ${i}`, combatantOf(decks[i % decks.length]!), rivalCombatant(rv), nextU32(r), false);
  });
  // Coverage (golden-coverage.ts): every card, plain and upgraded, in short decks that are played
  // whole before overtime, ordered three ways, with every starting bonus at the stat cap (so every
  // gain is capped, and every cost is paid) or none, at full health or Bloodied; against an enemy and
  // against the same deck (whose poison and Block the conditions look at).
  const cap = content.rules.statCap;
  const capBonus = { block: cap, might: cap, thorns: cap, energy: cap };
  const ids = content.cards.map((x) => x.id);
  const chunk = 6;
  for (let i = 0; i * chunk < ids.length; i++) {
    const part = ids.slice(i * chunk, (i + 1) * chunk);
    for (const upgraded of [false, true]) {
      const plain: DeckEntry[] = part.map((id) => (upgraded ? { cardId: id, upgraded: true } : id));
      const orders = [plain, [...plain].reverse(), shuffled(r, plain)];
      orders.forEach((deck, k) => {
        const hp = 400;
        const bonus = k === 1 ? {} : capBonus;
        const health = k === 2 ? hp / 2 : hp;
        const side = { deck, health, maxHealth: hp, bonus };
        const e = content.enemies[(i + k) % content.enemies.length]!;
        add(`cover ${i} ${upgraded ? 'up' : 'plain'} ${k} vs ${e.id}`, side, { enemy: e.id }, nextU32(r), k === 0);
        add(`cover ${i} ${upgraded ? 'up' : 'plain'} ${k} mirror`, side, { ...side, bonus: k === 0 ? {} : capBonus }, nextU32(r), false);
      });
    }
  }
  // Refused inputs.
  const okDeck = decks[0]!;
  const bad: [string, unknown, unknown][] = [
    ['empty deck', { ...combatantOf(okDeck), deck: [] }, { enemy: content.enemies[0]!.id }],
    ['unknown card', { ...combatantOf(okDeck), deck: ['not-a-card'] }, { enemy: content.enemies[0]!.id }],
    ['zero health', { ...combatantOf(okDeck), health: 0 }, { enemy: content.enemies[0]!.id }],
    ['health over max', { ...combatantOf(okDeck), health: 999, maxHealth: 10 }, { enemy: content.enemies[0]!.id }],
    ['fraction health', { ...combatantOf(okDeck), health: 10.5 }, { enemy: content.enemies[0]!.id }],
    ['reload too low', { ...combatantOf(okDeck), reloadMs: 1 }, { enemy: content.enemies[0]!.id }],
    ['reload not a step', { ...combatantOf(okDeck), reloadMs: 2550 }, { enemy: content.enemies[0]!.id }],
    ['bad bonus', { ...combatantOf(okDeck), bonus: { might: -1 } }, { enemy: content.enemies[0]!.id }],
    ['unknown bonus', { ...combatantOf(okDeck), bonus: { luck: 1 } }, { enemy: content.enemies[0]!.id }],
    ['bad instance', { ...combatantOf(okDeck), deck: [{ cardId: okDeck.deck[0], durationDeltaMs: 7 }] }, { enemy: content.enemies[0]!.id }],
    ['instance extra key', { ...combatantOf(okDeck), deck: [{ cardId: instanceCardId(okDeck.deck[0]!), shiny: true }] }, { enemy: content.enemies[0]!.id }],
    ['b bad', combatantOf(okDeck), { deck: ['not-a-card'], health: 5, maxHealth: 5 }],
  ];
  for (const [label, a, b] of bad) add(label, a, b, 1, false);
  for (const seed of [-1, 1.5, 2 ** 32]) add(`bad seed ${seed}`, combatantOf(okDeck), { enemy: content.enemies[0]!.id }, seed, false);
  return decks;
}

function suiteForecast(decks: DeckSpec[]): void {
  const s = suite('forecast');
  const r = createRng(5, 5);
  decks.forEach((d, i) => {
    const variants: (Record<string, unknown> | null)[] = [
      null,
      {},
      { bonus: d.bonus ?? {}, reloadMs: d.reloadMs ?? content.rules.reloadMs },
      { health: 1, maxHealth: d.maxHealth },
      { health: 5, maxHealth: 60, bonus: { energy: 2 } },
      { health: d.health, maxHealth: d.maxHealth, reloadMs: content.rules.minReloadMs },
    ];
    variants.forEach((extras, j) => {
      if (j > 0 && (i + j) % 2 === 1 && !LARGE) return;
      const args = { deck: d.deck, extras };
      s.add(`forecast ${i}/${j}`, 'forecast', args, call(() => {
        const f = extras === null ? forecastPass(d.deck, content) : forecastPass(d.deck, extras, content);
        const x = extras ?? {};
        return { f, pass: passLengthMs(d.deck, x, content), fizzles: firstPassFizzles(d.deck, x, content), reload: reloadMsOf(extras ?? undefined, content), extrasErrors: extrasErrors(x, 'extras', content) };
      }));
    });
    // The engine itself, both ways of ending (deaths on and off), with a trace, stopped early or at the safety stop.
    const enemy = content.enemies[i % content.enemies.length]!;
    const setup = (deck: DeckEntry[], health: number, maxHealth: number, bonus: unknown, reloadMs: number) => ({ deck, health, maxHealth, bonus, reloadMs });
    const a = setup(d.deck, Math.min(d.health, 1 + (i % 7)), d.maxHealth, d.bonus ?? {}, d.reloadMs ?? content.rules.reloadMs);
    const b = setup([...enemy.deck], enemy.health, enemy.health, {}, content.rules.reloadMs);
    for (const opts of [
      { stopMs: 20_000 + nextInt(r, 20_000), safetyStop: false, trace: true, deaths: false },
      { stopMs: 20_000 + nextInt(r, 20_000), safetyStop: false, trace: true, deaths: true },
      { stopMs: content.rules.safetyStopMs, safetyStop: true },
    ]) {
      if (i % 2 === 1 && !LARGE && opts.safetyStop) continue;
      s.add(`engine ${i} ${JSON.stringify(opts)}`, 'engine', { a, b, opts }, call(() => {
        const side = (x: typeof a) => ({ cards: x.deck.map((e) => resolveCard(e, content)), reloadMs: x.reloadMs, health: x.health, maxHealth: x.maxHealth, bonus: x.bonus as Combatant['bonus'] });
        return runEngine(side(a), side(b), content, opts);
      }));
    }
  });
  // Refused forecasts.
  const d = decks[0]!.deck;
  for (const extras of [{ health: 0 }, { health: 5, maxHealth: 4 }, { health: 1.5 }, { maxHealth: 0 }, { reloadMs: 3 }, { bonus: { might: 1.5 } }]) {
    s.add(`bad forecast ${JSON.stringify(extras)}`, 'forecast', { deck: d, extras }, call(() => forecastPass(d, extras, content)));
  }
  s.add('bad forecast deck', 'forecast', { deck: [], extras: null }, call(() => forecastPass([], content)));
  // Deck helpers on every kind of entry, valid and not.
  const step = content.rules.durationStepMs;
  const entries: unknown[] = [];
  for (const c of content.cards) {
    entries.push(c.id, { cardId: c.id, upgraded: true }, { cardId: c.id, durationDeltaMs: -3 * step }, { cardId: c.id, upgraded: true, durationDeltaMs: 5 * step });
  }
  entries.push('nope', { cardId: 'nope' }, { cardId: content.cards[0]!.id, upgraded: false }, { cardId: content.cards[0]!.id, durationDeltaMs: 0 }, { cardId: content.cards[0]!.id, durationDeltaMs: 33 }, { cardId: content.cards[0]!.id, extra: 1 }, 5, null, [], { upgraded: true });
  entries.forEach((e, i) => {
    s.add(`entry ${i}`, 'deck.entry', { e }, call(() => {
      const ok = instanceErrors(e, 'e', content);
      if (ok.length > 0) return { errors: ok };
      const x = e as DeckEntry;
      return {
        errors: ok,
        id: instanceCardId(x),
        up: isUpgraded(x),
        delta: instanceDurationDeltaMs(x),
        norm: call(() => normalizeInstance(x, content)),
        key: instanceKey(x),
        same: sameInstance(x, instanceCardId(x)),
        upgraded: call(() => upgradeInstance(x, content)),
        longer: call(() => changeInstanceDuration(x, 2 * step, content)),
        shorter: call(() => changeInstanceDuration(x, -10 * step, content)),
        card: call(() => resolveCard(x, content)),
      };
    }));
  });
  for (let i = 0; i < 30; i++) {
    const dd = decks[(i * 5) % decks.length]!;
    const deck = i % 5 === 4 ? [...dd.deck, 'nope'] : dd.deck;
    const c = i % 3 === 0 ? undefined : i % 3 === 1 ? dd.characterId : CHARACTERS[(CHARACTERS.indexOf(dd.characterId as CharacterId) + 1) % CHARACTERS.length];
    s.add(`validate ${i}`, 'deck.validate', { deck, characterId: c ?? null }, call(() => validateDeck(deck, c as CharacterId | undefined, content)));
  }
}

// ---------------------------------------------------------------------------
// 5. Content and events validation
// ---------------------------------------------------------------------------

function suiteContent(): void {
  const s = suite('content');
  const raw = (name: string): unknown => JSON.parse(readFileSync(join(ROOT, 'content', `${name}.json`), 'utf8'));
  const base = { cards: raw('cards'), characters: raw('characters'), enemies: raw('enemies'), rules: raw('rules') };
  s.add('loaded', 'content.loaded', {}, call(() => ({ cards: content.cards, characters: content.characters, enemies: content.enemies, rules: content.rules })));
  // Mutations: each breaks one thing.
  const muts: [string, (c: Record<string, unknown>) => void][] = [];
  const at = (c: Record<string, unknown>, path: (string | number)[]): Record<string, unknown> => {
    let x: unknown = c;
    for (const p of path) x = (x as Record<string | number, unknown>)[p];
    return x as Record<string, unknown>;
  };
  const cards = base.cards as Record<string, unknown>;
  const cardList = (cards.cards ?? cards) as Record<string, unknown>[];
  const cardsPath = Array.isArray(base.cards) ? [] : ['cards'];
  cardList.slice(0, LARGE ? cardList.length : 8).forEach((card, i) => {
    for (const k of Object.keys(card)) {
      muts.push([`card ${i} without ${k}`, (c) => delete at(c, ['cards', ...cardsPath, i])[k]]);
      muts.push([`card ${i} ${k} wrong type`, (c) => (at(c, ['cards', ...cardsPath, i])[k] = typeof card[k] === 'string' ? 7 : 'x')]);
    }
    muts.push([`card ${i} extra key`, (c) => (at(c, ['cards', ...cardsPath, i]).bogus = 1)]);
  });
  muts.push(['duplicate card', (c) => (at(c, ['cards', ...cardsPath]) as unknown as unknown[]).push(clone(cardList[0]))]);
  const rules = base.rules as Record<string, unknown>;
  for (const k of Object.keys(rules)) {
    muts.push([`rules without ${k}`, (c) => delete at(c, ['rules'])[k]]);
    muts.push([`rules ${k} negative`, (c) => (at(c, ['rules'])[k] = -1)]);
  }
  const ch = base.characters as Record<string, unknown>;
  const chList = (ch.characters ?? ch) as Record<string, unknown>[];
  const chPath = Array.isArray(base.characters) ? [] : ['characters'];
  chList.forEach((x, i) => {
    for (const k of Object.keys(x)) muts.push([`character ${i} without ${k}`, (c) => delete at(c, ['characters', ...chPath, i])[k]]);
  });
  const en = base.enemies as Record<string, unknown>;
  const enList = (en.enemies ?? en) as Record<string, unknown>[];
  const enPath = Array.isArray(base.enemies) ? [] : ['enemies'];
  enList.slice(0, LARGE ? enList.length : 4).forEach((x, i) => {
    for (const k of Object.keys(x)) {
      muts.push([`enemy ${i} without ${k}`, (c) => delete at(c, ['enemies', ...enPath, i])[k]]);
      muts.push([`enemy ${i} ${k} odd`, (c) => (at(c, ['enemies', ...enPath, i])[k] = [null])]);
    }
  });
  muts.push(['cards not a list', (c) => (c.cards = 5)]);
  muts.push(['rules null', (c) => (c.rules = null)]);
  for (const [label, f] of muts) {
    const c = clone(base) as Record<string, unknown>;
    f(c);
    s.add(label, 'content.validate', { raw: c }, call(() => {
      const r = validateContent(c as never);
      return r.ok ? { ok: true } : r;
    }));
  }
  // Events.
  const ev = raw('events');
  s.add('events', 'events.loaded', {}, call(() => eventsOf(content)));
  const evList = ((ev as Record<string, unknown>).events ?? ev) as Record<string, unknown>[];
  const evPath = Array.isArray(ev) ? [] : ['events'];
  const evMuts: [string, (c: unknown) => void][] = [];
  const atE = (c: unknown, path: (string | number)[]): Record<string, unknown> => {
    let x: unknown = c;
    for (const p of path) x = (x as Record<string | number, unknown>)[p];
    return x as Record<string, unknown>;
  };
  evList.forEach((e, i) => {
    for (const k of Object.keys(e)) {
      evMuts.push([`event ${i} without ${k}`, (c) => delete atE(c, [...evPath, i])[k]]);
      evMuts.push([`event ${i} ${k} wrong`, (c) => (atE(c, [...evPath, i])[k] = typeof e[k] === 'number' ? 'x' : 3)]);
    }
    const choices = e.choices as Record<string, unknown>[] | undefined;
    choices?.forEach((ch2, j) => {
      for (const k of Object.keys(ch2)) evMuts.push([`event ${i} choice ${j} without ${k}`, (c) => delete atE(c, [...evPath, i, 'choices', j])[k]]);
      const effects = ch2.effects as Record<string, unknown>[] | undefined;
      effects?.forEach((ef, m) => {
        for (const k of Object.keys(ef)) {
          if (k === 'op') continue;
          evMuts.push([`event ${i} choice ${j} effect ${m} ${k} bad`, (c) => (atE(c, [...evPath, i, 'choices', j, 'effects', m])[k] = -999)]);
        }
        evMuts.push([`event ${i} choice ${j} effect ${m} unknown op`, (c) => (atE(c, [...evPath, i, 'choices', j, 'effects', m]).op = 'explode')]);
      });
    });
  });
  evMuts.forEach(([label, f], i) => {
    if (!LARGE && i % 2 === 1) return;
    const c = clone(ev);
    f(c);
    s.add(label, 'events.validate', { raw: c }, call(() => {
      const r = validateEvents(c, content);
      return r.ok ? { ok: true } : r;
    }));
  });
}

// ---------------------------------------------------------------------------
// 6. Rival legality and pools
// ---------------------------------------------------------------------------

function suiteLegality(): void {
  const s = suite('legality');
  const fixture = JSON.parse(readFileSync(join(ROOT, 'tests/run/fixtures/stage5-rivals.json'), 'utf8')) as { rivals: unknown[] };
  const rivalsRaw = JSON.parse(readFileSync(join(ROOT, 'content/rivals.json'), 'utf8')) as { rivals: unknown[] };
  const contributedRaw = JSON.parse(readFileSync(join(ROOT, 'content/rivals-contributed.json'), 'utf8')) as unknown;
  const check = (id: string, raw: unknown): void => {
    s.add(id, 'rival.check', { raw }, call(() => ({ problems: rivalSnapshotProblems(raw, content), valid: validateRivalSnapshot(raw, content), legal: isLegalRivalSnapshot(raw, content) })));
  };
  // Module-level pools (computed when the module loads, in the same order as the port).
  s.add('default pools', 'rival.defaults', {}, call(() => ({ generated: generatedRivals, contributed: contributedRivals, dropped: contributedRivalsDropped, all: defaultRivals })));
  s.add('bounds', 'rival.bounds', {}, call(() => ({ bounds: rivalBounds(content), rise: maxReloadRise(content) })));
  for (let f = 0; f <= content.rules.run.floors + 1; f++) {
    for (let row = 0; row <= content.rules.run.rows + 1; row++) {
      s.add(`health ${f}/${row}`, 'rival.health', { floor: f, row }, call(() => rivalHealthFor(f, row, content)));
      if (f >= 1 && f <= content.rules.run.floors && row >= 1 && row <= content.rules.run.rows) {
        for (const c of CHARACTERS) {
          s.add(`limits ${c} ${f}/${row}`, 'rival.limits', { characterId: c, floor: f, row }, call(() => ({ limits: depthLimits(c, f, row, content), budget: depthBudget(c, f, row, content) })));
        }
      }
    }
  }
  // Every bundled, contributed and Stage 5 snapshot.
  rivalsRaw.rivals.forEach((r, i) => check(`rivals.json ${i}`, r));
  fixture.rivals.forEach((r, i) => check(`stage5 ${i}`, r));
  ((contributedRaw as { rivals?: { rival: unknown }[] }).rivals ?? []).forEach((r, i) => check(`contributed ${i}`, r.rival));
  // Illegal snapshots: tests/run/legality.test.ts's probes, and every rival changed in ways no run allows.
  const kessaIds = content.cards.filter((c) => c.owner === 'kessa' || c.owner === 'neutral').map((c) => c.id);
  const varied = (c: string, n: number): string[] => {
    const ids = content.cards.filter((x) => x.owner === c || x.owner === 'neutral').map((x) => x.id);
    return Array.from({ length: n }, (_, i) => ids[i % ids.length]!);
  };
  const charCards = (c: string) => content.cards.filter((x) => x.owner === c).map((x) => x.id);
  const base = (over: Record<string, unknown>) => ({ characterId: 'kessa', floor: 1, row: 8, deck: kessaIds.slice(0, 4), bonus: {}, reloadMs: content.rules.reloadMs, name: 'x', ...over });
  const step = content.rules.durationStepMs;
  const cut = (id: string, d = -3 * step) => ({ cardId: id, durationDeltaMs: d });
  const up = (id: string) => ({ cardId: id, upgraded: true });
  const probes: Record<string, unknown>[] = [];
  for (let f = 1; f <= content.rules.run.floors; f++) {
    for (let r = content.rules.run.rivals.rows.from; r <= content.rules.run.rivals.rows.to; r++) {
      probes.push({ characterId: 'kessa', floor: f, row: r, deck: Array(40).fill(cut(kessaIds[1]!, -9 * step)), bonus: { might: 21, thorns: 42, energy: 21 }, reloadMs: content.rules.minReloadMs, name: 'Nice deck' });
      for (const c of CHARACTERS) {
        const lim = depthLimits(c, f, r, content);
        probes.push(base({ characterId: c, floor: f, row: r, deck: varied(c, lim.maxCards), bonus: { might: 21, thorns: 42, energy: 21 } }));
        probes.push(base({ characterId: c, floor: f, row: r, deck: varied(c, lim.maxCards + 1) }));
        for (const k of ['block', 'might', 'thorns', 'energy'] as const) {
          probes.push(base({ characterId: c, floor: f, row: r, deck: varied(c, 3), bonus: { [k]: lim.maxBonus[k] } }));
          probes.push(base({ characterId: c, floor: f, row: r, deck: varied(c, 3), bonus: { [k]: lim.maxBonus[k] + 1 } }));
        }
        probes.push(base({ characterId: c, floor: f, row: r, deck: varied(c, 3), reloadMs: lim.minReloadMs }));
        probes.push(base({ characterId: c, floor: f, row: r, deck: varied(c, 3), reloadMs: lim.minReloadMs - step }));
        probes.push(base({ characterId: c, floor: f, row: r, deck: varied(c, 3), bonus: lim.maxBonus, reloadMs: lim.minReloadMs }));
        probes.push(base({ characterId: c, floor: f, row: r, deck: [...Array(lim.maxUpgraded + 1)].map((_, i) => up(varied(c, 9)[i % 9]!)) }));
        probes.push(base({ characterId: c, floor: f, row: r, deck: [...Array(lim.maxUpgraded)].map((_, i) => up(varied(c, 9)[i % 9]!)) }));
        probes.push(base({ characterId: c, floor: f, row: r, deck: [cut(varied(c, 2)[0]!, lim.durationDeltaMs.min), cut(varied(c, 2)[1]!, lim.durationDeltaMs.max)] }));
        probes.push(base({ characterId: c, floor: f, row: r, deck: [cut(varied(c, 2)[0]!, lim.durationDeltaMs.min - step)] }));
        probes.push(base({ characterId: c, floor: f, row: r, deck: [cut(varied(c, 2)[0]!), cut(varied(c, 2)[0]!), cut(varied(c, 2)[0]!), cut(varied(c, 3)[2]!)] }));
      }
    }
  }
  // Reloads around the longest an event's rise allows (the upper bound of a raised reload), at the
  // first and the deepest floor.
  const rise = maxReloadRise(content);
  for (const f of [1, content.rules.run.floors]) {
    const r = content.rules.run.rivals.rows.to;
    for (const c of CHARACTERS) {
      for (let ms = content.rules.reloadMs - 2 * step; ms <= content.rules.reloadMs + rise + 2 * step; ms += step) {
        probes.push(base({ characterId: c, floor: f, row: r, deck: varied(c, 3), reloadMs: ms }));
      }
    }
  }
  const other = CHARACTERS.filter((c) => c !== 'kessa').map((c) => charCards(c)[0]!).filter(Boolean);
  probes.push(base({ deck: [other[0]] }), base({ bonus: { block: 1 } }), base({ deck: Array(content.rules.run.rivals.maxCopies + 1).fill(kessaIds[0]) }), base({ deck: [...Array(content.rules.run.rivals.maxCopies).fill(kessaIds[0]), up(kessaIds[0]!)] }));
  // Malformed snapshots.
  const good = rivalsRaw.rivals[0] as Record<string, unknown>;
  const malformed: unknown[] = [null, 5, 'x', [], {}, { ...good, extra: 1 }, { ...good, floor: 0 }, { ...good, floor: 1.5 }, { ...good, row: 99 }, { ...good, characterId: 'nobody' }, { ...good, deck: 'strike' }, { ...good, deck: [] }, { ...good, deck: ['nope'] }, { ...good, deck: [{ cardId: kessaIds[0] }] }, { ...good, deck: [{ cardId: kessaIds[0], upgraded: false }] }, { ...good, deck: [{ cardId: kessaIds[0], durationDeltaMs: 0 }] }, { ...good, bonus: null }, { ...good, bonus: { might: 0 } }, { ...good, bonus: { luck: 1 } }, { ...good, reloadMs: '3000' }, { ...good, reloadMs: 3050 }, { ...good, reloadMs: 99999 }, { ...good, name: 7 }, { ...good, name: '' }, { ...good, name: 'x'.repeat(500) }, { ...good, name: 'x'.repeat(MAX_RAW_RIVAL_NAME_LENGTH) }, { ...good, name: `😀${'x'.repeat(MAX_RAW_RIVAL_NAME_LENGTH - 1)}` }];
  for (const k of Object.keys(good)) {
    const m = { ...good };
    delete m[k];
    malformed.push(m);
    malformed.push({ ...good, [k]: null });
  }
  [...probes, ...malformed].forEach((p, i) => check(`probe ${i}`, p));
  // Each bundled rival moved, enriched or reassigned (the reason depends on which part is out of reach).
  const r = createRng(3, 3);
  defaultRivals.forEach((rv, i) => {
    if (i % (LARGE ? 1 : 5) !== 0) return;
    const lim = depthLimits(rv.characterId, rv.floor, rv.row, content);
    const bk = (['block', 'might', 'thorns', 'energy'] as const)[i % 4]!;
    const muts: unknown[] = [
      { ...rv, floor: 1, row: content.rules.run.rivals.rows.from },
      { ...rv, bonus: { ...rv.bonus, [bk]: lim.maxBonus[bk] + 1 + nextInt(r, 2) } },
      { ...rv, reloadMs: Math.max(1, rv.reloadMs - (1 + nextInt(r, 5)) * step) },
      { ...rv, deck: [...rv.deck, ...rv.deck.slice(0, 1 + nextInt(r, 8))] },
      { ...rv, deck: rv.deck.map((e) => (isUpgraded(e) ? e : upgradeInstance(e, content))) },
      { ...rv, deck: rv.deck.map((e, j) => (j % 3 === 0 ? { cardId: instanceCardId(e), ...(isUpgraded(e) ? { upgraded: true as const } : {}), durationDeltaMs: instanceDurationDeltaMs(e) - (1 + nextInt(r, 3)) * step } : e)) },
      { ...rv, characterId: CHARACTERS[(CHARACTERS.indexOf(rv.characterId) + 1) % CHARACTERS.length] },
      { ...rv, row: rv.row + 1 > content.rules.run.rivals.rows.to ? rv.row - 1 : rv.row + 1 },
    ];
    muts.forEach((m, j) => check(`rival ${i} change ${j}`, m));
  });
  // Names.
  const names: unknown[] = ['', ' ', 'Ada', '  Tamsin   Reed  ', 'x'.repeat(30), 'é'.repeat(25), 'é'.repeat(25), '😀'.repeat(25), '👩‍👩‍👧‍👦'.repeat(6), '🇫🇷🇩🇪🇮🇹'.repeat(8), 'a​b', '‮evil', 'tab\there', 'line\nbreak', 'zero\u0000width'.replace('\u0000', '‍'), 'Ⅻ ½ ٣', '️⃣', 'á́́́́́́́b', 'ᅟᅠㅤ', '­͏', '#1 rival!', 7, null, undefined, ['x'], 'A'.repeat(201), '각각각', '각'.repeat(9), 'ﷺ', '🏽', '👍🏽👍🏽', '\u{e0067}\u{e0062}', '🏴󠁧󠁢󠁳󠁣󠁴󠁿x'];
  names.forEach((n, i) => s.add(`name ${i}`, 'rival.name', { raw: n === undefined ? { undefined: true } : n }, call(() => sanitizeRivalName(n))));
  // Keys.
  defaultRivals.slice(0, 40).forEach((rv, i) => s.add(`key ${i}`, 'rival.key', { s: rv }, call(() => [rivalKey(rv), rivalSlotKey(rv)])));
  // Lists, merges, pools, contributed files.
  const list = defaultRivals.slice(0, 60);
  const listInputs: [string, unknown, number | null][] = [
    ['list', clone(list), null],
    ['list capped', clone(list), 10],
    ['list with duplicates', clone([...list.slice(0, 5), ...list.slice(0, 5)]), null],
    ['list with invalid', [...clone(list.slice(0, 5)), { nope: 1 }, null, clone(probes[1])], null],
    ['not a list', { rivals: [] }, null],
    ['null', null, null],
  ];
  for (const [label, raw, cap] of listInputs) s.add(label, 'rival.list', { raw, cap }, call(() => (cap === null ? validateRivalList(raw, content) : validateRivalList(raw, content, cap))));
  for (let i = 0; i < 12; i++) {
    const existing = defaultRivals.slice(i * 7, i * 7 + 10 + i);
    const incoming = [...defaultRivals.slice(i * 7 + 5, i * 7 + 20), ...defaultRivals.slice(0, 2)];
    const cap = [300, 12, 5, 0][i % 4]!;
    s.add(`merge ${i}`, 'rival.merge', { existing, incoming, cap }, call(() => mergeCollectedRivals(existing, incoming, cap, content)));
  }
  const pools: [string, unknown][] = [
    ['pool', rivalsRaw],
    ['pool small', { rivals: rivalsRaw.rivals.slice(0, 20) }],
    ['pool bad', { rivals: [...rivalsRaw.rivals.slice(0, 3), { nope: 1 }] }],
    ['pool duplicate', { rivals: [rivalsRaw.rivals[0], rivalsRaw.rivals[0]] }],
    ['pool extra key', { ...rivalsRaw, extra: 1 }],
    ['pool not object', [1]],
  ];
  for (const [label, raw] of pools) {
    s.add(label, 'rival.pool', { raw }, call(() => ({ valid: validateRivalPool(raw, content), loaded: call(() => loadRivalPool(raw, content)) })));
  }
  const contribs: [string, unknown][] = [
    ['contributed', contributedRaw],
    ['contributed made', { rivals: defaultRivals.slice(0, 30).map((rival, i) => ({ issue: i + 1, rival })) }],
    ['contributed four per slot', { rivals: [0, 1, 2, 3].map((i) => ({ issue: 10 + i, rival: { ...defaultRivals[0]!, name: `N${i}` } })) }],
    ['contributed bad issue', { rivals: [{ issue: 0, rival: defaultRivals[0] }, { issue: 1.5, rival: defaultRivals[1] }, { issue: 3, rival: defaultRivals[2] }, { issue: 3, rival: defaultRivals[3] }] }],
    ['contributed illegal', { rivals: [{ issue: 5, rival: probes[0] }, { issue: 6, rival: defaultRivals[4] }] }],
    ['contributed extra', { rivals: [{ issue: 5, rival: defaultRivals[4], x: 1 }] }],
    ['contributed not object', 'x'],
    ['contributed empty', { rivals: [] }],
  ];
  for (const [label, raw] of contribs) {
    s.add(label, 'rival.contributed', { raw }, call(() => ({ valid: validateContributedPool(raw, content), read: readContributedPool(raw, content), loaded: call(() => loadContributedPool(raw, content)) })));
  }
  for (let i = 0; i < 8; i++) {
    const generated = defaultRivals.slice(i * 20, i * 20 + 40);
    const contributed = defaultRivals.slice(i * 11, i * 11 + 15).map((rival, j) => ({ ...rival, name: `C${j}` }));
    const perSlot = [3, 1, 0, 5][i % 4]!;
    s.add(`combine ${i}`, 'rival.combine', { generated, contributed, perSlot }, call(() => combineRivalPools(generated, contributed, perSlot)));
  }
}

function suitePlan(): void {
  const s = suite('plan');
  const collectedSets = [defaultRivals.slice(0, 30), defaultRivals.filter((r) => r.floor === 2).slice(0, 25), defaultRivals.slice(100, 101)];
  for (let i = 0; i < 40 * K; i++) {
    const seed = i < 3 ? [0, 1, 0xffffffff][i]! : seedOf(51, i);
    const variants: [string, Record<string, unknown>][] = [
      ['none', {}],
      ['bundled', { bundled: 'default' }],
      ['collected', { collected: collectedSets[i % 3] }],
      ['both', { collected: collectedSets[(i + 1) % 3], bundled: 'default' }],
    ];
    for (const [label, spec] of variants) {
      if (label === 'collected' && i % 2 === 1 && !LARGE) continue;
      const pools = { collected: spec.collected as RivalSnapshot[] | undefined, bundled: spec.bundled === 'default' ? defaultRivals : undefined };
      const p: Record<string, unknown> = {};
      if (pools.collected) p.collected = pools.collected;
      if (pools.bundled) p.bundled = pools.bundled;
      s.add(`plan ${i} ${label}`, 'rival.plan', { seed, pools: spec }, call(() => {
        const planned = planRivals(seed, p, content);
        return { planned, nodes: rivalNodesOf(seed, content).map((n) => n.id), check: call(() => checkRivalSlots(seed, clone(planned), content)) };
      }));
    }
    // Saved slots that do not fit the seed.
    if (i % 4 === 0) {
      const planned = planRivals(seed, { bundled: defaultRivals }, content);
      const bad: unknown[] = [
        planned.slice(1),
        [...planned, planned[0]],
        planned.map((x, j) => (j === 0 ? { ...x, nodeId: 'r0l0' } : x)),
        planned.map((x, j) => (j === 0 ? { ...x, snapshot: null } : x)),
        planned.map((x, j) => (j === 0 ? { ...x, snapshot: { ...x.snapshot, floor: 3 } } : x)),
        planned.map((x, j) => (j === 0 ? { ...x, extra: 1 } : x)),
        planned.map((x, j) => (j === 0 ? { floor: x.floor, nodeId: x.nodeId } : x)),
        planned.map((x, j) => (j === 0 ? { ...x, source: 'stolen' } : x)),
        'x',
        null,
      ];
      bad.forEach((raw, j) => s.add(`slots ${i}/${j}`, 'rival.slots', { seed, raw }, call(() => checkRivalSlots(seed, raw, content))));
    }
  }
}

// ---------------------------------------------------------------------------
// 7. Run links
// ---------------------------------------------------------------------------

function rawLink(body: number[], version = 1): string {
  let h = 0x811c9dc5;
  for (const b of body) h = Math.imul(h ^ b, 0x01000193);
  h >>>= 0;
  const bytes = [...body, (h >>> 24) & 255, (h >>> 16) & 255, (h >>> 8) & 255, h & 255];
  return `cw${version}.${Buffer.from(bytes).toString('base64url')}`;
}
const ascii = (t: string): number[] => [...t].map((c) => c.charCodeAt(0));
function linkBody(name: number[], dict: string[], snaps: number[][]): number[] {
  return [name.length, ...name, dict.length, ...dict.flatMap((k) => [k.length, ...ascii(k)]), snaps.length, ...snaps.flat()];
}

function suiteLinks(): void {
  const s = suite('links');
  const fixture = JSON.parse(readFileSync(join(ROOT, 'tests/run/fixtures/stage5-links.json'), 'utf8')) as { links: { payload: string; name: string; snapshots: unknown[] }[] };
  const decode = (id: string, payload: unknown): void => s.add(id, 'link.decode', { payload: payload === undefined ? { undefined: true } : payload }, call(() => decodeRunLink(payload, content)));
  const encode = (id: string, snapshots: unknown, name: unknown): Out => {
    const out = call(() => encodeRunLink(snapshots as RivalSnapshot[], name, content));
    s.add(id, 'link.encode', { snapshots, name: name === undefined ? { undefined: true } : name }, out);
    return out;
  };
  fixture.links.forEach((l, i) => {
    decode(`stage5 ${i}`, l.payload);
    encode(`stage5 encode ${i}`, l.snapshots, l.name);
  });
  // Encoded here: one snapshot per floor and row for a character (what a full run shares), and smaller sets.
  const names: unknown[] = ['Tamsin Reed', '', '   ', 'é😀 名前', 'x'.repeat(250), null, 42, 'A‍B', '👩‍👩‍👧‍👦'.repeat(10)];
  const links: string[] = [];
  CHARACTERS.forEach((c, ci) => {
    for (let k = 0; k < 3 * K; k++) {
      const snaps: RivalSnapshot[] = [];
      for (let floor = 1; floor <= content.rules.run.floors; floor++) {
        for (let row = content.rules.run.rivals.rows.from; row <= content.rules.run.rivals.rows.to; row++) {
          const all = defaultRivals.filter((x) => x.characterId === c && x.floor === floor && x.row === row);
          if (all.length > 0 && (row + k) % (k + 1) === 0) snaps.push(all[(k + row) % all.length]!);
        }
      }
      const out = encode(`full ${c} ${k}`, snaps, names[(ci + k) % names.length]);
      if ('v' in out) {
        links.push(out.v as string);
        decode(`full ${c} ${k}`, out.v);
      }
    }
  });
  encode('too many', Array(21).fill(defaultRivals[0]), 'x');
  encode('same slot twice', [defaultRivals[0], defaultRivals[0]], 'x');
  encode('unknown card', [{ ...defaultRivals[0]!, deck: ['nope'] }], 'x');
  encode('empty', [], 'x');
  encode('illegal', [{ ...defaultRivals[0]!, bonus: { might: 50 } }], 'x');
  // Damage: every truncation and single-character change of a few links, white space, other text.
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  links.slice(0, 3 * K).forEach((link, li) => {
    for (let n = 0; n < link.length; n += li === 0 ? 1 : 7) decode(`cut ${li}/${n}`, link.slice(0, n));
    for (let i = 4; i < link.length; i += li === 0 ? 1 : 5) {
      const c = alphabet[(alphabet.indexOf(link[i]!) + 1 + (i % 60)) % 64]!;
      decode(`change ${li}/${i}`, link.slice(0, i) + c + link.slice(i + 1));
    }
    decode(`spaces ${li}`, `  ${link}\n`);
    decode(`nbsp ${li}`, ` ${link} `);
    decode(`inner space ${li}`, link.slice(0, 10) + ' ' + link.slice(10));
  });
  const kessa = [0, 1, 5, 30, 0, 1, 0];
  const strike = content.cards.find((c) => c.owner === 'kessa')!.id;
  const orrinCard = content.cards.find((c) => c.owner === 'orrin')!.id;
  const hostile: unknown[] = [
    42, null, '', undefined, 'https://example.com/#hello', 'cw1.abc+/=', 'cw1.ab cd', 'cw2.AAAA', 'cw0.AAAA', 'cw10.AAAA', 'CW1.AAAA', 'cw1', 'cw1.', 'cw.AAAA',
    `cw1.${'A'.repeat(8000)}`, 'x'.repeat(9000), `${' '.repeat(70)}cw1.AAAA`, 'cw1.AB', 'cw1.AAAAAAAAAAA', 'cw1.A', 'cw1.AAA=',
    // Lengths in UTF-16 units at the limits (an emoji is two), and a huge paste.
    `😀${'x'.repeat(MAX_LINK_LENGTH - 1)}`, `cw1.${'A'.repeat(MAX_LINK_LENGTH - 6)}😀`, `${' '.repeat(63)}😀${'x'.repeat(MAX_LINK_LENGTH)}`, 'x'.repeat(2_000_000),
    rawLink(linkBody(ascii('x'), [orrinCard], [kessa])),
    rawLink(linkBody(ascii('x'), ['not-a-card'], [kessa])),
    rawLink(linkBody(ascii('x'), [strike], [[0, 9, 5, 30, 0, 1, 0]])),
    rawLink(linkBody(ascii('x'), [strike], [[0, 1, 2, 30, 0, 1, 0]])),
    rawLink(linkBody(ascii('x'), [strike], [[0, 1, 5, 5, 0, 1, 0]])),
    rawLink(linkBody(ascii('x'), [strike], [[0, 1, 5, 99, 0, 1, 0]])),
    rawLink(linkBody(ascii('x'), [strike], [[0, 1, 5, 30, 1, 1, 1, 0]])),
    rawLink(linkBody(ascii('x'), [strike], [[0, 1, 5, 30, 2, 0xf4, 0x03, 1, 0]])),
    rawLink(linkBody(ascii('x'), [strike], [[0, 1, 5, 30, 2, 0xff, 0xff, 0xff, 0xff, 0x7f, 1, 0]])),
    rawLink(linkBody(ascii('x'), [strike], [[0, 1, 5, 30, 0, 0]])),
    rawLink(linkBody(ascii('x'), [strike], [[0, 1, 5, 30, 0, 41, ...Array(41).fill(0)]])),
    rawLink(linkBody(ascii('x'), [`${strike}~20000`], [kessa])),
    rawLink(linkBody(ascii('x'), [`${strike}~-5000`], [kessa])),
    rawLink(linkBody(ascii('x'), [`${strike}+`], [kessa])),
    rawLink(linkBody(ascii('x'), [`${strike}+~-300`], [kessa])),
    rawLink(linkBody(ascii('x'), [`${strike}~0`], [kessa])),
    rawLink(linkBody(ascii('x'), [`${strike}~0300`], [kessa])),
    rawLink(linkBody(ascii('x'), [`${strike}~-1000000`], [kessa])),
    rawLink(linkBody(ascii('x'), [strike], [[6, 1, 5, 30, 0, 1, 0]])),
    rawLink(linkBody(ascii('x'), [strike], [[0, 1, 5, 30, 0, 1, 7]])),
    rawLink(linkBody(ascii('x'), [strike], [[0, 1, 5, 30, 16, 1, 0]])),
    rawLink([...linkBody(ascii('x'), [strike], [kessa]), 0]),
    rawLink(linkBody(ascii('x'), [strike], [kessa, kessa])),
    rawLink(linkBody(ascii('x'), [strike], [])),
    rawLink([1, ...ascii('x'), 0, 0]),
    rawLink(linkBody(ascii('x'), [strike], Array.from({ length: 21 }, (_, i) => [0, 1 + (i % 3), 4 + (i % 5), 30, 0, 1, 0]))),
    rawLink(linkBody(ascii('x'), ['__proto__'], [kessa])),
    rawLink(linkBody(ascii('x'), ['constructor'], [kessa])),
    rawLink(linkBody(ascii('x'), [''], [kessa])),
    rawLink(linkBody(ascii('x'), [strike, strike], [kessa])),
    rawLink(linkBody(Array(201).fill(65), [strike], [kessa])),
    rawLink(linkBody([0xff, 0xfe], [strike], [kessa])),
    rawLink(linkBody([0xc0, 0x80], [strike], [kessa])),
    rawLink(linkBody([0xed, 0xa0, 0x80], [strike], [kessa])),
    rawLink(linkBody([0xf0, 0x9f, 0x98, 0x80], [strike], [kessa])),
    rawLink(linkBody([0xf4, 0x90, 0x80, 0x80], [strike], [kessa])),
    rawLink(linkBody([0xe2, 0x80, 0x8b, 0x41], [strike], [kessa])),
    rawLink(linkBody([0x00, 0x41], [strike], [kessa])),
    rawLink([1, ...ascii('x'), 1, 6, ...ascii(strike.padEnd(6, 'x').slice(0, 6)), 1, 0, 1, 5]),
    rawLink([0x80, 0x80, 0x80, 0x80, 0x80, 0x01]),
    rawLink([]),
    rawLink(linkBody(ascii('x'), [strike], [kessa]), 2),
  ];
  hostile.forEach((p, i) => decode(`hostile ${i}`, p));
}

// ---------------------------------------------------------------------------
// 8. Saves
// ---------------------------------------------------------------------------

function suiteSaves(runSaves: string[]): void {
  const s = suite('saves');
  const load = (id: string, text: unknown): void =>
    s.add(id, 'save.load', { text: text === undefined ? { undefined: true } : text }, call(() => {
      const r = deserializeRun(text as string, content);
      return r.ok ? { ok: true, state: r.state, again: serializeRun(r.state) } : r;
    }));
  const fixture = JSON.parse(readFileSync(join(ROOT, 'tests/run/fixtures/stage5-saves.json'), 'utf8')) as { saves: { save: string }[] };
  fixture.saves.forEach((x, i) => load(`stage5 ${i}`, x.save));
  runSaves.forEach((t, i) => {
    if (i % (LARGE ? 1 : 3) === 0) load(`run ${i}`, t);
  });
  // Refused saves.
  const text = fixture.saves[1]?.save ?? runSaves[0]!;
  const raw = JSON.parse(text) as Record<string, unknown>;
  const edit = (f: (r: Record<string, unknown>) => void): string => {
    const r = clone(raw);
    f(r);
    return JSON.stringify(r);
  };
  const actions = raw.actions as Record<string, unknown>[];
  const bad: unknown[] = [
    5, null, undefined, '', 'x'.repeat(300_001), 'not json', '[]', '{}',
    // Lengths in UTF-16 units at the limit (an emoji is two), and a huge file.
    'x'.repeat(MAX_SAVE_LENGTH), `😀${'x'.repeat(MAX_SAVE_LENGTH - 1)}`, 'x'.repeat(3_000_000),
    edit((r) => (r.check = r.check === '00000000' ? '00000001' : '00000000')),
    edit((r) => (r.format = 'other')),
    edit((r) => (r.version = 4)),
    edit((r) => (r.version = '5')),
    edit((r) => delete r.version),
    edit((r) => (r.extra = 1)),
    edit((r) => (r.seed = -1)),
    edit((r) => (r.seed = 1.5)),
    edit((r) => (r.seed = 2 ** 32)),
    edit((r) => (r.characterId = 'nobody')),
    edit((r) => (r.actions = {})),
    edit((r) => (r.actions = Array(2001).fill({ type: 'leaveShop' }))),
    edit((r) => (r.rivals = [])),
    edit((r) => (r.rivals = null)),
    edit((r) => ((r.rivals as Record<string, unknown>[])[0]!.nodeId = 'r0l0')),
    edit((r) => (((r.rivals as Record<string, unknown>[])[0]!.snapshot as Record<string, unknown>) = { ...((r.rivals as Record<string, unknown>[])[0]!.snapshot as object), bonus: { might: 40 } })),
    edit((r) => ((r.actions as unknown[])[0] = 5)),
    edit((r) => ((r.actions as unknown[])[0] = { type: 'fly' })),
    edit((r) => ((r.actions as unknown[])[0] = { type: 'draftPick', index: 0, extra: 1 })),
    edit((r) => ((r.actions as unknown[])[0] = { type: 'draftPick', index: '0' })),
    edit((r) => ((r.actions as unknown[])[0] = { type: 'draftPick' })),
    edit((r) => ((r.actions as unknown[])[0] = { type: 'draftPick', index: 99 })),
    edit((r) => ((r.actions as unknown[])[0] = { type: 'chooseNode', nodeId: 'r1l0' })),
    edit((r) => (r.actions as unknown[]).push({ type: 'reorderDeck', deck: ['x', { cardId: 'y', upgraded: 'yes' }] })),
    edit((r) => (r.actions as unknown[]).push({ type: 'reorderDeck', deck: [{ cardId: 'y', z: 1 }] })),
    edit((r) => (r.actions as unknown[]).push({ type: 'reorderDeck', deck: 'abc' })),
    edit((r) => (r.actions as unknown[]).push({ type: 'nextFloor' })),
    ...['a\u0000b', '\u0000', 'Ada\u202e', '  Ada  ', 'A rival', 'é😀', 'x'.repeat(30)].map((name) =>
      edit((r) => {
        const slot = (r.rivals as Record<string, unknown>[]).find((x) => x.snapshot);
        if (slot) slot.snapshot = { ...(slot.snapshot as object), name };
      }),
    ),
    edit((r) => (r.actions = (r.actions as unknown[]).slice(0, -1))),
    '{"format":"chainwright-run","version":5,"seed":1,"seed":2}',
    text.replace('"format"', '"__proto__":{},"format"'),
    ` ${text} `,
  ];
  if (actions.length > 3) bad.push(edit((r) => (r.actions = [(r.actions as unknown[])[1], (r.actions as unknown[])[0], ...(r.actions as unknown[]).slice(2)])));
  bad.forEach((t, i) => load(`refused ${i}`, t));
  // Hostile saves (the Stage 9 review): deep nesting (JSON.parse takes it; the port must too, and
  // refuse it as the reference does), subnormal numbers, a byte-order mark, lone surrogates, a
  // newer version.
  const deep = (n: number): string => '['.repeat(n) + ']'.repeat(n);
  const swap = (from: RegExp, to: string): string => text.replace(from, to);
  const hostile: [string, string][] = [
    ['deep arrays 1000', deep(1000)],
    ['deep arrays 5000', deep(5000)],
    ['deep arrays 100000', deep(100_000)],
    ['deep objects 20000', '{"a":'.repeat(20_000) + '1' + '}'.repeat(20_000)],
    ['deep in actions 3000', edit((r) => ((r.actions as unknown[])[0] = JSON.parse(deep(3000))))],
    ['deep in rivals 3000', edit((r) => (r.rivals = JSON.parse(deep(3000))))],
    ['deep unclosed', '['.repeat(50_000)],
    ['seed 5e-324', swap(/"seed":\d+/, '"seed":5e-324')],
    ['seed -5e-324', swap(/"seed":\d+/, '"seed":-5e-324')],
    ['seed 1e-400', swap(/"seed":\d+/, '"seed":1e-400')],
    ['seed 2.5e-324', swap(/"seed":\d+/, '"seed":2.5e-324')],
    ['seed 1e-310', swap(/"seed":\d+/, '"seed":1e-310')],
    ['version 5e-324', swap(/"version":\d+/, '"version":5e-324')],
    ['version 1.5e-310', swap(/"version":\d+/, '"version":1.5e-310')],
    ['index 5e-324', swap(/"index":\d+/, '"index":5e-324')],
    ['version 6', edit((r) => (r.version = 6))],
    ['version 999', edit((r) => (r.version = 999))],
    ['byte-order mark', `﻿${text}`],
    ['unknown key lone surrogate', text.replace('"format"', String.raw`"\ud800":1,"format"`)],
    ['unknown keys two lone surrogates', text.replace('"format"', String.raw`"\ud800":1,"\ud801":2,"format"`)],
    ['character lone surrogate', swap(/"characterId":"[a-z]+"/, String.raw`"characterId":"\udc00"`)],
  ];
  for (const name of [String.raw`a\ud800b`, String.raw`\udfff`, String.raw`x\ud83d`, String.raw`😀 ok`]) {
    hostile.push([`name ${name}`, text.replace(/("snapshot":\{[^}]*?"name":)"[^"]*"/, `$1"${name}"`)]);
  }
  for (const [id, t] of hostile) load(`hostile ${id}`, t);
  // Display names read from JSON text with lone surrogates (rivals.json, a save): the port cannot
  // hold a lone surrogate, so the strict parser's stand-in must sanitise as JavaScript does.
  const names = [String.raw`"a\ud800b"`, String.raw`"\udc00"`, String.raw`"\ud800"`, String.raw`"x😀y"`, String.raw`"\ud83d😀"`, String.raw`"a\ud800\ud801b"`, String.raw`"\ud800́e"`];
  for (const json of names) s.add(`json name ${json}`, 'json.name', { json }, call(() => sanitizeRivalName(JSON.parse(json))));
}

// ---------------------------------------------------------------------------
// 9. The tutorial
// ---------------------------------------------------------------------------

function suiteTutorial(): void {
  const s = suite('tutorial');
  const raw = JSON.parse(readFileSync(join(ROOT, 'content/tutorial.json'), 'utf8')) as Record<string, unknown>;
  const load = (id: string, r: unknown): void => s.add(id, 'tut.load', { raw: r }, call(() => loadTutorial(r, content)));
  load('bundled', raw);
  s.add('default', 'tut.default', {}, call(() => ({ tutorial: defaultTutorial, texts: tutorialTexts(defaultTutorial) })));
  // Mutations of the tutorial file: every field of every lesson, step, task and other section.
  const muts: [string, (r: Record<string, unknown>) => void][] = [];
  const walk = (v: unknown, path: (string | number)[], depth: number): void => {
    if (depth > 6 || v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      v.forEach((x, i) => {
        if (i < 3) walk(x, [...path, i], depth + 1);
      });
      if (v.length > 0) muts.push([`${path.join('.')} emptied`, (r) => (get(r, path) as unknown[]).splice(0)]);
      return;
    }
    for (const k of Object.keys(v)) {
      muts.push([`${[...path, k].join('.')} removed`, (r) => delete (get(r, path) as Record<string, unknown>)[k]]);
      const x = (v as Record<string, unknown>)[k];
      muts.push([`${[...path, k].join('.')} changed`, (r) => ((get(r, path) as Record<string, unknown>)[k] = typeof x === 'string' ? (x.length > 0 ? `${x} {nope} 7 seven` : 7) : typeof x === 'number' ? -x - 1 : typeof x === 'boolean' ? 'yes' : 'x')]);
      walk(x, [...path, k], depth + 1);
    }
    muts.push([`${path.join('.')} extra key`, (r) => ((get(r, path) as Record<string, unknown>).bogus = 1)]);
  };
  const get = (r: unknown, path: (string | number)[]): unknown => path.reduce<unknown>((x, p) => (x as Record<string | number, unknown>)[p], r);
  walk(raw, [], 0);
  muts.forEach(([label, f], i) => {
    if (!LARGE && i % 2 === 1) return;
    const r = clone(raw);
    f(r);
    load(label, r);
  });
  for (const r of [null, 5, [], {}, { lessons: [] }]) load(`bad ${JSON.stringify(r)}`, r);
  // Lessons: orders, judgements, fights and their coach moments.
  const t = defaultTutorial;
  t.lessons.forEach((lesson, li) => {
    s.add(`lesson ${li} orders`, 'tut.orders', { lesson: li }, call(() => ({ fights: lessonFights(lesson), all: allOrders(lesson.deck), satisfying: satisfyingOrders(lesson, content) })));
    const orders = allOrders(lesson.deck);
    orders.forEach((order, oi) => {
      if (oi > 8 * K && oi % 5 !== 0) return;
      s.add(`lesson ${li} order ${oi}`, 'tut.order', { lesson: li, order }, call(() => ({
        judge: lesson.task ? judgeOrder(lesson.task, order, content) : null,
        task: lesson.task ? judgeTask(lesson.task, forecastPass(order, content)) : null,
        plans: lessonFights(lesson).map((f) => planLessonFight(lesson, f, order, content)),
      })));
    });
    // A deck without any card the task names: never met (nothing to judge is not success).
    if (lesson.task && lesson.task.goal.kind !== 'noFizzle') {
      const named = lesson.task.goal.cards;
      const without = lesson.deck.filter((id) => !named.includes(id));
      const order = without.length > 0 ? without : [content.cards.find((x) => !named.includes(x.id))!.id];
      s.add(`lesson ${li} order without named cards`, 'tut.order', { lesson: li, order }, call(() => ({
        judge: judgeOrder(lesson.task!, order, content),
        task: judgeTask(lesson.task!, forecastPass(order, content)),
        plans: lessonFights(lesson).map((f) => planLessonFight(lesson, f, order, content)),
      })));
    }
    // The pieces one at a time (triggers and targets of every step, against the starting order).
    s.add(`lesson ${li} pieces`, 'tut.pieces', { lesson: li }, call(() => {
      const result = lessonBattle(lesson, lesson.deck, content);
      return lessonFights(lesson).map((f) => {
        const endMs = lessonEndMs(lesson, f, result);
        return {
          endMs,
          steps: lesson.steps.map((st) => ({
            t: call(() => triggerTime(st.trigger, result, endMs, content)),
            target: call(() => resolveTarget(st.target, { a: lesson.deck, b: lesson.opponent.deck })),
            missing: call(() => resolveTarget(st.target, { a: [], b: [] })),
          })),
        };
      });
    }));
  });
  // Text: placeholders, filling, written numbers, decimals.
  s.add('placeholders', 'tut.placeholders', {}, call(() => {
    const table = rulesPlaceholders(content);
    return { table, texts: Object.keys(table).map((k) => placeholderText(k, content)) };
  }));
  const texts = [
    ...tutorialTexts(t).map((x) => x.text),
    '{reload} {cost:nope} {duration:strike} {cost:strike} {} {a:b:c} {{x}} {cost:Strike}',
    'one two three ten twelve twenty 3 ٣ ¾ Ⅻ IV iv XIV mix MIX vi I II ninth first once',
    'gain one each second; drops by one; one energy; one of them; no one; one-two; One Energy',
    'Ⅳ⑤𝟘𝟙 ２ 10,000 1.5 -3 +4 0x10',
    'zero Zero ZERO hundreds thousand million eleven thirteen fifteen eighteen nineties',
    '{duration:quick-jab} plays in 0.5 seconds',
    'a one two　three',
    '',
  ];
  texts.forEach((text, i) => {
    s.add(`text ${i}`, 'tut.text', { text }, call(() => ({ names: placeholderNames(text), problems: placeholderProblems(text, content), filled: call(() => fillText(text, content)), numbers: writtenNumbers(text) })));
  });
  for (const ms of [0, 1, 100, 999, 1000, 1500, 2000, 2500, 3000, 12000, 30000, 100, 50, 1001, 123456, -500, -1000]) {
    s.add(`seconds ${ms}`, 'tut.seconds', { ms }, call(() => [secondsWords(ms), decimal(ms, 1000), decimal(ms, 100), decimal(ms, 10)]));
  }
}

// ---------------------------------------------------------------------------
// 10. Events: every choice of every event from several starting states
// ---------------------------------------------------------------------------

function injectEvent(s: RunState, eventId: string): RunState {
  const ids = selectableNodes(s);
  const nodes = ids.map((id) => s.map.nodes.find((n) => n.id === id)!).filter(Boolean);
  const node = nodes.find((n) => n.type === 'event') ?? nodes[0] ?? s.map.nodes[0]!;
  return {
    ...s,
    path: [...s.path, node.id],
    event: {
      nodeId: node.id,
      eventId,
      choice: null,
      outcomes: [],
      step: null,
      queue: [],
      lastTargets: [],
      rng: createRng(s.seed, RUN_STREAM.eventRandom + nodeKey(node)),
      chances: 0,
      log: [],
      done: false,
    },
    seenEvents: [...s.seenEvents, eventId],
    phase: 'event',
  };
}

function suiteEvents(mapStates: RunState[]): void {
  const s = suite('events');
  const events = eventsOf(content);
  // Several starting states per character, from different floors and decks.
  const starts: RunState[] = [];
  for (const c of CHARACTERS) {
    const mine = mapStates.filter((x) => x.characterId === c);
    const n = LARGE ? 12 : 3;
    for (let i = 0; i < n && mine.length > 0; i++) starts.push(mine[Math.floor(((i + 0.5) * mine.length) / n)]!);
  }
  // At the shortest reload already, and one step above it: a change of reload stops at the minimum.
  const step = content.rules.durationStepMs;
  starts.push({ ...starts[0]!, reloadMs: content.rules.minReloadMs }, { ...starts[1]!, reloadMs: content.rules.minReloadMs + step });
  let n = 0;
  starts.forEach((start, si) => {
    for (const def of events) {
      for (let choice = 0; choice <= def.choices.length; choice++) {
        const r = createRng(si * 1000 + choice, 8);
        let state = injectEvent(start, def.id);
        const enc = new ReplayEncoder(content);
        const lines: string[][] = [enc.start({ id: `event ${n++} ${def.id} ${choice} from ${si}`, p: 'replay', a: { state: null } }, state)];
        // The start state is given whole (the header's a.state is filled by the runner from the pairs).
        const steps: unknown[] = [{ type: 'chooseEventOption', index: choice }];
        let k = 0;
        const act = (a: unknown): boolean => {
          try {
            state = applyAction(state, a as RunAction, content);
            lines.push(enc.step(++k, a, state));
            return true;
          } catch (e) {
            if (errOf(e).kind !== 'RunError') throw e;
            lines.push(enc.refused(++k, a, e));
            return false;
          }
        };
        // Before choosing: leaving is refused.
        act({ type: 'leaveEvent' });
        if (act(steps[0])) coverage.choice(def.id, choice);
        else {
          // An unavailable choice: try the first available one instead, so the rest still runs.
          const ok = currentEvent(state, content)!.choices.find((c) => c.available);
          if (!ok) {
            finishReplay(s, lines);
            continue;
          }
          if (act({ type: 'chooseEventOption', index: ok.index })) coverage.choice(def.id, ok.index);
        }
        act({ type: 'chooseEventOption', index: 0 });
        for (let guard = 0; guard < 60 && state.phase !== 'over' && state.phase !== 'map'; guard++) {
          if (state.phase === 'event') {
            const ev = currentEvent(state, content)!;
            if (ev.done) {
              act({ type: 'leaveEvent' });
              continue;
            }
            const step = ev.step;
            if (!step) break;
            if (step.kind === 'fight') act({ type: 'startFight' });
            else if (step.kind === 'takeCard') {
              if (guard === 1) act({ type: 'takeEventCard', index: step.offer.length });
              act({ type: 'takeEventCard', index: nextInt(r, step.offer.length) });
            } else {
              const el = pendingCardChoice(state, content)!.eligible;
              const notEl = state.deck.findIndex((_, i) => !el.includes(i));
              if (guard <= 1 && notEl >= 0) act({ type: 'pickEventCard', index: notEl });
              if (guard <= 1) act({ type: 'leaveEvent' });
              if (state.deck.length > 1 && guard === 0) act({ type: 'reorderDeck', deck: [...state.deck.slice(1), state.deck[0]] });
              act({ type: 'pickEventCard', index: el[nextInt(r, el.length)]! });
            }
          } else if (state.phase === 'fight') act({ type: 'finishFight' });
          else if (state.phase === 'reward') act(nextInt(r, 2) === 0 ? { type: 'skipReward' } : { type: 'takeReward', index: 0 });
          else if (state.phase === 'encounter') act({ type: 'startFight' });
          else break;
        }
        finishReplay(s, lines);
      }
    }
  });
}

function finishReplay(s: SuiteWriter, lines: string[][]): void {
  const head = JSON.parse(lines[0]![0]!) as Record<string, unknown>;
  head.n = lines.length - 1;
  lines[0]![0] = JSON.stringify(head);
  s.group(lines);
}

// ---------------------------------------------------------------------------
// 11. Whole runs (recorded in workers)
// ---------------------------------------------------------------------------

async function recordRuns(): Promise<RunJobResult[]> {
  const jobs: RunJob[] = [];
  const perChar = 50 * K;
  CHARACTERS.forEach((c) => {
    for (let i = 0; i < perChar; i++) {
      const seed = seedOf(1000 + CHARACTERS.indexOf(c), i);
      const bot = i % 2 === 0 ? 'naive' : 'sensible';
      jobs.push({ kind: 'bot', id: `bot ${c} ${bot} ${i}`, seed, character: c, bot, rivals: i % 10 === 9 ? 'none' : 'default' });
    }
    for (let i = 0; i < 4 * K; i++) {
      const seed = seedOf(2000 + CHARACTERS.indexOf(c), i);
      jobs.push({ kind: 'random', id: `random ${c} ${i}`, seed, character: c, greedy: i % 2 === 0, rngSeed: seed ^ 0x5bd1e995 });
    }
  });
  // Longest first (sensible bots) so the workers finish together.
  const idx = jobs.map((_, i) => i).sort((a, b) => Number(jobs[b]!.kind === 'bot' && (jobs[b] as { bot: string }).bot === 'sensible') - Number(jobs[a]!.kind === 'bot' && (jobs[a] as { bot: string }).bot === 'sensible'));
  const per: number[][] = Array.from({ length: THREADS }, () => []);
  idx.forEach((j, i) => per[i % THREADS]!.push(j));
  const workerUrl = new URL('./record-runs.ts', import.meta.url);
  const parts = await Promise.all(
    per.map(
      (ids) =>
        new Promise<RunJobResult[]>((res, rej) => {
          const w = new Worker(workerUrl, { workerData: { jobs: ids.map((i) => jobs[i]!) }, execArgv: process.execArgv });
          w.once('message', res);
          w.once('error', rej);
        }),
    ),
  );
  const out: RunJobResult[] = new Array(jobs.length);
  per.forEach((ids, t) => ids.forEach((i, k) => (out[i] = parts[t]![k]!)));
  return out;
}

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const t0 = performance.now();
  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT)) if (f.endsWith('.jsonl.gz') || f === 'manifest.json') rmSync(join(OUT, f));
  writeFileSync(join(OUT, '.gdignore'), '');
  // Runs first (in workers): their decks feed the battles and their states the events.
  const runs = await recordRuns();
  const tRuns = performance.now();
  const fights = runs.flatMap((r) => r.fights);
  const mapStates = runs.flatMap((r) => r.mapStates);

  suiteJs();
  suiteRng();
  suiteDraft();
  suiteMaps();
  const decks = suiteBattles(fights);
  suiteForecast(decks);
  suiteContent();
  suiteLegality();
  suitePlan();
  suiteLinks();
  suiteSaves(runs.map((r) => r.save));
  suiteTutorial();
  suiteEvents(mapStates);
  const sr = suite('runs');
  for (const r of runs) sr.group(r.lines);
  // The screens' words (Stage 10): godot/view against src/ui.
  viewSuites(suite, runs.map((r) => r.save), content, LARGE);

  for (const s of suites) await s.close();
  const missing = coverage.missing();
  if (missing.length > 0) {
    console.error(`The goldens do not exercise all of the content (scripts/godot/golden-coverage.ts):\n  ${missing.join('\n  ')}`);
    process.exit(1);
  }
  const manifest = {
    about: 'Golden values from the TypeScript rules, for godot/tests/parity.gd. Generated by scripts/godot/make-golden.ts; never committed.',
    set: LARGE ? 'large' : 'default',
    suites: suites.map((s) => ({ name: s.name, cases: s.cases })),
  };
  writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
  const steps = runs.reduce((t, r) => t + r.steps, 0);
  console.log(`Golden set "${manifest.set}" written to ${OUT} in ${((performance.now() - t0) / 1000).toFixed(1)}s (runs ${((tRuns - t0) / 1000).toFixed(1)}s on ${THREADS} threads):`);
  for (const s of suites) console.log(`  ${s.name.padEnd(10)} ${String(s.cases).padStart(6)} cases`);
  console.log(`  (${runs.length} runs, ${steps} recorded steps)`);
  const cv = coverage;
  console.log(`  coverage: ${cv.battles} battles; ${cv.played.size} cards played, ${cv.playedUpgraded.size} upgraded; ${cv.enemies.size} enemies; ${cv.choices.size} event choices; ${cv.ops.size} ops, ${cv.refs.size} value references, ${cv.condMet.size}/${cv.condFailed.size} conditions met/failed: nothing missing`);
}

await main();

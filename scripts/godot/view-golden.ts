// Golden values for the Godot port of the web version's pure view helpers (Stage 10): the words and
// numbers the screens show. Called by make-golden.ts after the rules suites, with the recorded runs'
// saves; the Godot runner replays them through godot/view/*.gd (godot/tests/view_probes.gd).
//
// Two suites:
//  - views: single cases (formatting, card marks, card text, event words, the fight log and its
//    effects plan for recorded fights, the deck forecast notes, the after-fight move-on rule).
//  - viewruns: every recorded bot run replayed action by action, with what each run screen would
//    say after every step (top bar, map, forecast, fight, recap, rest, shop, event, floor, summary).
import {
  applyAction,
  battleOf,
  currentFight,
  deckFizzles,
  deserializeRun,
  fightOpponent,
  floorCount,
  playerExtras,
  REORDER_PHASES,
  restHealAmount,
  rivalNodeCounts,
  selectableNodes,
  shopView,
  upgradeableSlots,
  bossOf,
  getNode,
  type FightRecord,
  type RunAction,
  type RunState,
} from '../../src/run';
import {
  forecastPass,
  stateAt,
  type BattleResult,
  type CardDef,
  type Content,
  type DeckEntry,
} from '../../src/sim';
import { afterFightLabel, bonusWords, deckLine, describeNode, draftProgress, eliteStoodInForRival, extrasSummary, fightOutcome, fizzleFlag, floorClearedView, healthPercent, mapTitle, placeBar, recapFight, runBrief, runSummary } from '../../src/ui/runView';
import { cardView, durationDeltaWords, formatDurationDelta, nameWithMarks } from '../../src/ui/cardView';
import { cardMetaLine, conditionName, conditionOffLabel, conditionOnLabel, costWords, energyAmount, formatClock, formatCost, formatEnergy, formatSeconds, splitCardText } from '../../src/ui/format';
import { curveDescription, forecastNotes, forecastSummary, readsHealth, tileAriaLabel } from '../../src/ui/forecastView';
import { buildLog, floatsFor, visibleLog } from '../../src/ui/battleLog';
import { advanceClock, bannerText, chargedSlotAt, healGlow, healthTrail, linkedSlotsAt, liveCues, planEffects, type Cue, type FxMode, type FxPlan } from '../../src/ui/combatFx';
import { layoutMap, mapView, nodeLabel, nodeTypeName, nodeTypeWord } from '../../src/ui/mapLayout';
import { layoutRow, moveItem, tileDensity } from '../../src/ui/layout';
import { letGo, moveHeld, newResultMove, noPoint, openedByHand, pointAt, restartBeat, tickResultMove, type PointHow } from '../../src/ui/resultMove';
import { eventLogLine, eventScreen, fightWords } from '../../src/ui/eventView';
import { pickWords, removalRows, upgradeRows } from '../../src/ui/pickerView';
import { removalStatus, shopItemStatus, shopRulesLine, upgradeStatus } from '../../src/ui/shopView';
import { opponentRole, rivalFightView, rivalNodesNote } from '../../src/ui/rivalView';
import { createRunWithSlots } from '../../src/run/run';
import { call, type SuiteWriter } from './golden-lib';

type Suite = (name: string) => SuiteWriter;

/** A cue with its fields in one fixed order (the Godot port builds them in this order). */
const cueOut = (c: Cue): unknown => ({
  kind: c.kind, side: c.side, from: c.from, slot: c.slot, start: c.start, dur: c.dur, impact: c.impact, amount: c.amount, extra: c.extra,
  mag: c.mag, tone: c.tone, flash: c.flash, label: c.label, index: c.index, seed: c.seed, eventIndex: c.eventIndex,
});
const planOut = (p: FxPlan): unknown => ({ ...p, cues: p.cues.map(cueOut) });

/** The event screen's model as data (the pick words' action function as the action per row). */
function eventOut(s: RunState, content: Content): unknown {
  const m = eventScreen(s, content);
  if (!m) return null;
  const st = m.stage;
  if (st.kind !== 'pickCard') return m;
  const op = s.event!.step!.kind === 'chooseCard' ? (s.event!.step as { op: string }).op : null;
  return {
    ...m,
    stage: {
      kind: st.kind,
      op,
      words: { title: st.words.title, hint: st.words.hint, confirms: st.words.confirms },
      remaining: st.remaining,
      filterText: st.filterText,
      rows: st.rows,
      actions: st.rows.map((r) => (r.eligible ? st.words.action(r.card, r.after) : null)),
    },
  };
}

/** What every run screen would show for this state, in named parts. */
export function uiParts(s: RunState, content: Content): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const fizzles = deckFizzles(s, content);
  out.bar = {
    brief: runBrief(s, content),
    place: placeBar(s, content),
    deck: deckLine(s.deck, content, playerExtras(s, content)),
    extras: extrasSummary(s, content),
    fizzle: fizzleFlag(fizzles.length),
    draft: draftProgress(s),
    rivals: s.phase === 'draft' ? null : rivalNodesNote(rivalNodeCounts(s)),
    healthPct: healthPercent(s.health, s.maxHealth),
  };
  if (s.phase === 'map') {
    const boss = bossOf(s, content);
    const sel = selectableNodes(s);
    const v = mapView(s.map, s.path, sel);
    out.map = {
      title: mapTitle(s.floor, floorCount(content), boss.name),
      view: v,
      describe: sel.map((id) => describeNode(s, getNode(s, id), content)),
      labels: s.map.nodes.map((n) => nodeLabel(n, v.status[n.id]!, false, boss.name)),
      across: layoutMap(s.map, 'across', 1180),
      up: layoutMap(s.map, 'up', 360),
    };
  } else out.map = null;
  if (REORDER_PHASES.includes(s.phase) && s.deck.length > 0) {
    const extras = { ...playerExtras(s, content), health: Math.max(1, s.health), maxHealth: s.maxHealth };
    const cards = s.deck.map((e) => cardView(e, content));
    const f = forecastPass(s.deck, extras, content);
    const notes = forecastNotes(cards, f, content, extras);
    out.forecast = {
      notes,
      summary: forecastSummary(cards, f),
      curve: curveDescription(cards, f),
      readsHealth: readsHealth(s.deck, content),
      aria: notes.map((n, i) => tileAriaLabel(i, cards.length, cards[i]!, n, cards[i]!.marks.label)),
    };
  } else out.forecast = null;
  const fight = s.phase === 'fight' ? currentFight(s) : null;
  out.fight = fight ? { label: afterFightLabel(fight), role: opponentRole(fightOpponent(fight, content)) } : null;
  const rec = recapFight(s);
  if (rec) {
    const opp = fightOpponent(rec, content);
    out.recap = {
      outcome: fightOutcome(rec, s.map.rows, content),
      stoodIn: eliteStoodInForRival(s, rec),
      rival: opp.rival ? rivalFightView(opp.rival, content) : null,
      bonus: bonusWords(battleOf(rec, content).input.b.bonus),
    };
  } else out.recap = null;
  out.rest = s.phase === 'rest' ? { heal: restHealAmount(s, content), rows: upgradeRows(s.deck, upgradeableSlots(s), content) } : null;
  if (s.phase === 'shop') {
    const v = shopView(s, content)!;
    out.shop = {
      items: v.items.map((it) => shopItemStatus(it)),
      removal: removalStatus(v.removal),
      upgrade: upgradeStatus(v.upgrade),
      rules: shopRulesLine(v),
      removalRows: removalRows(s.deck, v.removal, content),
      upgradeRows: upgradeRows(s.deck, upgradeableSlots(s), content),
    };
  } else out.shop = null;
  out.event = eventOut(s, content);
  out.floor = floorClearedView(s, content);
  out.summary = s.phase === 'over' ? runSummary(s, content) : null;
  return out;
}

/** One recorded fight: its log, floating labels, effects plans and the effects clock. */
function fightCase(record: FightRecord, content: Content): unknown {
  const r: BattleResult = battleOf(record, content);
  const opp = fightOpponent(record, content);
  const log = buildLog(r.events, {
    names: { a: 'You', b: opp.name },
    plays: { a: r.schedule.a.plays, b: r.schedule.b.plays },
    content,
    decks: { a: r.input.a.deck, b: r.input.b.deck },
    maxHealth: { a: r.input.a.maxHealth, b: r.input.b.maxHealth },
  });
  const n = r.events.length;
  const floats: unknown[] = [];
  for (let i = 0; i < n; i += 7) floats.push(floatsFor(r.events, i, i + 5));
  const visible = [0, Math.floor(n / 3), Math.floor(n / 2), n].map((k) => visibleLog(log, k, 9).map((l) => l.eventIndex));
  const plans: Record<string, unknown> = {};
  const clocks: Record<string, number[]> = {};
  for (const mode of ['full', 'reduced', 'off'] as FxMode[]) {
    const p = planEffects(r, { content, mode });
    plans[mode] = planOut(p);
    const ticks: number[] = [];
    let ft = Math.max(0, r.endMs - 300);
    for (let k = 0; k < 400 && ft < (mode === 'off' ? r.endMs : p.finaleEnd); k++) {
      ft = advanceClock(p, r.endMs, ft, 16.7 * (1 + (k % 3)), k % 2 ? 2 : 1, mode);
      ticks.push(ft);
    }
    clocks[mode] = ticks;
  }
  const full = planEffects(r, { content, mode: 'full' });
  const times = Array.from({ length: 12 }, (_, i) => Math.round((full.finaleEnd * i) / 11));
  const samples = times.map((t) => {
    const v = stateAt(r, Math.min(t, r.endMs), content);
    return {
      t,
      live: liveCues(full, t).map((c) => c.seed),
      trail: healthTrail(full.drops.a, t, v.a.health),
      trailCalm: healthTrail(full.drops.b, t, v.b.health, true),
      glow: healGlow(full.gains.a, t),
      linked: linkedSlotsAt(full, 'a', v.eventCount),
      charged: [chargedSlotAt(full, 'a', v.eventCount), chargedSlotAt(full, 'b', v.eventCount)],
    };
  });
  const both = r.events.filter((e) => e.kind === 'defeated').length > 1;
  return { log, floats, visible, plans, clocks, samples, banner: bannerText(r.winner, r.endReason, both) };
}

/** The pure helpers on their own. */
function miscCases(s: SuiteWriter, content: Content, decks: DeckEntry[][]): void {
  const nums = [0, 1, 49, 99, 100, 101, 950, 999, 1000, 1050, 1999, 2000, 4150, 59999, 60000, 75300, 599999, 3600000, -5, 12345];
  s.add('format numbers', 'v.format', { nums }, call(() => nums.map((x) => [formatEnergy(x), energyAmount(x), formatSeconds(x), formatClock(x), formatDurationDelta(x), durationDeltaWords(x)])));
  const costs: (number | 'all')[] = [0, 1, 2, 3, 'all'];
  s.add('format costs', 'v.costs', { costs }, call(() => costs.map((c) => [formatCost(c), costWords(c)])));
  for (const card of content.cards) {
    const variants: DeckEntry[] = [card.id];
    if (card.upgrade) variants.push({ cardId: card.id, upgraded: true });
    variants.push({ cardId: card.id, durationDeltaMs: -300 }, { cardId: card.id, durationDeltaMs: 500 });
    if (card.upgrade) variants.push({ cardId: card.id, upgraded: true, durationDeltaMs: -200 });
    s.add(`card ${card.id}`, 'v.card', { entries: variants }, call(() =>
      variants.map((e) => {
        const v = cardView(e, content);
        const cond = v.conditional?.condition;
        return { marks: v.marks, name: nameWithMarks(v), meta: cardMetaLine(v), split: splitCardText(v.text), cond: cond ? [conditionName(cond), conditionOnLabel(cond), conditionOffLabel(cond)] : null };
      }),
    ));
  }
  const ops = ['removeCard', 'upgradeCard', 'duplicateCard', 'transformCard', 'changeDuration'] as const;
  for (const op of ops) {
    for (const amount of op === 'changeDuration' ? [-300, 200, 0, null] : [null]) {
      s.add(`pick words ${op} ${amount}`, 'v.pickWords', { op, amount }, call(() => {
        const w = pickWords(op, amount);
        const c = cardView(content.cards[0]!.id, content);
        const upgraded = content.cards.find((x) => x.upgrade)!;
        const after = cardView({ cardId: upgraded.id, upgraded: true }, content);
        return { title: w.title, hint: w.hint, confirms: w.confirms, actions: [w.action(c, null), w.action(c, after)], card: c.id, after: upgraded.id };
      }));
    }
  }
  const effects = [
    { kind: 'fight' }, { kind: 'elite' }, { kind: 'fight', standardRewards: true }, { kind: 'elite', enemyBonus: { block: 3, might: 1 } },
    { kind: 'fight', enemyBonus: { energy: 1 }, standardRewards: true }, { kind: 'elite', enemyBonus: {} },
  ];
  for (const e of effects) s.add(`fight words ${JSON.stringify(e)}`, 'v.fightWords', { effect: e }, call(() => fightWords(e as never)));
  const someCard = content.cards[0]!.id;
  const up = content.cards.find((x) => x.upgrade)!.id;
  const logs: unknown[] = [
    { kind: 'health', amount: 0 }, { kind: 'health', amount: 7 }, { kind: 'health', amount: -4 },
    { kind: 'maxHealth', amount: 5 }, { kind: 'maxHealth', amount: -3 }, { kind: 'gold', amount: 30 }, { kind: 'gold', amount: -25 },
    { kind: 'cardAdded', entry: someCard, slot: 4 }, { kind: 'cardRemoved', entry: { cardId: up, upgraded: true } },
    { kind: 'cardUpgraded', before: up, after: { cardId: up, upgraded: true } }, { kind: 'cardDuplicated', entry: someCard, slot: 2 },
    { kind: 'cardTransformed', before: someCard, after: up }, { kind: 'durationChanged', before: someCard, after: { cardId: someCard, durationDeltaMs: -200 } },
    { kind: 'durationChanged', before: someCard, after: someCard }, { kind: 'startingBonus', bonus: { block: 2 } }, { kind: 'startingBonus', bonus: {} },
    { kind: 'reload', before: 3000, after: 2500 }, { kind: 'chance', roll: 1 },
    { kind: 'fight', enemyId: content.enemies[0]!.id, won: true }, { kind: 'fight', enemyId: content.enemies[1]!.id, won: false },
  ];
  s.add('event log lines', 'v.eventLog', { log: logs }, call(() => logs.map((l) => eventLogLine(l as never, content) ?? null)));
  const bonuses = [null, {}, { block: 3 }, { might: 1, energy: 2 }, { block: 1, might: 2, thorns: 3, energy: 1 }, { thorns: 0 }];
  s.add('bonus words', 'v.bonus', { bonuses }, call(() => bonuses.map((b) => bonusWords(b as never))));
  const types = ['combat', 'elite', 'rival', 'rest', 'event', 'shop', 'boss'] as const;
  s.add('node words', 'v.nodeWords', { types }, call(() => types.map((t) => [nodeTypeWord(t), nodeTypeName(t)])));
  const widths = [0, 10, 19, 20, 39, 40, 91, 92, 300];
  s.add('tile density', 'v.density', { widths }, call(() => widths.map((w) => tileDensity(w))));
  s.add('move item', 'v.move', {}, call(() => [moveItem([1, 2, 3, 4, 5], 0, 4), moveItem([1, 2, 3], 2, 0), moveItem([1, 2, 3], 5, 1), moveItem([1, 2, 3], 1, 9), moveItem([1, 2, 3], 1, -2)]));
  // The after-fight move-on rule: scripted frames.
  const scripts: { over: boolean; paused: boolean; pin: string | null; how: PointHow; dt: number; restart?: boolean; hand?: boolean }[][] = [];
  const hows: PointHow[] = ['hover', 'focus', 'keyfocus', 'pin'];
  for (let k = 0; k < 24; k++) {
    const steps = [];
    for (let i = 0; i < 30; i++) {
      const x = (k * 31 + i * 17) % 23;
      steps.push({ over: i > (k % 5), paused: x === 3 || x === 4, pin: x % 6 === 0 ? 'a:1' : x % 7 === 0 ? 'b:0' : null, how: hows[(k + i) % 4]!, dt: [16, 33, 100, 250, 0][(i + k) % 5]!, restart: x === 11, hand: k % 6 === 5 && i === 20 });
    }
    scripts.push(steps);
  }
  scripts.forEach((steps, k) => {
    s.add(`result move ${k}`, 'v.resultMove', { steps }, call(() => {
      let st = newResultMove();
      let point = noPoint();
      const out: unknown[] = [];
      for (const f of steps) {
        const p = f.pin ? { side: f.pin[0] as 'a' | 'b', slot: Number(f.pin[2]) } : null;
        point = pointAt(point, p, f.how);
        if (f.restart) st = restartBeat(st);
        if (f.hand) st = openedByHand(st);
        const held = moveHeld({ paused: f.paused, point, parked: false, hidden: false });
        const r = tickResultMove(st, f.over, held, f.dt);
        st = r.state;
        out.push([st.waitedMs, st.done, r.open, held]);
        if (f.paused && f.pin === null) point = letGo(point);
      }
      return out;
    }));
  });
  // The deck forecast's notes for decks the runs played with, at full health and hurt.
  decks.forEach((deck, k) => {
    const healths: ({ health: number; maxHealth: number } | Record<string, never>)[] = [{}, { health: 20, maxHealth: 60 }, { health: 3, maxHealth: 60 }];
    const extras = { ...healths[k % 3]!, ...(k % 4 === 1 ? { bonus: { thorns: 2 } } : {}), ...(k % 5 === 2 ? { reloadMs: 2500 } : {}) };
    const px = 0.1 + (k % 7) * 0.013;
    s.add(`forecast notes ${k}`, 'v.forecast', { deck, extras, px }, call(() => {
      const cards: CardDef[] = deck.map((e) => cardView(e, content));
      const f = forecastPass(deck, extras, content);
      const notes = forecastNotes(cards, f, content, extras);
      return { notes, summary: forecastSummary(cards, f), curve: curveDescription(cards, f), reads: readsHealth(deck, content), row: layoutRow(cards.map((c) => c.durationMs), f.passLengthMs - f.reloadStartMs, px) };
    }));
  });
}

/** Write the view suites. `saves` are the recorded runs' saves (bot runs first). */
export function viewSuites(suite: Suite, saves: string[], content: Content, large: boolean): void {
  const states: RunState[] = [];
  for (const text of saves) {
    const r = deserializeRun(text, content);
    if (r.ok) states.push(r.state);
  }
  const s = suite('views');
  const decks: DeckEntry[][] = [];
  states.forEach((st, i) => {
    for (const f of st.history) if ((f.floor + f.row + i) % 3 === 0) decks.push([...f.deck]);
  });
  miscCases(s, content, decks.filter((_, i) => i % (large ? 1 : 4) === 0));
  // Fights: a sample of every run's fights.
  let n = 0;
  states.forEach((st, i) => {
    st.history.forEach((f, k) => {
      if ((i + k) % (large ? 2 : 6) !== 0) return;
      s.add(`fight ${i}.${k}`, 'v.fight', { record: f }, call(() => fightCase(f, content)));
      n++;
    });
  });
  void n;
  // Whole runs, step by step.
  const sr = suite('viewruns');
  saves.forEach((text, i) => {
    const raw = JSON.parse(text) as { seed: number; characterId: string; rivals: unknown; actions: RunAction[] };
    let state = createRunWithSlots(raw.seed, raw.characterId as never, raw.rivals as never, content);
    const prev = new Map<string, string>();
    const pairs = (st: RunState, full: boolean): string[] => {
      const out: string[] = [];
      for (const [k, v] of Object.entries(uiParts(st, content))) {
        const t = JSON.stringify(call(() => v));
        if (full || prev.get(k) !== t) out.push(k, t);
        prev.set(k, t);
      }
      return out;
    };
    const lines: string[][] = [[JSON.stringify({ id: `viewrun ${i} ${raw.characterId} ${raw.seed}`, p: 'viewreplay', a: { create: { seed: raw.seed, characterId: raw.characterId, rivals: raw.rivals } } }), ...pairs(state, true)]];
    raw.actions.forEach((a, k) => {
      state = applyAction(state, a, content);
      lines.push([JSON.stringify({ step: k + 1, a }), ...pairs(state, false)]);
    });
    const head = JSON.parse(lines[0]![0]!) as Record<string, unknown>;
    head.n = lines.length - 1;
    lines[0]![0] = JSON.stringify(head);
    sr.group(lines);
  });
}

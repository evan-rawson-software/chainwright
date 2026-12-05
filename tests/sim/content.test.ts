// Content: the JSON matches DESIGN.md section 4 and validation rejects bad data.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  cardPool,
  defaultContent,
  getCard,
  loadContent,
  passLengthMs,
  resolveCard,
  validateContent,
  validateDeck,
  type CardDef,
  type Op,
  type Value,
} from '../../src/sim';

const design = readFileSync(new URL('../../docs/DESIGN.md', import.meta.url), 'utf8');

interface DesignRow {
  owner: string;
  name: string;
  rarity: string;
  type: string;
  cost: string;
  duration: string;
  text: string;
}

/** Parse the card tables of DESIGN.md section 4 (4.1 to 4.4, and 4.6 to 4.8). */
function designRows(): DesignRow[] {
  const rows: DesignRow[] = [];
  let owner: string | null = null;
  for (const line of design.split('\n')) {
    const h = /^### 4\.\d (\w+)/.exec(line);
    if (h) owner = h[1] === 'Neutral' ? 'neutral' : h[1] === 'Upgrades' ? null : h[1]!.toLowerCase();
    else if (line.startsWith('## ') && owner) owner = line.startsWith('## 4.') ? owner : null;
    if (!owner || !line.startsWith('| ') || line.startsWith('| Card ')) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length !== 6) continue;
    const [name, rarity, type, cost, duration, text] = cells as [string, string, string, string, string, string];
    rows.push({ owner, name, rarity, type, cost, duration, text });
  }
  return rows;
}

interface UpgradeRow {
  name: string;
  cost: string;
  duration: string;
  text: string;
}

/** Parse the upgrade table of DESIGN.md section 4.5. */
function upgradeRows(): UpgradeRow[] {
  const rows: UpgradeRow[] = [];
  let inside = false;
  for (const line of design.split('\n')) {
    if (line.startsWith('#')) inside = line.startsWith('### 4.5 Upgrades');
    if (!inside || !line.startsWith('| ') || line.startsWith('| Card ')) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length !== 4) continue;
    const [name, cost, duration, text] = cells as [string, string, string, string];
    rows.push({ name, cost, duration, text });
  }
  return rows;
}

const durationToMs = (s: string): number => {
  const [whole, frac = '0'] = s.split('.');
  return Number(whole) * 1000 + Number(frac.padEnd(3, '0'));
};

describe('cards.json matches DESIGN.md section 4', () => {
  const rows = designRows();

  it('the design has 180 card rows and the content has 180 cards', () => {
    expect(rows).toHaveLength(180);
    expect(defaultContent.cards).toHaveLength(180);
  });

  it('cards are grouped by owner: the original 54, the 54 added in Stage 3 Part B, then the 72 of Stage 6 in table order', () => {
    const owners = (cards: CardDef[]) => cards.map((c) => c.owner).filter((o, i, a) => i === 0 || a[i - 1] !== o);
    expect(owners(defaultContent.cards.slice(0, 54))).toEqual(['kessa', 'orrin', 'nettle', 'neutral']);
    expect(owners(defaultContent.cards.slice(54, 108))).toEqual(['kessa', 'orrin', 'nettle', 'neutral']);
    expect(owners(defaultContent.cards.slice(108))).toEqual(['vex', 'brakka', 'odalys']);
    // DESIGN.md 4.9: after the existing content, in the order the tables give.
    expect(defaultContent.cards.slice(108).map((c) => c.name)).toEqual(rows.filter((r) => ['vex', 'brakka', 'odalys'].includes(r.owner)).map((r) => r.name));
  });

  it('every design row matches its card exactly (name, owner, rarity, type, cost, duration, text)', () => {
    for (const row of rows) {
      const card = defaultContent.cards.find((c) => c.name === row.name);
      expect(card, row.name).toBeDefined();
      expect({
        owner: card!.owner,
        rarity: card!.rarity,
        type: card!.type,
        cost: String(card!.cost),
        durationMs: card!.durationMs,
        text: card!.text,
      }).toEqual({
        owner: row.owner,
        rarity: row.rarity.toLowerCase(),
        type: row.type.toLowerCase(),
        cost: row.cost,
        durationMs: durationToMs(row.duration),
        text: row.text,
      });
    }
  });

  it('ids are stable kebab-case of the name', () => {
    for (const c of defaultContent.cards) {
      expect(c.id).toBe(c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
    }
  });

  it('counts per owner and rarity match the design totals', () => {
    const count = (owner: string, rarity?: string): number =>
      defaultContent.cards.filter((c) => c.owner === owner && (!rarity || c.rarity === rarity)).length;
    for (const ch of ['kessa', 'orrin', 'nettle', 'vex', 'brakka', 'odalys']) {
      expect([count(ch), count(ch, 'common'), count(ch, 'uncommon'), count(ch, 'rare')]).toEqual([24, 11, 8, 5]);
    }
    expect([count('neutral'), count('neutral', 'common'), count('neutral', 'uncommon'), count('neutral', 'rare')]).toEqual([
      36, 17, 12, 7,
    ]);
    // The totals line of section 4 says the same.
    expect(design).toContain('Totals before Stage 6: 108 cards — 72 character cards (24 each: 11 common, 8 uncommon, 5 rare) and');
    expect(design).toContain('Stage 6 adds 72 more character cards (sections 4.6 to\n4.8), for 180.');
  });

  // Every number in the text (digits, and "twice"/"three times"/"six times"/"half") must appear in
  // the structured effect, and vice versa.
  const WORD_NUMBERS: [RegExp, number][] = [
    [/\btwice\b/g, 2],
    [/\bthree times\b/g, 3],
    [/\bfour times\b/g, 4],
    [/\bfive times\b/g, 5],
    [/\bsix times\b/g, 6],
    [/\bhalf\b/g, 2],
  ];
  const textNumbers = (text: string): number[] => {
    const out = (text.match(/\d+/g) ?? []).map(Number);
    for (const [re, n] of WORD_NUMBERS) for (const _ of text.matchAll(re)) out.push(n);
    return out.sort((x, y) => x - y);
  };
  const structuredNumbers = (card: CardDef): number[] => {
    const out: number[] = [];
    const walk = (v: unknown, key?: string): void => {
      if (typeof v === 'number') out.push(v);
      else if (Array.isArray(v)) v.forEach((x) => walk(x));
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
      void key;
    };
    walk(card.effect);
    if (card.conditional) walk(card.conditional);
    if (card.spendLimit !== undefined) out.push(card.spendLimit);
    return out.sort((x, y) => x - y);
  };

  it.each(defaultContent.cards.map((c) => [c.id, c] as const))('%s: structured numbers match the text', (_, card) => {
    expect(structuredNumbers(card)).toEqual(textNumbers(card.text));
  });

  it.each(defaultContent.cards.map((c) => [c.id, c] as const))('%s+: upgraded structured numbers match the upgraded text', (id) => {
    const up = resolveCard({ cardId: id, upgraded: true });
    expect(structuredNumbers(up)).toEqual(textNumbers(up.text));
  });

  it('conditional lines use the keyword named in the text (base and upgraded)', () => {
    for (const c of [...defaultContent.cards, ...defaultContent.cards.map((x) => resolveCard({ cardId: x.id, upgraded: true }))]) {
      const kind = c.conditional?.condition.kind;
      const text = c.text;
      expect(kind === 'link', c.id).toBe(/Link \(after/.test(text));
      expect(kind === 'opener', c.id).toBe(/Opener:/.test(text));
      expect(kind === 'closer', c.id).toBe(/Closer:/.test(text));
      expect(kind === 'hasBlock', c.id).toBe(/If you have Block/.test(text));
      expect(kind === 'enemyPoisoned', c.id).toBe(/If the enemy is Poisoned/.test(text));
      expect(kind === 'energyAtLeast', c.id).toBe(/or more energy/.test(text));
      expect(kind === 'bloodied', c.id).toBe(/Bloodied:/.test(text));
      if (c.conditional) expect(c.conditional.mode === 'instead', c.id).toBe(/instead\.$/.test(text));
      const link = c.conditional?.condition;
      if (link?.kind === 'link') expect(text).toContain(`Link (after ${link.after[0]!.toUpperCase()}${link.after.slice(1)})`);
    }
  });
});

describe('value sources (DESIGN.md 3.4) are named in the text', () => {
  const refsOf = (c: CardDef): Set<string> => {
    const refs = new Set<string>();
    JSON.stringify([c.effect, c.conditional ?? null], (k, v) => {
      if (k === 'ref') refs.add(v as string);
      return v;
    });
    return refs;
  };
  const WORDING: Record<string, RegExp> = {
    reloads: /for each Reload/,
    cardsBefore: /for each (\d+ )?cards? before this one/,
    nextCost: /the next card's cost/,
    thorns: /your Thorns/,
    chain: /for each Chain/,
    enemyPoison: /the enemy's Poison/,
    energySpent: /for each energy spent/,
    missingHealth: /health you are missing/,
  };
  const all = [...defaultContent.cards, ...defaultContent.cards.map((c) => resolveCard({ cardId: c.id, upgraded: true }))];

  it.each(Object.keys(WORDING))('%s: used exactly by the cards whose text names it (base and upgraded)', (ref) => {
    for (const c of all) expect(refsOf(c).has(ref), `${c.name}: ${c.text}`).toBe(WORDING[ref]!.test(c.text));
  });

  it('each of the four new value sources appears on at least three cards', () => {
    for (const ref of ['reloads', 'cardsBefore', 'nextCost', 'thorns']) {
      expect(defaultContent.cards.filter((c) => refsOf(c).has(ref)).length, ref).toBeGreaterThanOrEqual(3);
    }
  });

  it('the design describes each new value source in section 3.4', () => {
    for (const s of ['**Reload:**', '**Cards before:**', "**Next card's cost:**", '**Your Thorns:**', '**Missing health:**']) expect(design).toContain(s);
  });

  it('missing health and Bloodied (Stage 6) are used by Brakka’s cards only, and each by several', () => {
    const bloodied = defaultContent.cards.filter((c) => c.conditional?.condition.kind === 'bloodied');
    const missing = defaultContent.cards.filter((c) => refsOf(c).has('missingHealth'));
    expect(bloodied.length).toBeGreaterThanOrEqual(5);
    expect(missing.length).toBeGreaterThanOrEqual(5);
    for (const c of [...bloodied, ...missing]) expect(c.owner, c.id).toBe('brakka');
    expect(design).toContain('| **Bloodied** | Your health is at or below half your maximum. |');
  });
});

describe('cards.json upgrades match DESIGN.md section 4.5', () => {
  const rows = upgradeRows();

  it('the design has 180 upgrade rows, one per card, in content order', () => {
    expect(rows.map((r) => r.name)).toEqual(defaultContent.cards.map((c) => `${c.name}+`));
  });

  it('every upgrade row matches the upgraded card exactly (cost, duration, text)', () => {
    for (const row of rows) {
      const base = defaultContent.cards.find((c) => `${c.name}+` === row.name)!;
      const up = resolveCard({ cardId: base.id, upgraded: true });
      expect({ name: up.name, cost: String(up.cost), durationMs: up.durationMs, text: up.text }, row.name).toEqual({
        name: row.name,
        cost: row.cost,
        durationMs: durationToMs(row.duration),
        text: row.text,
      });
    }
  });

  it('an upgrade never changes type, owner, rarity or keyword', () => {
    for (const c of defaultContent.cards) {
      const up = resolveCard({ cardId: c.id, upgraded: true });
      expect([up.id, up.type, up.owner, up.rarity, up.conditional?.condition.kind], c.id).toEqual([
        c.id,
        c.type,
        c.owner,
        c.rarity,
        c.conditional?.condition.kind,
      ]);
      if (c.conditional?.condition.kind === 'link') expect(up.conditional?.condition).toEqual(c.conditional.condition);
    }
  });

  // Every upgrade is a real improvement: at least one number better, none worse. Numbers are
  // compared position by position, so the upgrade must keep the base card's shape.
  type Leaf = { path: string; value: number; better: 'higher' | 'lower' };
  const normValue = (v: Value): unknown =>
    typeof v === 'number' ? v : { ref: v.ref, mul: v.mul ?? 1, div: v.div ?? 1, add: v.add ?? 0 };
  const normOps = (ops: readonly Op[]): unknown =>
    ops.map((o) => {
      if (!('amount' in o)) return o;
      const out: Record<string, unknown> = { ...o, amount: normValue(o.amount) };
      if (o.op === 'damage') out.hits = o.hits ?? 1;
      return out;
    });
  const leaves = (card: CardDef): Leaf[] => {
    const out: Leaf[] = [];
    const walk = (v: unknown, path: string, lower: boolean): void => {
      if (typeof v === 'number') out.push({ path, value: v, better: lower ? 'lower' : 'higher' });
      else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, lower));
      else if (v && typeof v === 'object') {
        const rec = v as Record<string, unknown>;
        for (const [k, x] of Object.entries(rec)) {
          // Lower is better for health lost, an energy threshold and a divisor.
          const low = lower || rec.op === 'loseHealth' || rec.kind === 'energyAtLeast' || k === 'div';
          walk(x, `${path}.${k}`, low);
        }
      }
    };
    if (typeof card.cost === 'number') out.push({ path: 'cost', value: card.cost, better: 'lower' });
    out.push({ path: 'durationMs', value: card.durationMs, better: 'lower' });
    if (card.spendLimit !== undefined) out.push({ path: 'spendLimit', value: card.spendLimit, better: 'higher' });
    walk(normOps(card.effect), 'effect', false);
    if (card.conditional) {
      walk(card.conditional.condition, 'condition', false);
      walk(normOps(card.conditional.effect), 'conditional', false);
    }
    return out;
  };
  const shape = (card: CardDef): string =>
    JSON.stringify([card.cost === 'all', normOps(card.effect), card.conditional ? [card.conditional.condition, card.conditional.mode, normOps(card.conditional.effect)] : null], (_k, v) =>
      typeof v === 'number' ? '#' : v,
    );

  it.each(defaultContent.cards.map((c) => [c.id] as const))('%s+ is better in at least one number and worse in none', (id) => {
    const base = getCard(id);
    const up = resolveCard({ cardId: id, upgraded: true });
    expect(shape(up)).toBe(shape(base));
    const b = leaves(base);
    const u = leaves(up);
    expect(u.map((l) => l.path)).toEqual(b.map((l) => l.path));
    let better = 0;
    b.forEach((l, i) => {
      const nu = u[i]!.value;
      const sign = l.better === 'higher' ? Math.sign(nu - l.value) : Math.sign(l.value - nu);
      expect(sign, `${id} ${l.path}: ${l.value} -> ${nu}`).toBeGreaterThanOrEqual(0);
      if (sign > 0) better++;
    });
    expect(better).toBeGreaterThan(0);
  });

  it('upgrades vary in form: some cost less, some are faster, some change only their numbers', () => {
    const ups = defaultContent.cards.map((c) => c.upgrade!);
    expect(ups.filter((u) => u.cost !== undefined).length).toBeGreaterThanOrEqual(3);
    expect(ups.filter((u) => u.durationMs !== undefined).length).toBeGreaterThanOrEqual(3);
    expect(ups.filter((u) => u.conditional !== undefined).length).toBeGreaterThanOrEqual(3);
    // Cost only ever drops by one, and only where it was 2 or more.
    for (const c of defaultContent.cards) {
      const cost = c.upgrade!.cost;
      if (cost !== undefined) expect([c.id, c.cost]).toEqual([c.id, (cost as number) + 1]);
      if (cost !== undefined) expect(c.cost as number).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('characters and enemies', () => {
  it('has the six characters in their fixed order, with the starting health the design gives', () => {
    expect(defaultContent.characters.map((c) => [c.id, c.name, c.title, c.startingHealth])).toEqual([
      ['kessa', 'Kessa', 'the Duelist', 60],
      ['orrin', 'Orrin', 'the Warden', 60],
      ['nettle', 'Nettle', 'the Apothecary', 60],
      ['vex', 'Vex', 'the Conduit', 56],
      ['brakka', 'Brakka', 'the Reaver', 64],
      ['odalys', 'Odalys', 'the Tactician', 59],
    ]);
    // Sections 4.6 to 4.8 give each new character's identity and starting health together.
    const flat = design.replace(/\s+/g, ' ');
    for (const c of defaultContent.characters.slice(3)) expect(flat).toContain(`${c.identity} Starting health ${c.startingHealth}.`);
    for (const c of defaultContent.characters) expect(design).toContain(c.identity);
  });

  it('keeps the six Stage 1 enemies as the early and middle tiers of floor 1', () => {
    const tier = (t: string) =>
      defaultContent.enemies.filter((e) => (e.floor ?? 1) === 1 && e.kind === 'normal' && e.tier === t).map((e) => e.name);
    expect(tier('early')).toEqual(['Rust Warden', 'Gutter Fencer', 'Bog Witch']);
    expect(tier('middle')).toEqual(['Scrap Golem', 'Cinder Acolyte', 'Pale Sentinel']);
  });

  it('floor 1 has 3 normal enemies per tier, floors 2 and 3 have 2; each floor 3 elites and 2 bosses; all with known cards and a plan (DESIGN.md 5.1, 5.2)', () => {
    expect(defaultContent.rules.run.floors).toBe(3);
    const count = (floor: number, kind: string, tier?: string) =>
      defaultContent.enemies.filter((e) => (e.floor ?? 1) === floor && e.kind === kind && (tier === undefined || e.tier === tier)).length;
    const roster = (f: number) => [count(f, 'normal', 'early'), count(f, 'normal', 'middle'), count(f, 'normal', 'late'), count(f, 'elite'), count(f, 'boss')];
    expect(roster(1)).toEqual([3, 3, 3, 3, 2]);
    expect(roster(2)).toEqual([2, 2, 2, 3, 2]);
    expect(roster(3)).toEqual([2, 2, 2, 3, 2]);
    expect(defaultContent.enemies).toHaveLength(36);
    for (const e of defaultContent.enemies) {
      expect(e.deck.length).toBeGreaterThanOrEqual(4);
      expect(validateDeck(e.deck).ok).toBe(true);
      expect(e.plan.length).toBeGreaterThan(10);
      if (e.kind !== 'normal') {
        expect(e.tier, e.id).toBeUndefined();
        expect(e.bonus, `${e.id} has a starting bonus`).toBeDefined();
      }
    }
  });

  it('rules hold the design constants', () => {
    expect(defaultContent.rules).toMatchObject({
      startingEnergy: 2000,
      energyRegenPerMs: 1,
      reloadMs: 3000,
      pulseMs: 1000,
      blockDecay: 2,
      poisonDecay: 1,
      overtimeStartMs: 40000,
      safetyStopMs: 120000,
      draft: {
        offerSize: 3,
        openingPicks: 6,
        poolWeights: { character: 60, neutral: 40 },
        rarityWeights: { common: 60, uncommon: 30, rare: 10 },
      },
    });
  });
});

describe('validation', () => {
  const base = () => JSON.parse(JSON.stringify({
    cards: defaultContent.cards,
    characters: defaultContent.characters,
    enemies: defaultContent.enemies,
    rules: defaultContent.rules,
  }));

  it('accepts the bundled content', () => {
    expect(validateContent(base()).ok).toBe(true);
  });

  const reject = (mutate: (c: ReturnType<typeof base>) => void, msg: RegExp): void => {
    const c = base();
    mutate(c);
    const r = validateContent(c);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toMatch(msg);
    expect(() => loadContent(c)).toThrow(msg);
  };

  it('rejects unknown ops, conditions, refs and fields', () => {
    reject((c) => (c.cards[0].effect[0].op = 'explode'), /unknown op/);
    reject((c) => (c.cards[0].conditional.condition.kind = 'sometimes'), /unknown condition/);
    reject((c) => (c.cards[7].effect[0].amount.ref = 'mood'), /ref/);
    reject((c) => (c.cards[0].flavour = 'x'), /unknown field "flavour"/);
  });

  it('rejects bad shapes and values', () => {
    reject((c) => (c.cards[0].cost = 1.5), /cost/);
    reject((c) => (c.cards[0].cost = 'some'), /cost/);
    reject((c) => (c.cards[0].durationMs = 50), /durationMs/);
    reject((c) => (c.cards[0].durationMs = 550), /durationMs/);
    reject((c) => (c.cards[0].owner = 'bob'), /owner/);
    reject((c) => (c.cards[0].rarity = 'mythic'), /rarity/);
    reject((c) => (c.cards[0].type = 'spell'), /type/);
    reject((c) => (c.cards[0].effect = []), /non-empty/);
    reject((c) => (c.cards[0].effect[0].amount = -1), /amount/);
    reject((c) => (c.cards[0].id = 'Quick Jab'), /kebab/);
    reject((c) => (c.cards = {}), /cards: expected an array/);
    reject((c) => (c.rules.reloadMs = 2.5), /rules.reloadMs/);
    reject((c) => (c.characters[0].startingHealth = 0), /startingHealth/);
  });

  it('rejects duplicate ids and unknown card ids in enemy decks', () => {
    reject((c) => (c.cards[1].id = c.cards[0].id), /duplicate/);
    reject((c) => c.enemies[0].deck.push('missing-card'), /unknown card id "missing-card"/);
    reject((c) => (c.enemies[0].deck = []), /non-empty/);
  });

  it('rejects bad enemy kinds, tiers and starting bonuses', () => {
    reject((c) => (c.enemies[0].kind = 'minion'), /kind/);
    reject((c) => delete c.enemies[0].tier, /needs a tier/);
    reject((c) => (c.enemies[0].tier = 'final'), /needs a tier/);
    reject((c) => (c.enemies[9].tier = 'late'), /only normal enemies have a tier/);
    reject((c) => (c.enemies[9].bonus = { block: -1 }), /bonus.block/);
    reject((c) => (c.enemies[9].bonus = { shield: 3 }), /unknown field "shield"/);
    reject((c) => (c.enemies[9].bonus = 5), /bonus: expected an object/);
    reject((c) => (c.enemies = c.enemies.filter((e: { kind: string }) => e.kind !== 'boss')), /at least 1 boss/);
    reject((c) => (c.enemies = c.enemies.filter((e: { tier?: string }) => e.tier !== 'late')), /tier "late"/);
  });

  it('rejects missing and malformed upgrades', () => {
    const card = (c: ReturnType<typeof base>, id: string) => c.cards.find((x: { id: string }) => x.id === id);
    reject((c) => delete c.cards[0].upgrade, /card "quick-jab".upgrade: required/);
    reject((c) => (c.cards[0].upgrade = 'better'), /upgrade: expected an object/);
    reject((c) => delete c.cards[0].upgrade.text, /upgrade.text: required/);
    reject((c) => (c.cards[0].upgrade = { text: 'Deal 4 damage.' }), /upgrade: changes nothing/);
    reject((c) => (c.cards[0].upgrade.type = 'guard'), /upgrade: unknown field "type"/);
    reject((c) => (c.cards[0].upgrade.owner = 'orrin'), /upgrade: unknown field "owner"/);
    reject((c) => (c.cards[0].upgrade.name = 'Quicker Jab'), /upgrade: unknown field "name"/);
    reject((c) => (card(c, 'strike').upgrade.durationMs = 1000), /upgrade.durationMs: same as the base card/);
    reject((c) => (card(c, 'strike').upgrade.durationMs = 50), /card "strike".upgrade.durationMs: must be an integer >= 100/);
    reject((c) => (card(c, 'strike').upgrade.cost = -1), /upgrade.cost/);
    reject((c) => (card(c, 'strike').upgrade.cost = 'all'), /cannot change to or from "all"/);
    reject((c) => (card(c, 'strike').upgrade.effect = [{ op: 'explode' }]), /upgrade.effect\[0\].op: unknown op/);
    reject((c) => (card(c, 'strike').upgrade.effect = []), /upgrade.effect: expected a non-empty array/);
    reject((c) => (card(c, 'strike').upgrade.spendLimit = 3), /spendLimit: only allowed with cost "all"/);
    reject(
      (c) => (card(c, 'strike').upgrade.conditional = { condition: { kind: 'opener' }, mode: 'instead', effect: [{ op: 'damage', amount: 9 }] }),
      /no conditional line/,
    );
    reject((c) => (card(c, 'riposte').upgrade.conditional.condition = { kind: 'link', after: 'skill' }), /keep the base card's keyword/);
    reject((c) => (card(c, 'bide').upgrade.conditional.condition = { kind: 'hasBlock' }), /keep the base card's keyword/);
    reject((c) => (card(c, 'echo').upgrade.effect = [{ op: 'repeatPrevious' }, { op: 'prime' }]), /repeatPrevious must be the card's only op/);
  });

  it('rejects a reload below the minimum in the rules', () => {
    reject((c) => (c.rules.reloadMs = 900), /rules.reloadMs: must be at least rules.minReloadMs/);
    reject((c) => delete c.rules.minReloadMs, /rules.minReloadMs/);
  });

  it('rejects a bad spend limit', () => {
    const overload = (c: ReturnType<typeof base>) => c.cards.find((x: { id: string }) => x.id === 'overload');
    reject((c) => (overload(c).spendLimit = 0), /spendLimit/);
    reject((c) => (c.cards[0].spendLimit = 3), /only allowed with cost "all"/);
  });

  it('rejects bad run rules', () => {
    reject((c) => (c.rules.run.rows = 2), /rules.run.rows/);
    reject((c) => (c.rules.run.maxNodesPerRow = 5), /maxNodesPerRow <= lanes/);
    reject((c) => (c.rules.run.eliteRows = { from: 6, to: 4 }), /eliteRows/);
    reject((c) => (c.rules.run.restRows = { from: 1, to: 4 }), /restRows/);
    reject((c) => (c.rules.run.tierRows.late = { from: 6, to: 8 }), /row 6 must be in exactly one tier/);
    reject((c) => (c.rules.run.tierRows.late = { from: 8, to: 8 }), /row 7 must be in exactly one tier/);
    reject((c) => (c.rules.run.restHealPercent = 101), /restHealPercent/);
    reject((c) => (c.rules.run.rewardRarityWeights.boss = { common: 0, uncommon: 0, rare: 0 }), /rewardRarityWeights.boss/);
    reject((c) => (c.rules.run.nodeWeights.combat = 0), /nodeWeights/);
    reject((c) => delete c.rules.run, /rules.run/);
  });

  it('rejects bad Stage 3 run rules and enemy floors (DESIGN.md 5.2)', () => {
    reject((c) => (c.rules.run.floors = 0), /rules.run.floors/);
    reject((c) => (c.rules.run.floors = 5), /rules.run.floors/);
    reject((c) => delete c.rules.run.nodeWeights.shop, /nodeWeights/);
    reject((c) => (c.rules.run.nodeWeights.portal = 3), /unknown field "portal"/);
    reject((c) => (c.rules.run.shopRows = { from: 1, to: 8 }), /shopRows/);
    reject((c) => (c.rules.run.eventRows = { from: 2, to: 9 }), /eventRows/);
    reject((c) => (c.rules.run.minShops = -1), /minShops/);
    reject((c) => (c.rules.run.gold.elite = { min: 50, max: 40 }), /gold.elite/);
    reject((c) => delete c.rules.run.gold.boss, /gold.boss/);
    reject((c) => (c.rules.run.startingGold = -5), /startingGold/);
    reject((c) => (c.rules.run.shop.prices.rare = 'lots'), /shop.prices/);
    reject((c) => (c.rules.run.shop.removalPriceStep = -1), /removalPriceStep/);
    reject((c) => (c.rules.run.shop.rarityWeights = { common: 0, uncommon: 0, rare: 0 }), /shop.rarityWeights/);
    reject((c) => (c.enemies[0].floor = 0), /enemies\[0\].floor/);
    reject((c) => (c.enemies[0].floor = 1.5), /enemies\[0\].floor/);
    // Each floor needs its own roster.
    reject((c) => (c.enemies = c.enemies.filter((e: { floor?: number }) => e.floor !== 3)), /need at least 2 normal enemies in tier "early" on floor 3/);
    reject((c) => c.enemies.filter((e: { kind: string }) => e.kind === 'boss').forEach((e: { floor?: number }) => (e.floor = 2)), /at least 1 boss/);
    const oneFloor = base();
    oneFloor.rules.run.floors = 1;
    expect(() => loadContent({ ...oneFloor, enemies: oneFloor.enemies.map((e: object) => ({ ...e, floor: 1 })) })).not.toThrow();
  });

  it('rejects bad Stage 4 rival rules (DESIGN.md 6.1)', () => {
    reject((c) => delete c.rules.run.nodeWeights.rival, /nodeWeights/);
    reject((c) => delete c.rules.run.rivals, /rules.run.rivals: expected an object/);
    reject((c) => (c.rules.run.rivals.rows = { from: 1, to: 8 }), /rivals.rows: must be within rows 2..rows-1/);
    reject((c) => (c.rules.run.rivals.rows = { from: 4, to: 9 }), /rivals.rows/);
    reject((c) => (c.rules.run.rivals.minPerFloor = -1), /minPerFloor/);
    reject((c) => (c.rules.run.rivals.deckSize = { min: 0, max: 40 }), /deckSize/);
    reject((c) => (c.rules.run.rivals.deckSize = { min: 1, max: 300 }), /deckSize/);
    reject((c) => (c.rules.run.rivals.maxCopies = 0), /maxCopies/);
    reject((c) => (c.rules.run.rivals.maxCopies = 2.5), /maxCopies/);
    reject((c) => delete (c.rules.run.rivals as { maxCopies?: number }).maxCopies, /maxCopies/);
    reject((c) => c.rules.run.rivals.health.pop(), /rivals.health: expected one list of health values per floor/);
    reject((c) => c.rules.run.rivals.health[1].pop(), /rivals.health\[1\]: expected 5 health value/);
    reject((c) => (c.rules.run.rivals.health[0][0] = 0), /rivals.health\[0\]/);
    reject((c) => (c.rules.run.rivals.extra = 1), /unknown field "extra"/);
  });

  it('validateDeck: non-empty, known ids, and owned by the character or neutral', () => {
    expect(validateDeck(['quick-jab', 'strike'], 'kessa').ok).toBe(true);
    expect(validateDeck([]).ok).toBe(false);
    const unknown = validateDeck(['nope']);
    expect(!unknown.ok && unknown.errors[0]).toMatch(/unknown card id/);
    const wrong = validateDeck(['quick-jab', 'envenom'], 'kessa');
    expect(!wrong.ok && wrong.errors[0]).toMatch(/belongs to nettle/);
    expect(validateDeck(['quick-jab', 'envenom']).ok).toBe(true); // no character: any known cards
  });
});

describe('helpers', () => {
  it('getCard looks up by id and throws on unknown ids', () => {
    expect(getCard('strike').name).toBe('Strike');
    expect(() => getCard('nope')).toThrow(/unknown card id/);
  });

  it('passLengthMs is the sum of durations plus the reload', () => {
    expect(passLengthMs(['strike', 'quick-step'])).toBe(1000 + 300 + 3000);
  });

  it('cardPool is the character’s 24 cards plus the 36 neutral cards', () => {
    const pool = cardPool('orrin');
    expect(pool).toHaveLength(60);
    expect(pool.every((c) => c.owner === 'orrin' || c.owner === 'neutral')).toBe(true);
  });
});

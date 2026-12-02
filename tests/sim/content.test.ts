// Content: the JSON matches DESIGN.md section 4 and validation rejects bad data.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  cardPool,
  defaultContent,
  getCard,
  loadContent,
  passLengthMs,
  validateContent,
  validateDeck,
  type CardDef,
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

/** Parse the four card tables of DESIGN.md section 4. */
function designRows(): DesignRow[] {
  const rows: DesignRow[] = [];
  let owner: string | null = null;
  for (const line of design.split('\n')) {
    const h = /^### 4\.\d (\w+)/.exec(line);
    if (h) owner = h[1] === 'Neutral' ? 'neutral' : h[1]!.toLowerCase();
    else if (line.startsWith('## ') && owner) owner = line.startsWith('## 4.') ? owner : null;
    if (!owner || !line.startsWith('| ') || line.startsWith('| Card ')) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length !== 6) continue;
    const [name, rarity, type, cost, duration, text] = cells as [string, string, string, string, string, string];
    rows.push({ owner, name, rarity, type, cost, duration, text });
  }
  return rows;
}

const durationToMs = (s: string): number => {
  const [whole, frac = '0'] = s.split('.');
  return Number(whole) * 1000 + Number(frac.padEnd(3, '0'));
};

describe('cards.json matches DESIGN.md section 4', () => {
  const rows = designRows();

  it('the design has 54 card rows and the content has 54 cards', () => {
    expect(rows).toHaveLength(54);
    expect(defaultContent.cards).toHaveLength(54);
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
    for (const ch of ['kessa', 'orrin', 'nettle']) {
      expect([count(ch), count(ch, 'common'), count(ch, 'uncommon'), count(ch, 'rare')]).toEqual([10, 5, 3, 2]);
    }
    expect([count('neutral'), count('neutral', 'common'), count('neutral', 'uncommon'), count('neutral', 'rare')]).toEqual([
      24, 12, 8, 4,
    ]);
  });

  // Every number in the text (digits, and "twice"/"three times"/"six times"/"half") must appear in
  // the structured effect, and vice versa.
  const WORD_NUMBERS: [RegExp, number][] = [
    [/\btwice\b/g, 2],
    [/\bthree times\b/g, 3],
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
    return out.sort((x, y) => x - y);
  };

  it.each(defaultContent.cards.map((c) => [c.id, c] as const))('%s: structured numbers match the text', (_, card) => {
    expect(structuredNumbers(card)).toEqual(textNumbers(card.text));
  });

  it('conditional lines use the keyword named in the text', () => {
    for (const c of defaultContent.cards) {
      const kind = c.conditional?.condition.kind;
      const text = c.text;
      expect(kind === 'link', c.id).toBe(/Link \(after/.test(text));
      expect(kind === 'opener', c.id).toBe(/Opener:/.test(text));
      expect(kind === 'closer', c.id).toBe(/Closer:/.test(text));
      expect(kind === 'hasBlock', c.id).toBe(/If you have Block/.test(text));
      expect(kind === 'enemyPoisoned', c.id).toBe(/If the enemy is Poisoned/.test(text));
      expect(kind === 'energyAtLeast', c.id).toBe(/or more energy/.test(text));
      if (c.conditional) expect(c.conditional.mode === 'instead', c.id).toBe(/instead\.$/.test(text));
      const link = c.conditional?.condition;
      if (link?.kind === 'link') expect(text).toContain(`Link (after ${link.after[0]!.toUpperCase()}${link.after.slice(1)})`);
    }
  });
});

describe('characters and enemies', () => {
  it('has the three characters with starting health 60', () => {
    expect(defaultContent.characters.map((c) => [c.id, c.name, c.title, c.startingHealth])).toEqual([
      ['kessa', 'Kessa', 'the Duelist', 60],
      ['orrin', 'Orrin', 'the Warden', 60],
      ['nettle', 'Nettle', 'the Apothecary', 60],
    ]);
    for (const c of defaultContent.characters) expect(design).toContain(c.identity);
  });

  it('has the six named enemies with 4–8 card decks of known cards', () => {
    expect(defaultContent.enemies.map((e) => e.name)).toEqual([
      'Rust Warden',
      'Gutter Fencer',
      'Bog Witch',
      'Scrap Golem',
      'Cinder Acolyte',
      'Pale Sentinel',
    ]);
    for (const e of defaultContent.enemies) {
      expect(e.deck.length).toBeGreaterThanOrEqual(4);
      expect(e.deck.length).toBeLessThanOrEqual(8);
      expect(validateDeck(e.deck).ok).toBe(true);
    }
  });

  it('rules hold the design constants', () => {
    expect(defaultContent.rules).toMatchObject({
      startingEnergy: 2000,
      energyRegenPerMs: 1,
      reloadMs: 3000,
      pulseMs: 1000,
      blockDecay: 2,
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

  it('cardPool is the character’s 10 cards plus the 24 neutral cards', () => {
    const pool = cardPool('orrin');
    expect(pool).toHaveLength(34);
    expect(pool.every((c) => c.owner === 'orrin' || c.owner === 'neutral')).toBe(true);
  });
});

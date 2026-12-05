// The art registry (DESIGN.md 10.1, 10.4): every picture the content asks for exists, is fixed by
// its id, stays inside the portable SVG subset, carries no text and stays small.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHARACTER_IDS, NODE_TYPES, RESOURCE_IDS, STATUS_IDS, cardMotif, enemyParts, picture } from '../../src/art';
import { defaultContent, resolveCard, type CardDef } from '../../src/sim';
import { checkSvg } from './svgCheck';

/** The largest a single picture may be, in bytes of markup. */
const MAX_BYTES = 4096;

const content = defaultContent;
const cardPicture = (c: CardDef, upgraded: boolean): string =>
  picture('card', c.id, { type: c.type, owner: c.owner, cost: c.cost, effect: c.effect, conditional: c.conditional, upgraded });
const upgradedOf = (c: CardDef): CardDef => resolveCard({ cardId: c.id, upgraded: true }, content);

/** Every picture the game can ask for with the bundled content, by a readable name. */
function everyPicture(): [string, string][] {
  const out: [string, string][] = [];
  for (const id of CHARACTER_IDS) {
    out.push([`character ${id}`, picture('character', id)]);
    out.push([`rival ${id}`, picture('rival', id)]);
  }
  for (const e of content.enemies) out.push([`enemy ${e.id} (${e.kind})`, picture('enemy', e.id, { tier: e.kind })]);
  for (const c of content.cards) {
    out.push([`card ${c.id}`, cardPicture(c, false)]);
    out.push([`card ${c.id} upgraded`, cardPicture(upgradedOf(c), true)]);
  }
  for (const t of ['attack', 'guard', 'skill'] as const) out.push([`type mark ${t}`, picture('typeMark', t)]);
  for (const n of NODE_TYPES) out.push([`node ${n}`, picture('node', n)]);
  for (const s of STATUS_IDS) out.push([`status ${s}`, picture('status', s)]);
  for (const r of RESOURCE_IDS) out.push([`resource ${r}`, picture('resource', r)]);
  for (let f = 1; f <= content.rules.run.floors; f++) out.push([`floor ${f}`, picture('floor', String(f))]);
  out.push(['title backdrop', picture('title', 'backdrop')]);
  return out;
}

describe('art registry', () => {
  const all = everyPicture();

  it('covers every character, enemy, card (base and upgraded), node type, status, resource and floor', () => {
    expect(all.length).toBe(CHARACTER_IDS.length * 2 + content.enemies.length + content.cards.length * 2 + 3 + NODE_TYPES.length + STATUS_IDS.length + RESOURCE_IDS.length + content.rules.run.floors + 1);
    expect(new Set(content.characters.map((c) => c.id))).toEqual(new Set(CHARACTER_IDS));
  });

  it('gives the same markup for the same request, every time', () => {
    const again = everyPicture();
    for (let i = 0; i < all.length; i++) expect(again[i]![1], all[i]![0]).toBe(all[i]![1]);
  });

  it.each(all)('%s is well-formed and uses only the portable subset', (_, markup) => {
    const r = checkSvg(markup);
    expect(r.problems).toEqual([]);
    expect(r.gradients).toBeLessThanOrEqual(1);
  });

  it(`keeps every picture under ${MAX_BYTES} bytes`, () => {
    const big = all.filter(([, m]) => m.length > MAX_BYTES).map(([n, m]) => `${n}: ${m.length}`);
    expect(big).toEqual([]);
  });

  it('puts no text in any picture', () => {
    for (const [name, m] of all) {
      expect(m, name).not.toMatch(/<text|<tspan|<title|<desc|<style|<script|<use|<symbol|<image|<foreignObject|<filter|<mask|<clipPath|currentColor|href/i);
    }
  });

  it('draws six different characters, and each rival frame differs from the plain portrait', () => {
    const portraits = CHARACTER_IDS.map((id) => picture('character', id));
    expect(new Set(portraits).size).toBe(6);
    for (const id of CHARACTER_IDS) expect(picture('rival', id)).not.toBe(picture('character', id));
  });

  it('draws every enemy differently, and nearly every one from a different set of parts', () => {
    const pictures = content.enemies.map((e) => picture('enemy', e.id, { tier: e.kind }));
    expect(new Set(pictures).size).toBe(pictures.length);
    // Pairs drawn from the same parts. Figure = head, body and held item; with the sigil behind it too,
    // the pair would look alike but for colour. Both are kept rare (the report gives the numbers).
    const pairs = (key: (p: ReturnType<typeof enemyParts>) => string): string[] => {
      const seen = new Map<string, string>();
      const out: string[] = [];
      for (const e of content.enemies) {
        const k = key(enemyParts(e.id, e.kind));
        if (seen.has(k)) out.push(`${seen.get(k)} ~ ${e.id} (${k})`);
        else seen.set(k, e.id);
      }
      return out;
    };
    const sameFigure = pairs((p) => `${p.head}/${p.body}/${p.item}`);
    const sameParts = pairs((p) => `${p.head}/${p.body}/${p.item}/${p.sigil}`);
    console.log(`enemy pictures: ${content.enemies.length}; same figure: ${sameFigure.length}; same figure and sigil: ${sameParts.length}`);
    expect(sameFigure.length, sameFigure.join('; ')).toBeLessThanOrEqual(8);
    expect(sameParts.length, sameParts.join('; ')).toBeLessThanOrEqual(2);
  });

  it('shows the tier by frame: the same enemy differs between normal, elite and boss', () => {
    const id = content.enemies[0]!.id;
    const tiers = (['normal', 'elite', 'boss'] as const).map((tier) => picture('enemy', id, { tier }));
    expect(new Set(tiers).size).toBe(3);
  });

  it('picks a card motif from what the card does', () => {
    const byEffect = (pred: (c: CardDef) => boolean) => content.cards.filter(pred);
    const ops = (c: CardDef) => c.effect.map((o) => o.op);
    for (const c of byEffect((c) => c.type === 'skill' && ops(c).includes('poison'))) expect(cardMotif(c), c.id).toBe('flask');
    const plainBlock = (c: CardDef) => c.effect.every((o) => o.op === 'block' && typeof o.amount === 'number') && !c.conditional;
    for (const c of byEffect((c) => c.type === 'guard' && plainBlock(c))) expect(['heater', 'round', 'tower']).toContain(cardMotif(c));
    for (const c of byEffect((c) => c.type === 'skill' && ops(c)[0] === 'might')) expect(cardMotif(c), c.id).toBe('flame');
    // A new card gets a picture from its data alone.
    const made: CardDef = { id: 'not-a-real-card', name: 'X', owner: 'neutral', rarity: 'common', type: 'skill', cost: 1, durationMs: 1000, text: '', effect: [{ op: 'energy', amount: 2 }] };
    expect(cardMotif(made)).toBe('bolt');
    expect(checkSvg(cardPicture(made, false)).ok).toBe(true);
  });

  it('sizes a picture on request', () => {
    expect(picture('status', 'poison', { size: 16 })).toMatch(/^<svg [^>]*width="16" height="16"/);
  });
});

describe('art purity', () => {
  const dir = new URL('../../src/art/', import.meta.url);
  const sources = readdirSync(dir)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => [f, readFileSync(new URL(f, dir), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')] as const);

  it.each(sources)('%s uses no randomness, clock, browser, or functions that can differ between machines', (_, code) => {
    expect(code).not.toMatch(/Math\.random|\bDate\b|\bperformance\b|\bdocument\b|\bwindow\b|\bconsole\./);
    expect(code).not.toMatch(/Math\.(sin|cos|tan|asin|acos|atan2?|exp|log\w*|pow|cbrt|hypot)\b/);
    expect(code).not.toMatch(/from '\.\.\/ui/);
  });
});

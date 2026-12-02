// The simulation must stay pure and integer-only so it can be ported (DESIGN.md 1 and 2.8).
// src/sim/tsconfig.json already removes DOM and Node types; this catches what the type checker allows.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const simDir = new URL('../../src/sim/', import.meta.url);
const sources = readdirSync(simDir)
  .filter((f) => f.endsWith('.ts'))
  .map((f) => ({ f, code: readFileSync(new URL(f, simDir), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '') }));

describe('simulation purity', () => {
  it.each(sources.map((s) => [s.f, s.code]))('%s uses no randomness, clock, I/O or float literals', (_, code) => {
    expect(code).not.toMatch(/Math\.random/);
    expect(code).not.toMatch(/\bDate\b/);
    expect(code).not.toMatch(/\bperformance\b/);
    expect(code).not.toMatch(/\bset(Timeout|Interval)\b/);
    expect(code).not.toMatch(/\bconsole\./);
    expect(code).not.toMatch(/parseFloat|toFixed|Math\.round|Math\.ceil/);
    expect(code).not.toMatch(/[^\w.]\d+\.\d+/);
  });

  it('content JSON uses integers only', () => {
    for (const f of ['cards', 'characters', 'enemies', 'rules']) {
      const json = readFileSync(new URL(`../../content/${f}.json`, import.meta.url), 'utf8');
      const walk = (v: unknown): void => {
        if (typeof v === 'number') expect(Number.isInteger(v)).toBe(true);
        else if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object') Object.values(v).forEach(walk);
      };
      walk(JSON.parse(json));
    }
  });
});

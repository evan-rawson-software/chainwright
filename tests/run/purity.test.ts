// The run module must stay pure, deterministic and integer-only like src/sim, and never touch
// storage (the UI saves). src/run/tsconfig.json removes DOM and Node types; this catches the rest.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const runDir = new URL('../../src/run/', import.meta.url);
const sources = readdirSync(runDir)
  .filter((f) => f.endsWith('.ts'))
  .map((f) => ({ f, code: readFileSync(new URL(f, runDir), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '') }));

describe('run module purity', () => {
  it('has source files', () => expect(sources.length).toBeGreaterThan(3));

  it.each(sources.map((s) => [s.f, s.code]))('%s uses no randomness, clock, storage, I/O or float literals', (_, code) => {
    expect(code).not.toMatch(/Math\.random/);
    expect(code).not.toMatch(/\bDate\b/);
    expect(code).not.toMatch(/\bperformance\b/);
    expect(code).not.toMatch(/\bset(Timeout|Interval)\b/);
    expect(code).not.toMatch(/\bconsole\./);
    expect(code).not.toMatch(/localStorage|sessionStorage|indexedDB|\bwindow\b|\bdocument\b/);
    expect(code).not.toMatch(/parseFloat|toFixed|Math\.round|Math\.ceil/);
    expect(code).not.toMatch(/[^\w.]\d+\.\d+/);
    expect(code).not.toMatch(/from '\.\.\/ui/);
  });
});

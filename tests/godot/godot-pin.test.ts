// The pinned Godot download (scripts/godot/godot.mjs): every official build's SHA-512 is pinned in
// the repository next to the version, and a cached build is checked against it before every use.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error: a plain ES module without types
import { cachedGodotProblem, pinnedSha512, VERSION } from '../../scripts/godot/godot.mjs';

const ROOT = new URL('../../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), 'utf8');

describe('the pinned Godot download', () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

  it('pins a SHA-512 for each platform build of the pinned version, and nothing else', () => {
    const v = `Godot_v${read('godot/.godot-version').trim()}`;
    const zips = [`${v}_linux.arm64.zip`, `${v}_linux.x86_64.zip`, `${v}_macos.universal.zip`, `${v}_win64.exe.zip`];
    const lines = read('godot/.godot-sha512').trim().split('\n');
    expect(lines.map((l) => l.split(/\s+/)[1]).sort()).toEqual(zips.sort());
    for (const zip of zips) expect(pinnedSha512(zip)).toMatch(/^[0-9a-f]{128}$/);
    expect(() => pinnedSha512(`Godot_v${VERSION}_plan9.zip`)).toThrow(/pins no SHA-512/);
  });

  it('checks downloads against the pins, not against a sums file fetched with them', () => {
    const src = read('scripts/godot/godot.mjs');
    expect(src).not.toContain('/SHA512-SUMS.txt');
    expect(src).toContain('pinnedSha512(zip)');
    expect(src).toContain('cachedGodotProblem(dir, zip, bin, expected)');
  });

  it('refuses a cached build with no zip to check, or whose zip is not the pinned one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'godot-pin-'));
    dirs.push(dir);
    expect(cachedGodotProblem(dir, 'g.zip', 'g', 'a'.repeat(128))).toBe('no binary');
    writeFileSync(join(dir, 'g'), 'binary');
    expect(cachedGodotProblem(dir, 'g.zip', 'g', 'a'.repeat(128))).toBe('no zip to check it against');
    writeFileSync(join(dir, 'g.zip'), 'not the release');
    expect(cachedGodotProblem(dir, 'g.zip', 'g', 'a'.repeat(128))).toBe('g.zip does not have the pinned SHA-512');
  });
});

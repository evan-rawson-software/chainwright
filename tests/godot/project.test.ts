// The Godot project (godot/): its content copies match content/ (npm run godot:sync), its pinned
// version is the one every script reads, and its rules hard-code no content.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), 'utf8');
const jsonFiles = (dir: string): string[] => readdirSync(new URL(dir, ROOT)).filter((f) => f.endsWith('.json')).sort();

describe('the Godot project', () => {
  it('has an exact copy of every content file, and nothing else (npm run godot:sync)', () => {
    expect(jsonFiles('godot/content/')).toEqual(jsonFiles('content/'));
    for (const f of jsonFiles('content/')) expect(read(`godot/content/${f}`), f).toBe(read(`content/${f}`));
  });

  it('pins one Godot version, which project.godot and the scripts follow', () => {
    const v = read('godot/.godot-version').trim();
    expect(v).toMatch(/^4\.\d+(\.\d+)?-stable$/);
    const minor = v.split('-')[0]!.split('.').slice(0, 2).join('.');
    expect(read('godot/project.godot')).toContain(`config/features=PackedStringArray("${minor}"`);
    expect(read('scripts/godot/godot.mjs')).toContain("'.godot-version'");
    expect(read('.github/workflows/ci.yml')).toContain("hashFiles('godot/.godot-version')");
  });

  it('keeps content out of the GDScript rules: no card, enemy, event or character id appears in them', () => {
    const ids = new Set<string>();
    const add = (list: unknown): void => {
      for (const x of (list as { id: string }[]) ?? []) ids.add(x.id);
    };
    const j = (f: string): Record<string, unknown> => JSON.parse(read(`content/${f}`)) as Record<string, unknown>;
    add(j('cards.json').cards ?? j('cards.json'));
    add(j('enemies.json').enemies ?? j('enemies.json'));
    add(j('events.json').events ?? j('events.json'));
    // Character ids are the fixed encoding order of run links (src/run/rivals.ts RIVAL_CHARACTERS), not content.
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const e of readdirSync(new URL(dir, ROOT), { withFileTypes: true })) {
        if (e.isDirectory()) walk(`${dir}${e.name}/`);
        else if (e.name.endsWith('.gd') && e.name !== 'unicode_classes.gd') files.push(`${dir}${e.name}`);
      }
    };
    walk('godot/rules/');
    expect(files.length).toBeGreaterThan(20);
    // Words that are both an id and part of the rules' own vocabulary (a card type, an op, a field
    // name) appear quoted in the TypeScript rules too; the port may use what the reference uses.
    let reference = '';
    const walkTs = (dir: string): void => {
      for (const e of readdirSync(new URL(dir, ROOT), { withFileTypes: true })) {
        if (e.isDirectory()) walkTs(`${dir}${e.name}/`);
        else if (e.name.endsWith('.ts')) reference += read(`${dir}${e.name}`);
      }
    };
    for (const d of ['src/sim/', 'src/run/', 'src/tutorial/']) walkTs(d);
    const quotedWords = (text: string): Set<string> => new Set([...text.matchAll(/["']([a-z0-9-]+)["']/g)].map((m) => m[1]!));
    const used = quotedWords(reference);
    for (const m of reference.matchAll(/\b([a-z0-9-]+)\??:|\.([a-z0-9-]+)\b/g)) used.add((m[1] ?? m[2])!);
    const found: string[] = [];
    for (const f of files) {
      const code = read(f)
        .split('\n')
        .filter((l) => !l.trim().startsWith('#'))
        .join('\n');
      for (const w of quotedWords(code)) if (ids.has(w) && !used.has(w)) found.push(`${f}: ${w}`);
    }
    expect(found).toEqual([]);
  });
});

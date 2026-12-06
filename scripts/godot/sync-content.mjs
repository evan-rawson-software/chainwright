// Copy content/*.json into godot/content/ (the Godot project reads its own copies).
//   node scripts/godot/sync-content.mjs          copy (and delete copies whose source is gone)
//   node scripts/godot/sync-content.mjs --check  exit 1 if any copy is missing, stale or extra
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const from = join(root, 'content');
const to = join(root, 'godot', 'content');
const check = process.argv.includes('--check');

const sources = readdirSync(from).filter((f) => f.endsWith('.json')).sort();
const copies = existsSync(to) ? readdirSync(to).filter((f) => f.endsWith('.json')).sort() : [];
const problems = [];

for (const name of sources) {
  const want = readFileSync(join(from, name));
  const target = join(to, name);
  const have = existsSync(target) ? readFileSync(target) : null;
  if (have !== null && have.equals(want)) continue;
  if (check) problems.push(`${have === null ? 'missing' : 'stale'}: godot/content/${name}`);
  else {
    mkdirSync(to, { recursive: true });
    writeFileSync(target, want);
    console.log(`copied content/${name}`);
  }
}
for (const name of copies) {
  if (sources.includes(name)) continue;
  if (check) problems.push(`extra: godot/content/${name} (no content/${name})`);
  else {
    rmSync(join(to, name));
    console.log(`removed godot/content/${name}`);
  }
}

if (check) {
  if (problems.length) {
    console.error(`godot/content is out of date (run npm run godot:sync):\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`godot/content matches content/ (${sources.length} files)`);
}

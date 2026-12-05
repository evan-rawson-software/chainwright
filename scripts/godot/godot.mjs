// The pinned Godot (godot/.godot-version), found or fetched, and the commands that run it.
//
//   node scripts/godot/godot.mjs path              print the Godot binary's path
//   node scripts/godot/godot.mjs test [-- args]    run the parity tests (godot/tests/parity.gd)
//   node scripts/godot/godot.mjs check             run the self-check scene headless (its one-line self-check)
//   node scripts/godot/godot.mjs ui [-- args]      the UI play-through test (godot/tests/ui_play.gd)
//   node scripts/godot/godot.mjs open              open the project in the Godot editor
//
// Godot is the GODOT environment variable when it is set (its version must be the pinned one), or
// else the official build of the pinned version, downloaded once from the Godot releases on GitHub
// into .cache/godot/<version>/ (git-ignored) and checked against the release's SHA512-SUMS.txt.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { arch, platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const project = join(root, 'godot');
export const VERSION = readFileSync(join(project, '.godot-version'), 'utf8').trim();
if (!/^\d+\.\d+(\.\d+)?-[a-z0-9]+$/.test(VERSION)) throw new Error(`godot/.godot-version: not a Godot version: ${VERSION}`);

/** The release file for this machine and the binary inside it. */
function asset() {
  const v = `Godot_v${VERSION}`;
  if (platform() === 'linux') {
    const a = arch() === 'arm64' ? 'arm64' : arch() === 'x64' ? 'x86_64' : null;
    if (a) return { zip: `${v}_linux.${a}.zip`, bin: `${v}_linux.${a}` };
  }
  if (platform() === 'darwin') return { zip: `${v}_macos.universal.zip`, bin: 'Godot.app/Contents/MacOS/Godot' };
  if (platform() === 'win32' && arch() === 'x64') return { zip: `${v}_win64.exe.zip`, bin: `${v}_win64_console.exe` };
  throw new Error(`no official Godot build for ${platform()} ${arch()}: set GODOT to a Godot ${VERSION} binary`);
}

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'], ...opts });
}

function download(url, to) {
  // curl follows the environment's proxy settings; Node's fetch does not.
  const r = run('curl', ['-fsSL', '--retry', '3', '-o', to, url]);
  if (r.error || r.status !== 0) throw new Error(`could not download ${url}`);
}

/** The Godot version a binary reports, as "4.7.2.stable". */
function versionOf(bin) {
  const r = spawnSync(bin, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error) throw new Error(`cannot run ${bin}: ${r.error.message}`);
  return r.stdout.trim().split('\n').pop() ?? '';
}

/** The Godot binary to use (fetching the pinned version when needed). */
export function godot() {
  const want = VERSION.replace('-', '.');
  if (process.env.GODOT) {
    const v = versionOf(process.env.GODOT);
    if (!v.startsWith(`${want}.`) && v !== want) throw new Error(`GODOT is Godot ${v}, but this project pins ${VERSION} (godot/.godot-version)`);
    return process.env.GODOT;
  }
  const { zip, bin } = asset();
  const dir = join(root, '.cache', 'godot', VERSION);
  const path = join(dir, bin);
  if (existsSync(path)) return path;
  mkdirSync(dir, { recursive: true });
  const base = `https://github.com/godotengine/godot/releases/download/${VERSION}`;
  console.error(`Downloading Godot ${VERSION} (${zip}) into .cache/godot/ ...`);
  const zipPath = join(dir, zip);
  const sumsPath = join(dir, 'SHA512-SUMS.txt');
  download(`${base}/${zip}`, `${zipPath}.part`);
  download(`${base}/SHA512-SUMS.txt`, sumsPath);
  const line = readFileSync(sumsPath, 'utf8').split('\n').find((l) => l.trim().endsWith(` ${zip}`));
  const expected = line?.trim().split(/\s+/)[0];
  const actual = createHash('sha512').update(readFileSync(`${zipPath}.part`)).digest('hex');
  if (!expected || expected !== actual) {
    rmSync(`${zipPath}.part`, { force: true });
    throw new Error(`${zip}: checksum ${expected ? 'mismatch' : 'not listed in SHA512-SUMS.txt'}`);
  }
  renameSync(`${zipPath}.part`, zipPath);
  const x = platform() === 'linux' ? run('unzip', ['-o', '-q', zipPath, '-d', dir]) : run('tar', ['-xf', zipPath, '-C', dir]);
  if (x.error || x.status !== 0) throw new Error(`could not unpack ${zip}`);
  rmSync(zipPath, { force: true });
  if (platform() !== 'win32') chmodSync(path, 0o755);
  writeFileSync(join(dir, 'VERSION'), `${VERSION}\n`);
  return path;
}

function main() {
  const [cmd = 'path', ...rest] = process.argv.slice(2);
  const extra = rest[0] === '--' ? rest.slice(1) : rest;
  const bin = godot();
  let r;
  switch (cmd) {
    case 'path':
      console.log(bin);
      return 0;
    case 'test':
      // Every run starts as a fresh checkout does, with no report folder from an earlier run (one
      // left behind once hid the runner failing without it).
      rmSync(join(project, 'golden', 'report'), { recursive: true, force: true });
      r = run(bin, ['--headless', '--path', project, '--script', 'res://tests/parity.gd', '--', ...extra]);
      break;
    case 'ui':
      r = run(bin, ['--headless', '--path', project, '--script', 'res://tests/ui_play.gd', '--', ...extra]);
      break;
    case 'check':
      r = run(bin, ['--headless', '--path', project, 'res://main.tscn', ...extra]);
      break;
    case 'open':
      r = run(bin, ['--editor', '--path', project, ...extra], { stdio: 'inherit' });
      break;
    default:
      console.error(`unknown command "${cmd}" (path, test, ui, check, open)`);
      return 2;
  }
  if (r.error) throw r.error;
  return r.status ?? 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main();

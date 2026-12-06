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
// into .cache/godot/<version>/ (git-ignored), checked against the SHA-512 pinned in godot/.godot-sha512
// when downloaded and again (zip and binary) before every use.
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

/**
 * The SHA-512 of each official build's zip, pinned in the repository next to the version
 * (godot/.godot-sha512, in the release's SHA512-SUMS.txt format). Throws when the zip has none.
 */
export function pinnedSha512(zip) {
  const sums = readFileSync(join(project, '.godot-sha512'), 'utf8');
  const line = sums.split('\n').find((l) => l.trim().endsWith(`  ${zip}`));
  const hash = line?.trim().split(/\s+/)[0];
  if (!hash || !/^[0-9a-f]{128}$/.test(hash)) throw new Error(`godot/.godot-sha512 pins no SHA-512 for ${zip}: add the line from the release's SHA512-SUMS.txt`);
  return hash;
}

const sha512 = (data) => createHash('sha512').update(data).digest('hex');

/** The bytes of one file inside a zip (unzip on Linux and macOS, bsdtar on Windows). */
function zipEntry(zipPath, entry) {
  const r = platform() === 'win32'
    ? spawnSync('tar', ['-xOf', zipPath, entry], { maxBuffer: 1 << 30 })
    : spawnSync('unzip', ['-p', zipPath, entry], { maxBuffer: 1 << 30 });
  if (r.error || r.status !== 0) throw new Error(`could not read ${entry} from ${zipPath}`);
  return r.stdout;
}

/**
 * A cached build is used only when its zip (kept in the cache) still has the pinned SHA-512 and
 * the binary is byte for byte the one inside it; otherwise it is refused and downloaded again.
 */
export function cachedGodotProblem(dir, zip, bin, expected) {
  const zipPath = join(dir, zip);
  if (!existsSync(join(dir, bin))) return 'no binary';
  if (!existsSync(zipPath)) return 'no zip to check it against';
  if (sha512(readFileSync(zipPath)) !== expected) return `${zip} does not have the pinned SHA-512`;
  if (sha512(readFileSync(join(dir, bin))) !== sha512(zipEntry(zipPath, bin))) return `${bin} is not the one in ${zip}`;
  return null;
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
  const expected = pinnedSha512(zip);
  const dir = join(root, '.cache', 'godot', VERSION);
  const path = join(dir, bin);
  const problem = cachedGodotProblem(dir, zip, bin, expected);
  if (problem === null) return path;
  if (existsSync(dir)) {
    if (problem !== 'no binary') console.error(`The cached Godot in .cache/godot/ is refused (${problem}); downloading it again.`);
    rmSync(dir, { recursive: true, force: true });
  }
  mkdirSync(dir, { recursive: true });
  const base = `https://github.com/godotengine/godot/releases/download/${VERSION}`;
  console.error(`Downloading Godot ${VERSION} (${zip}) into .cache/godot/ ...`);
  const zipPath = join(dir, zip);
  download(`${base}/${zip}`, `${zipPath}.part`);
  const actual = sha512(readFileSync(`${zipPath}.part`));
  if (actual !== expected) {
    rmSync(`${zipPath}.part`, { force: true });
    throw new Error(`${zip}: SHA-512 ${actual} is not the one pinned in godot/.godot-sha512`);
  }
  renameSync(`${zipPath}.part`, zipPath);
  const x = platform() === 'linux' ? run('unzip', ['-o', '-q', zipPath, '-d', dir]) : run('tar', ['-xf', zipPath, '-C', dir]);
  if (x.error || x.status !== 0) throw new Error(`could not unpack ${zip}`);
  // The zip stays: every later use checks the binary against it (cachedGodotProblem).
  if (platform() !== 'win32') chmodSync(path, 0o755);
  writeFileSync(join(dir, 'VERSION'), `${VERSION}\n`);
  const after = cachedGodotProblem(dir, zip, bin, expected);
  if (after !== null) throw new Error(`the Godot just unpacked is refused: ${after}`);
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

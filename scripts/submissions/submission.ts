// A rival submission issue, checked (DESIGN.md 6.1, Part B; docs/SUBMISSIONS.md). Pure: no network,
// no files, no clock. The issue body is hostile text written by anyone on the internet; this file
// reads at most one run code out of it, decodes and validates it with the run module, and builds
// everything the workflow writes back (the comment and the labels) from the validated data only,
// escaped for Markdown (escape.ts). Nothing from the body other than the run code is ever used.

import { decodeRunLink, MAX_LINK_LENGTH, type RivalSnapshot } from '../../src/run';
import { defaultContent, resolveCard, type Content, type DeckEntry } from '../../src/sim';
import { SUBMISSION_LABEL, SUBMISSION_TITLE_PREFIX } from '../../src/submission';
import { htmlText, mdCode, mdText } from './escape';

/** Issue bodies longer than this (UTF-16 units) are refused before anything in them is read. */
export const MAX_BODY_LENGTH = 20_000;

/** The label set on a submission that passed the check (a maintainer still reviews it). */
export const ACCEPTED_LABEL = 'rival accepted for review';
/** The label set on a submission that did not pass. */
export const CHANGES_LABEL = 'rival needs changes';
/** Every label the automation uses, with its colour and description (created when missing). */
export const LABELS: readonly { name: string; color: string; description: string }[] = [
  { name: SUBMISSION_LABEL, color: '5319e7', description: "A run's decks offered for the game's bundled rivals" },
  { name: ACCEPTED_LABEL, color: '0e8a16', description: 'The automatic check passed; waiting for a maintainer' },
  { name: CHANGES_LABEL, color: 'd93f0b', description: 'The automatic check did not pass; see the bot comment' },
];

/** The first line of the bot's one comment on a submission; the workflow edits the comment that starts with it. */
export const REPORT_MARKER = '<!-- chainwright-rival-check -->';

/** A run code alone on a line: "cw", the format version, ".", then unpadded base64url. */
const PAYLOAD_LINE_RE = /^cw[0-9]{1,6}\.[A-Za-z0-9_-]+$/;
/** Something that looks like the start of a run code anywhere in a text. */
const PAYLOAD_HINT_RE = /cw[0-9]{1,6}\./;
/** Characters a paste may carry around a code without the player seeing them (removed before matching a line). */
const INVISIBLE_RE = /[\p{Cf}\u00A0\u3000]/gu;

/**
 * The run code at the end of a whole run link on its own line ("https://…/chainwright/#rivals=cw1.…",
 * the share panel's link), or null. Only the code is kept; the rest of the address is not used.
 */
function payloadOfRunLink(line: string): string | null {
  if (!/^https?:\/\/\S+$/.test(line)) return null;
  const at = line.lastIndexOf('rivals=');
  if (at < 1 || !'#?&'.includes(line[at - 1]!)) return null;
  const code = line.slice(at + 'rivals='.length);
  return PAYLOAD_LINE_RE.test(code) ? code : null;
}

export type Extracted = { ok: true; payload: string } | { ok: false; reason: string };

/**
 * The run code in an issue body: the one line that holds nothing but a run code, or a whole run
 * link ending in one (white space and invisible characters around it ignored), outside HTML comments
 * and block quotes. It may be in a
 * fenced block (the issue form renders its field that way), an indented block or a paragraph. A body
 * that is not text, longer than MAX_BODY_LENGTH, with no such line, or with more than one, is
 * refused with a plain reason. Windows and old Mac line endings are read as line breaks.
 */
export function extractPayload(body: unknown): Extracted {
  if (typeof body !== 'string' || body.trim() === '') {
    return { ok: false, reason: 'The issue has no text. Paste the run code from the game into the Run code field.' };
  }
  if (body.length > MAX_BODY_LENGTH) {
    return { ok: false, reason: `The issue text is longer than ${MAX_BODY_LENGTH.toLocaleString('en-US')} characters, so it was not read. Keep only the form and the run code.` };
  }
  const text = body
    .replace(/\r\n?/g, '\n')
    // HTML comments are not shown on GitHub, so nothing inside them counts (an unclosed one hides the rest).
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  const found: string[] = [];
  for (const line of text.split('\n')) {
    const bare = line.replace(INVISIBLE_RE, '').trim();
    const code = PAYLOAD_LINE_RE.test(bare) ? bare : payloadOfRunLink(bare);
    if (code !== null) found.push(code);
  }
  if (found.length > 1) {
    return { ok: false, reason: `The issue holds ${found.length} run codes. Submit one run per issue, with its code alone in the Run code field.` };
  }
  if (found.length === 0) {
    return PAYLOAD_HINT_RE.test(text)
      ? { ok: false, reason: 'The run code must be alone on its own line, exactly as the game gave it: the whole run link, or the code alone (one line starting with "cw1.").' }
      : { ok: false, reason: 'No run code was found. Paste the run link from the game\'s share panel into the Run code field (or let its "Submit my run on GitHub" button fill it in).' };
  }
  const payload = found[0]!;
  if (payload.length > MAX_LINK_LENGTH) {
    return { ok: false, reason: `The run code is longer than ${MAX_LINK_LENGTH.toLocaleString('en-US')} characters, more than any run can make.` };
  }
  return { ok: true, payload };
}

/**
 * Whether an issue is a rival submission: its title starts with the fixed prefix, or it has the
 * form's label. Both ignore letter case, as the workflow's startsWith() and contains() do, so the
 * job's condition and this script always agree.
 */
export function isSubmission(title: unknown, labels: readonly unknown[]): boolean {
  const prefix = SUBMISSION_TITLE_PREFIX.toLowerCase();
  const label = SUBMISSION_LABEL.toLowerCase();
  return (typeof title === 'string' && title.slice(0, prefix.length).toLowerCase() === prefix) || labels.some((l) => typeof l === 'string' && l.toLowerCase() === label);
}

export type Verdict = 'accepted' | 'needs-changes';

export interface SubmissionCheck {
  verdict: Verdict;
  /** Why it was refused, as a plain sentence (null when accepted). */
  reason: string | null;
  /** The sanitised display name (null when the code could not be read). */
  name: string | null;
  /** The validated snapshots (empty when refused). */
  snapshots: RivalSnapshot[];
  /** The bot comment, Markdown, starting with REPORT_MARKER. */
  report: string;
  /** The one label to set, and the one to remove. */
  labels: { add: string; remove: string };
}

/** Check an issue body: extract the run code, decode and validate it, and build the comment and labels. Never throws on any input. */
export function checkSubmission(body: unknown, content: Content = defaultContent): SubmissionCheck {
  const got = extractPayload(body);
  if (!got.ok) return refused(got.reason);
  const decoded = decodeRunLink(got.payload, content);
  if (!decoded.ok) return refused(`The run code could not be used. ${decoded.reason.replace(/\bThis link\b/g, 'This run code').replace(/\bthis link\b/g, 'this run code').replace(/\bthe link\b/g, 'the run code')}`);
  return {
    verdict: 'accepted',
    reason: null,
    name: decoded.name,
    snapshots: decoded.snapshots,
    report: acceptedReport(decoded.name, decoded.snapshots, content),
    labels: { add: ACCEPTED_LABEL, remove: CHANGES_LABEL },
  };
}

function refused(reason: string): SubmissionCheck {
  return { verdict: 'needs-changes', reason, name: null, snapshots: [], report: refusedReport(reason), labels: { add: CHANGES_LABEL, remove: ACCEPTED_LABEL } };
}

// ---------------------------------------------------------------------------
// The comment
// ---------------------------------------------------------------------------

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const seconds = (ms: number): string => `${Math.floor(ms / 1000)}.${Math.floor((ms % 1000) / 100)}s`;

/** "Might 2, extra energy 1, reload 2.7s", or null. */
export function extrasWords(s: Pick<RivalSnapshot, 'bonus' | 'reloadMs'>, content: Content = defaultContent): string | null {
  const words = { block: 'Block', might: 'Might', thorns: 'Thorns', energy: 'extra energy' } as const;
  const parts = (Object.keys(words) as (keyof typeof words)[]).filter((k) => s.bonus[k]).map((k) => `${words[k]} ${s.bonus[k]}`);
  if (s.reloadMs !== content.rules.reloadMs) parts.push(`reload ${seconds(s.reloadMs)}`);
  return parts.length ? parts.join(', ') : null;
}

/** One card as listed: "Strike+", "Prime (0.2s faster)". */
export function cardWords(e: DeckEntry, content: Content = defaultContent): string {
  const c = resolveCard(e, content);
  const d = typeof e === 'string' ? 0 : (e.durationDeltaMs ?? 0);
  return d === 0 ? c.name : `${c.name} (${seconds(Math.abs(d))} ${d < 0 ? 'faster' : 'slower'})`;
}

/** "Floor 2, row 5: Orrin, 14 cards, Might 1, reload 2.8s". */
export function deckHeading(s: RivalSnapshot, content: Content = defaultContent): string {
  const who = content.characterById.get(s.characterId)?.name ?? s.characterId;
  const extras = extrasWords(s, content);
  return `Floor ${s.floor}, row ${s.row}: ${who}, ${plural(s.deck.length, 'card')}${extras ? `, ${extras}` : ''}`;
}

/** A deck's cards as a collapsed section (every word escaped; card names are content, but escaped all the same). */
export function deckDetails(s: RivalSnapshot, content: Content = defaultContent): string {
  const cards = s.deck.map((e, i) => `${i + 1}. ${mdText(cardWords(e, content))}`);
  return `<details><summary>${htmlText(deckHeading(s, content))}</summary>\n\n${cards.join('\n')}\n\n</details>`;
}

/** Decks per floor and character, as table rows (numbers and the game's own character names only). */
function decksTable(snapshots: readonly RivalSnapshot[], content: Content): string {
  const rows = new Map<string, { floor: number; who: string; rows: number[] }>();
  for (const s of snapshots) {
    const who = content.characterById.get(s.characterId)?.name ?? s.characterId;
    const key = `${s.floor}|${s.characterId}`;
    const r = rows.get(key) ?? { floor: s.floor, who, rows: [] };
    r.rows.push(s.row);
    rows.set(key, r);
  }
  const lines = [...rows.values()]
    .sort((a, b) => a.floor - b.floor || (a.who < b.who ? -1 : 1))
    .map((r) => `| ${r.floor} | ${mdText(r.who)} | ${r.rows.length} | ${r.rows.sort((x, y) => x - y).join(', ')} |`);
  return ['| Floor | Character | Decks | Rows |', '| ---: | --- | ---: | --- |', ...lines].join('\n');
}

const NEXT_ACCEPTED =
  'A maintainer will review these decks. If they are taken, they are added to the game\'s bundled rivals through a pull request, and this issue is closed when that is merged. Until then nothing reaches the game. Editing the issue runs this check again.';
const NEXT_REFUSED =
  'Edit the issue so that the Run code field holds only the run link from the game\'s share panel, or the run code alone (one line starting with "cw1."), and this check runs again. Each run is submitted in its own issue.';

export function acceptedReport(name: string, snapshots: readonly RivalSnapshot[], content: Content = defaultContent): string {
  return [
    REPORT_MARKER,
    '### Rival submission check: accepted for review',
    '',
    `This run code carries ${plural(snapshots.length, 'deck')} under the name ${mdCode(name)}.`,
    '',
    decksTable(snapshots, content),
    '',
    ...snapshots.map((s) => deckDetails(s, content)),
    '',
    NEXT_ACCEPTED,
    '',
  ].join('\n');
}

export function refusedReport(reason: string): string {
  return [REPORT_MARKER, '### Rival submission check: needs changes', '', mdText(reason), '', NEXT_REFUSED, ''].join('\n');
}

/** The comment when the check itself failed: says nothing about the submission and echoes nothing. */
export const NEUTRAL_REPORT = [
  REPORT_MARKER,
  '### Rival submission check: could not finish',
  '',
  'The automatic check stopped because of a problem on our side, not because of anything in this submission. A maintainer will look at it. You do not need to do anything.',
  '',
].join('\n');

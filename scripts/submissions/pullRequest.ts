// What the collection workflow writes: the pull request's title and body, the commit message and
// the job summary (with the instructions for opening the pull request by hand). Pure. Built from
// validated data only: issue numbers (whole numbers), the game's own words and numbers, and display
// names through the escaping function of each sink (escape.ts).

import type { RivalSnapshot } from '../../src/run';
import { defaultContent, type Content } from '../../src/sim';
import type { ContributedMerge } from './contributed';
import { commitText, mdFence, mdText, prName } from './escape';
import type { Strength } from './strength';
import { deckDetails, deckHeading } from './submission';

/** The fixed start of every branch the collection workflow pushes. */
export const BRANCH_PREFIX = 'rival-contributions/';
/** A collection branch: the prefix, then the workflow run's id and attempt (never anything from an issue). */
export const BRANCH_RE = /^rival-contributions\/run-[0-9]{1,20}-[0-9]{1,4}$/;
/** The contributed file, the only file a collection changes. */
export const CONTRIBUTED_PATH = 'content/rivals-contributed.json';

/** A submission re-checked by the collection: its issue number, display name and decks. */
export interface CollectedIssue {
  issue: number;
  name: string;
  snapshots: readonly RivalSnapshot[];
}

/** A labelled submission the collection left out, and why (a plain sentence). */
export interface SkippedIssue {
  issue: number;
  reason: string;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const num = (n: number): string => n.toFixed(1);
const issueRef = (n: number): string => {
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('not an issue number');
  return `#${n}`;
};

/** The issues that had at least one deck added: the only ones the pull request closes. */
export function closedIssues(merge: ContributedMerge): number[] {
  return [...new Set(merge.added.map((e) => e.issue))].sort((a, b) => a - b);
}

export function prTitle(merge: ContributedMerge, included: readonly CollectedIssue[]): string {
  const removed = merge.removedIllegal.length;
  if (merge.added.length === 0 && removed > 0) return `Remove ${plural(removed, 'contributed rival deck')} that ${removed === 1 ? 'is' : 'are'} no longer legal`;
  const from = closedIssues(merge).length || included.length;
  return `Add ${plural(merge.added.length, 'contributed rival deck')} from ${plural(from, 'submission')}${removed ? `, remove ${removed} no longer legal` : ''}`;
}

const rangeWords = (r: { min: number; max: number; median: number; atCap: boolean }): string =>
  `${num(r.min)} to ${num(r.max)}${r.atCap ? ' (at the cap)' : ''}, median ${num(r.median)}`;

function strengthCells(st: Strength): string {
  const lethal = `${num(st.lethality)}${st.range ? ` (generated ${rangeWords(st.range)})` : ''}`;
  const deep = `${num(st.deep)}${st.deepRange ? ` (generated ${rangeWords(st.deepRange)})` : ''}`;
  const where =
    st.verdict === 'no range'
      ? 'no generated decks here to compare with'
      : st.verdict === 'within'
        ? 'within the range'
        : st.verdict === 'above'
          ? '**above the range: deadlier than every generated deck here, on at least one figure**'
          : '**below the range: tamer than every generated deck here, on at least one figure**';
  return `${lethal} | ${deep} | ${where}`;
}

/**
 * The pull request body. `strengthOf` measures a deck (strength.ts); it is called for added decks only.
 */
export function prBody(
  merge: ContributedMerge,
  included: readonly CollectedIssue[],
  skipped: readonly SkippedIssue[],
  strengthOf: (s: RivalSnapshot) => Strength,
  content: Content = defaultContent,
): string {
  const out: string[] = [];
  const closes = closedIssues(merge);
  out.push(
    merge.added.length
      ? `This pull request adds ${plural(merge.added.length, 'contributed rival deck')} to \`${CONTRIBUTED_PATH}\`, from submissions that the collection workflow checked again from their current text. Nothing reaches the game until a maintainer merges it; merging closes the issues listed here (only those with at least one deck added).`
      : `This pull request adds no deck to \`${CONTRIBUTED_PATH}\`; it removes entries the game no longer accepts (see "Removed: no longer legal" below). It closes no issue.`,
    '',
  );
  for (const n of closes) out.push(`Closes ${issueRef(n)}`);
  if (closes.length) out.push('');
  if (merge.added.length) out.push(
    "Strength, two figures, each the health a deck takes on average from a panel of the generated decks recorded at the same floor and row, fighting as a rival at its floor's scoring health (`scripts/lib/lethality.ts`):",
    '',
    '- **Lethality**: the panel at 48 of 60 health, the measure `scripts/generate-rivals.ts` chooses the generated pool by. It cannot exceed 48 (every panel deck killed); where the generated range reaches 48 it says "at the cap", and a deadlier deck cannot show above it.',
    '- **Damage before falling**: the panel at 240 health, so the deck almost always falls first; how much it does before that. It keeps separating decks that kill the panel at 48.',
    '',
    'The verdict is "above" when either figure is above the generated decks\' range here (even if the other is below), "below" when either is below, and "within" otherwise.',
    '',
  );

  const sorted = [...included].sort((a, b) => a.issue - b.issue);
  for (const inc of sorted) {
    const mine = merge.added.filter((e) => e.issue === inc.issue);
    out.push(`### ${issueRef(inc.issue)} from ${prName(inc.name)}`, '');
    if (!mine.length) {
      out.push('No deck from this submission is added (see "Not added" below), so this pull request does not close the issue: close it by hand.', '');
      continue;
    }
    out.push('| Deck | Lethality (of 48) | Damage before falling (of 240) | Verdict |', '| --- | --- | --- | --- |');
    const strengths = mine.map((e) => strengthOf(e.rival));
    mine.forEach((e, i) => out.push(`| ${mdText(deckHeading(e.rival, content))} | ${strengthCells(strengths[i]!)} |`));
    out.push('');
    for (const e of mine) out.push(deckDetails(e.rival, content));
    out.push('');
  }

  const notAdded: string[] = [];
  for (const d of merge.duplicates) notAdded.push(`- ${issueRef(d.issue)}, ${mdText(deckHeading(d.rival, content))}: the same deck is already in the ${d.of === 'this merge' ? 'decks added by this pull request' : d.of}.`);
  for (const d of merge.displaced) {
    notAdded.push(`- ${issueRef(d.issue)}, ${mdText(deckHeading(d.rival, content))}: its character, floor and row already get 3 newer contributed decks in this pull request.`);
  }
  for (const d of merge.invalid) notAdded.push(`- ${issueRef(d.issue)}: a deck failed validation: ${mdText(d.reason)}`);
  for (const s of [...skipped].sort((a, b) => a.issue - b.issue)) notAdded.push(`- ${issueRef(s.issue)} was not included: ${mdText(s.reason)}`);
  if (notAdded.length) out.push('### Not added', '', ...notAdded, '');

  if (merge.madeRoom.length) {
    out.push(
      '### Removed to make room',
      '',
      'Decks merged earlier, removed because their character, floor and row now hold 3 newer contributed decks (the newest are kept):',
      '',
      ...merge.madeRoom.map((e) => `- From ${issueRef(e.issue)}, ${prName(e.rival.name)}: ${mdText(deckHeading(e.rival, content))}`),
      '',
    );
  }
  if (merge.removedIllegal.length) {
    out.push(
      '### Removed: no longer legal',
      '',
      `Entries of \`${CONTRIBUTED_PATH}\` that the game no longer accepts (usually after a card or rule change). The game already leaves them out; this removes them from the file:`,
      '',
      ...merge.removedIllegal.map(
        (d) => `- Entry ${d.index}${d.issue !== null ? `, from ${issueRef(d.issue)}` : ''}${d.name !== null ? `, ${prName(d.name)}` : ''}: ${mdText(d.reason)}`,
      ),
      '',
    );
  }

  out.push('### Before merging', '');
  if (merge.added.length) {
    out.push(
      '- Read the decks above; an outlier in strength, or a name you would not ship, is reason enough to leave it out.',
      `- To leave a deck out, delete its line from \`${CONTRIBUTED_PATH}\` in this pull request (and remove the \`Closes\` line of its issue if you leave out all of that issue's decks), or close the pull request.`,
    );
  }
  out.push(
    '- If you squash-merge, check the commit message GitHub proposes: by default it can be this description.',
    '- Pull requests opened by a workflow do not start the CI workflow; the collection already ran the type check, the tests and the build on this change. Closing and reopening the pull request runs CI if you want it here too.',
    '',
  );
  return out.join('\n');
}

/** The commit message: a fixed subject with numbers only, then one line per issue (names through commitText). */
export function commitMessage(merge: ContributedMerge, included: readonly CollectedIssue[]): string {
  const lines = [...included]
    .sort((a, b) => a.issue - b.issue)
    .map((inc) => `- issue ${issueRef(inc.issue).slice(1)}: ${plural(merge.added.filter((e) => e.issue === inc.issue).length, 'deck')} added, from "${commitText(inc.name)}"`);
  const removed = merge.removedIllegal.map((d) => `- entry ${d.index} removed: no longer legal`);
  const made = merge.madeRoom.map((e) => `- an earlier deck from issue ${issueRef(e.issue).slice(1)} removed to make room`);
  return [prTitle(merge, included), '', 'Collected by the Collect rival submissions workflow; every deck validated again.', '', ...lines, ...made, ...removed, ''].join('\n');
}

const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const BRANCH_NAME_RE = /^[A-Za-z0-9._/-]{1,200}$/;

/**
 * The job summary when GitHub refused to let the workflow open the pull request: the branch is
 * pushed, and this says exactly how to open it by hand. `repo`, `base` and `branch` come from the
 * workflow (the repository, its default branch and the fixed branch name), checked here all the same.
 */
export function manualPrSummary(repo: string, base: string, branch: string, title: string, body: string): string {
  if (!REPO_RE.test(repo) || !BRANCH_NAME_RE.test(base) || !BRANCH_RE.test(branch)) throw new Error('manualPrSummary: unexpected repository or branch name');
  const compare = `https://github.com/${repo}/compare/${base}...${branch}?expand=1`;
  return [
    '## The pull request was not opened',
    '',
    `The branch \`${branch}\` was pushed, but GitHub did not let this workflow open the pull request. That happens while the repository setting **Allow GitHub Actions to create and approve pull requests** is off (Settings, then Actions, then General, under Workflow permissions). Turn it on to have later runs open the pull request themselves.`,
    '',
    'To open this one by hand:',
    '',
    `1. Open ${compare}`,
    `2. Use the title: ${mdText(title)}`,
    '3. Copy the description below (everything inside the box) into the description field.',
    '4. Press "Create pull request", review the decks, and merge it if you accept them.',
    '',
    mdFence(body),
    '',
  ].join('\n');
}

/** The job summary when there was nothing to add. */
export function nothingSummary(included: readonly CollectedIssue[], skipped: readonly SkippedIssue[], merge: ContributedMerge | null): string {
  const out = ['## Nothing to add', ''];
  if (!included.length && !skipped.length) out.push('No open issue has the accepted label.');
  else if (included.length && merge) {
    out.push(`${plural(included.length, 'submission')} checked again, but every deck in them is already in the pool or was refused. Close those issues by hand: ${[...included].map((i) => issueRef(i.issue)).join(', ')}.`, '');
  } else out.push('No labelled issue passed the check again.', '');
  for (const s of skipped) out.push(`- ${issueRef(s.issue)} was not included: ${mdText(s.reason)}`);
  out.push('');
  return out.join('\n');
}

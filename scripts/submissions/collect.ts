// npm run rivals:collect — what the "Collect rival submissions" workflow runs
// (.github/workflows/rival-collect.yml; docs/SUBMISSIONS.md).
//
// In the workflow: reads GITHUB_REPOSITORY, GH_TOKEN, OUT_DIR, BRANCH and BASE_BRANCH from the
// environment; gathers the open issues with the accepted label (at most MAX_COLLECT_ISSUES, oldest
// first); checks each again from its current text (never trusting the label or an earlier comment);
// merges the valid ones into content/rivals-contributed.json (contributed.ts; entries a content
// change made illegal are removed and listed); and writes the pull request title and body, the
// commit message and the job summaries into OUT_DIR, and `changed=<n>` (decks added plus illegal
// entries removed) to GITHUB_OUTPUT. It never pushes, opens anything or writes to an issue: the
// workflow does that with fixed commands, from these files.
//
// Dry run, with no network: `npm run rivals:collect -- --dry-run [directory]` reads sample issue
// bodies named "<issue number>-<anything>.md" (default scripts/submissions/samples/collect/), merges
// them into a temporary copy of the contributed file, and prints the result and where the copy is.
// content/rivals-contributed.json is not touched.

import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { RivalSnapshot } from '../../src/run';
import { SUBMISSION_LABEL, SUBMISSION_TITLE_PREFIX } from '../../src/submission';
import { mergeContributions, type ContributedMerge } from './contributed';
import { checkRepo, githubApi, type Issue } from './github';
import { BRANCH_RE, commitMessage, CONTRIBUTED_PATH, manualPrSummary, nothingSummary, prBody, prTitle, type CollectedIssue, type SkippedIssue } from './pullRequest';
import { strengthMeter, type Strength } from './strength';
import { ACCEPTED_LABEL, checkSubmission, isSubmission } from './submission';

/** The most issues one collection reads. */
export const MAX_COLLECT_ISSUES = 30;

export interface Collection {
  included: CollectedIssue[];
  skipped: SkippedIssue[];
  merge: ContributedMerge;
  title: string;
  body: string;
  commit: string;
}

/** Check the issues again and merge the valid ones into the contributed file's text. Pure but for the battles strengthOf runs. */
export function collectSubmissions(issues: readonly Issue[], currentText: string, strengthOf: (s: RivalSnapshot) => Strength): Collection {
  const included: CollectedIssue[] = [];
  const skipped: SkippedIssue[] = [];
  for (const issue of issues.slice(0, MAX_COLLECT_ISSUES)) {
    if (issue.isPullRequest) continue;
    if (!isSubmission(issue.title, issue.labels)) {
      skipped.push({ issue: issue.number, reason: `it has the accepted label but is not a rival submission (its title does not start with "${SUBMISSION_TITLE_PREFIX}" and it has no "${SUBMISSION_LABEL}" label).` });
      continue;
    }
    const check = checkSubmission(issue.body);
    if (check.verdict !== 'accepted' || check.name === null) {
      skipped.push({ issue: issue.number, reason: `its current text no longer passes the check: ${check.reason ?? 'unknown reason'}` });
      continue;
    }
    included.push({ issue: issue.number, name: check.name, snapshots: check.snapshots });
  }
  const merge = mergeContributions(currentText, included.map((i) => ({ issue: i.issue, snapshots: i.snapshots })));
  return {
    included,
    skipped,
    merge,
    title: prTitle(merge, included),
    body: prBody(merge, included, skipped, strengthOf),
    commit: commitMessage(merge, included),
  };
}

/** How many entries the collection changes: decks added plus no-longer-legal entries removed (0: nothing to publish). */
export function changedCount(c: Collection): number {
  return c.merge.added.length + c.merge.removedIllegal.length;
}

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Sample issues for a dry run: files "<number>-<anything>.md" in a directory, each one issue body. */
export function sampleIssues(dir: string): Issue[] {
  return readdirSync(dir)
    .filter((f) => /^[0-9]{1,6}-[A-Za-z0-9_-]+\.md$/.test(f))
    .map((f) => ({
      number: Number(f.split('-')[0]),
      title: `${SUBMISSION_TITLE_PREFIX} Run submission (sample)`,
      body: readFileSync(join(dir, f), 'utf8'),
      labels: [SUBMISSION_LABEL, ACCEPTED_LABEL],
      state: 'open',
      isPullRequest: false,
    }))
    .sort((a, b) => a.number - b.number);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === '--dry-run') {
    const dir = args[1] ?? join(ROOT, 'scripts/submissions/samples/collect');
    const work = mkdtempSync(join(tmpdir(), 'rival-collect-'));
    const copy = join(work, 'rivals-contributed.json');
    copyFileSync(join(ROOT, CONTRIBUTED_PATH), copy);
    const c = collectSubmissions(sampleIssues(dir), readFileSync(copy, 'utf8'), strengthMeter());
    writeFileSync(copy, c.merge.text);
    console.log(`Dry run: ${c.included.length} submissions included, ${c.skipped.length} skipped, ${c.merge.added.length} decks added, ${c.merge.duplicates.length} duplicates, ${c.merge.displaced.length} displaced, ${c.merge.madeRoom.length} removed to make room, ${c.merge.removedIllegal.length} removed as no longer legal.`);
    console.log(`The merged copy: ${copy} (${CONTRIBUTED_PATH} is unchanged).\n`);
    console.log(`--- pull request title ---\n${c.title}\n--- pull request body ---\n${c.body}\n--- commit message ---\n${c.commit}--- end ---`);
    if (changedCount(c) > 0) {
      console.log('\n--- job summary if GitHub refused to open the pull request ---');
      console.log(manualPrSummary('owner/repo', 'main', 'rival-contributions/run-1-1', c.title, c.body));
    }
    return;
  }

  const repo = checkRepo(process.env.GITHUB_REPOSITORY);
  const outDir = process.env.OUT_DIR;
  const branch = process.env.BRANCH ?? '';
  const base = process.env.BASE_BRANCH ?? '';
  if (!outDir) throw new Error('OUT_DIR is missing');
  if (!BRANCH_RE.test(branch)) throw new Error('BRANCH is not a collection branch name');
  mkdirSync(outDir, { recursive: true });
  const api = githubApi(repo, process.env.GH_TOKEN ?? '');
  const issues = await api.openIssuesWithLabel(ACCEPTED_LABEL, MAX_COLLECT_ISSUES);
  const file = join(ROOT, CONTRIBUTED_PATH);
  const c = collectSubmissions(issues, readFileSync(file, 'utf8'), strengthMeter());
  const changed = changedCount(c);
  console.log(
    `${issues.length} labelled issues: ${c.included.length} included, ${c.skipped.length} skipped; ${c.merge.added.length} decks added, ${c.merge.removedIllegal.length} no longer legal entries removed.`,
  );
  if (changed > 0) {
    writeFileSync(file, c.merge.text);
    writeFileSync(join(outDir, 'pr-title.txt'), `${c.title}\n`);
    writeFileSync(join(outDir, 'pr-body.md'), c.body);
    writeFileSync(join(outDir, 'commit-message.txt'), c.commit);
    writeFileSync(join(outDir, 'manual-pr-summary.md'), manualPrSummary(repo, base, branch, c.title, c.body));
  } else {
    writeFileSync(join(outDir, 'summary.md'), nothingSummary(c.included, c.skipped, c.merge));
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e: unknown) => {
    console.error(`rivals:collect: ${e instanceof Error ? e.message.slice(0, 300) : 'failed'}`);
    process.exitCode = 1;
  });
}

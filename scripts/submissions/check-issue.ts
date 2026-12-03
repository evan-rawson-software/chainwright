// npm run rivals:check-issue — what the "Rival submission check" workflow runs on a submission issue
// (.github/workflows/rival-check.yml; docs/SUBMISSIONS.md).
//
// In the workflow: reads GITHUB_REPOSITORY, ISSUE_NUMBER and GH_TOKEN from the environment, fetches
// the issue's current text from GitHub, checks it (submission.ts), then writes back exactly one bot
// comment (editing its earlier one) and exactly one of the two result labels (creating a label only
// when adding it fails because the repository lacks it). A closed issue is left alone. If anything
// fails, it posts the neutral comment, never a stack trace or any of the issue's text, and exits with
// an error so the run shows as failed.
//
// Dry run, with no network: `npm run rivals:check-issue -- --dry-run <body file>` feeds a saved issue
// body through the same path (runCheck) with a stand-in GitHub that prints what would be commented and
// labelled. Samples: scripts/submissions/samples/.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SUBMISSION_LABEL, SUBMISSION_TITLE_PREFIX } from '../../src/submission';
import { ApiError, BOT_LOGIN, checkIssueNumber, checkRepo, githubApi, type Comment, type Issue, type IssueApi } from './github';
import { ACCEPTED_LABEL, checkSubmission, isSubmission, LABELS, NEUTRAL_REPORT, REPORT_MARKER, type SubmissionCheck } from './submission';

export interface CheckOutcome {
  /** What happened: checked (with the verdict), skipped (not a submission), or failed (the neutral comment was posted, if it could be). */
  status: 'checked' | 'skipped' | 'failed';
  verdict: SubmissionCheck['verdict'] | null;
}

/** The bot's earlier comment on the issue: by the workflow's own login and starting with the marker. Others' comments never count. */
export function findBotComment(comments: readonly Comment[]): Comment | null {
  return comments.find((c) => c.author === BOT_LOGIN && c.body.startsWith(REPORT_MARKER)) ?? null;
}

async function upsertComment(api: IssueApi, issue: number, body: string): Promise<void> {
  const previous = findBotComment(await api.listComments(issue));
  if (previous) await api.updateComment(previous.id, body);
  else await api.createComment(issue, body);
}

/**
 * Add a label; only when GitHub refuses because the repository lacks it (404 or 422), create every
 * label in LABELS that is missing (the form's "rival submission" label too, so the form can set it
 * from then on) and try once more. So the labels are created once, not checked on every run.
 */
export async function addLabel(api: IssueApi, issue: number, name: string): Promise<void> {
  try {
    await api.addLabel(issue, name);
  } catch (e) {
    if (!(e instanceof ApiError) || (e.status !== 404 && e.status !== 422) || !LABELS.some((l) => l.name === name)) throw e;
    for (const l of LABELS) await api.ensureLabel(l.name, l.color, l.description);
    await api.addLabel(issue, name);
  }
}

/**
 * Check one issue and write the result back. Never throws: a failure posts the neutral comment
 * (best effort) and removes the accepted label, so a failed check never leaves a submission
 * looking accepted. `log` gets short lines for the workflow log (no issue text).
 */
export async function runCheck(api: IssueApi, issueNumber: number, log: (line: string) => void = () => undefined): Promise<CheckOutcome> {
  try {
    const issue: Issue = await api.getIssue(issueNumber);
    if (issue.state !== 'open') {
      log(`Issue ${issueNumber} is closed; nothing to do.`);
      return { status: 'skipped', verdict: null };
    }
    if (issue.isPullRequest || !isSubmission(issue.title, issue.labels)) {
      log(`Issue ${issueNumber} is not a rival submission (title prefix "${SUBMISSION_TITLE_PREFIX}" or label "${SUBMISSION_LABEL}"); nothing to do.`);
      return { status: 'skipped', verdict: null };
    }
    const result = checkSubmission(issue.body);
    log(`Issue ${issueNumber}: ${result.verdict}${result.verdict === 'accepted' ? `, ${result.snapshots.length} decks` : ''}.`);
    await upsertComment(api, issueNumber, result.report);
    if (issue.labels.includes(result.labels.remove)) await api.removeLabel(issueNumber, result.labels.remove);
    if (!issue.labels.includes(result.labels.add)) await addLabel(api, issueNumber, result.labels.add);
    return { status: 'checked', verdict: result.verdict };
  } catch (e) {
    log(`The check failed: ${e instanceof Error ? e.message.slice(0, 200) : 'unknown error'}`);
    try {
      await upsertComment(api, issueNumber, NEUTRAL_REPORT);
    } catch {
      log('The neutral comment could not be posted either.');
    }
    try {
      await api.removeLabel(issueNumber, ACCEPTED_LABEL);
    } catch {
      // Best effort: the collection checks every issue again anyway.
    }
    return { status: 'failed', verdict: null };
  }
}

/** A stand-in GitHub for dry runs: one issue with the given body; prints what would be written. */
export function dryRunApi(body: string, print: (line: string) => void): IssueApi {
  const issue: Issue = { number: 1, title: `${SUBMISSION_TITLE_PREFIX} Run submission (dry run)`, body, labels: [SUBMISSION_LABEL], state: 'open', isPullRequest: false };
  return {
    getIssue: async () => issue,
    listComments: async () => [],
    createComment: async (_n, text) => print(`--- would post this comment ---\n${text}\n--- end of comment ---`),
    updateComment: async (_id, text) => print(`--- would edit the bot comment to ---\n${text}\n--- end of comment ---`),
    ensureLabel: async (name) => print(`would create the label "${name}" if missing`),
    addLabel: async (_n, name) => print(`would add the label "${name}"`),
    removeLabel: async (_n, name) => print(`would remove the label "${name}" if present`),
    openIssuesWithLabel: async () => [issue],
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === '--dry-run') {
    const file = args[1];
    if (!file) throw new Error('usage: npm run rivals:check-issue -- --dry-run <issue body file>');
    const out = await runCheck(dryRunApi(readFileSync(file, 'utf8'), (l) => console.log(l)), 1, (l) => console.log(l));
    console.log(`Result: ${out.status}${out.verdict ? ` (${out.verdict})` : ''}`);
    return;
  }
  const repo = checkRepo(process.env.GITHUB_REPOSITORY);
  const issue = checkIssueNumber(process.env.ISSUE_NUMBER);
  const api = githubApi(repo, process.env.GH_TOKEN ?? '');
  const out = await runCheck(api, issue, (l) => console.log(l));
  if (out.status === 'failed') process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e: unknown) => {
    console.error(`rivals:check-issue: ${e instanceof Error ? e.message.slice(0, 200) : 'failed'}`);
    process.exitCode = 1;
  });
}

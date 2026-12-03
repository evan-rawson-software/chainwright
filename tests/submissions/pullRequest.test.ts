// The collection's pull request body, commit message and job summaries; collectSubmissions from issues.
import { describe, expect, it } from 'vitest';
import { generatedRivals, type RivalSnapshot } from '../../src/run';
import { SUBMISSION_LABEL } from '../../src/submission';
import { collectSubmissions, MAX_COLLECT_ISSUES } from '../../scripts/submissions/collect';
import { formatContributed, mergeContributions } from '../../scripts/submissions/contributed';
import type { Issue } from '../../scripts/submissions/github';
import { BRANCH_RE, commitMessage, manualPrSummary, nothingSummary, prBody, prTitle } from '../../scripts/submissions/pullRequest';
import { strengthMeter, type Strength } from '../../scripts/submissions/strength';
import { ACCEPTED_LABEL } from '../../scripts/submissions/submission';
import { formBody, fresh, oneRun, payloadOf } from './helpers';

const EMPTY = formatContributed([]);
const fixed = (lethality: number, verdict: Strength['verdict'] = 'within'): ((s: RivalSnapshot) => Strength) => () => ({
  lethality,
  range: verdict === 'no range' ? null : { min: 10, median: 15, max: 20, decks: 9 },
  verdict,
});

const kessa = oneRun('kessa', 1).map((s, i) => fresh(s, 1 + i));
const orrin = oneRun('orrin', 1).map((s, i) => fresh(s, 1 + i));
const HOSTILE = '@octocat #1 [x](y)';

describe('prBody', () => {
  const included = [
    { issue: 15, name: HOSTILE, snapshots: orrin },
    { issue: 4, name: 'Tamsin', snapshots: kessa },
  ];
  const merge = mergeContributions(EMPTY, included);

  it('closes the included issues by number, lists each deck with its strength, and escapes the names', () => {
    const body = prBody(merge, included, [{ issue: 30, reason: 'its current text no longer passes the check: @evil <b>' }], fixed(25, 'above'));
    expect(body.match(/^Closes #\d+$/gm)).toEqual(['Closes #4', 'Closes #15']);
    expect(body).toContain('### #4 from ` Tamsin `');
    expect(body).toContain(`### #15 from \` ${HOSTILE} \``);
    expect(body).toContain('**above the range: deadlier than every generated deck here**');
    expect(body).toContain('| Floor 1\\, row 4\\: Kessa\\, ');
    expect((body.match(/<details><summary>/g) ?? []).length).toBe(merge.added.length);
    // The skipped issue: its reason is escaped, it is not closed.
    expect(body).toContain('- #30 was not included: its current text no longer passes the check\\: \\@\u2060evil \\<b\\>');
    expect(body).not.toMatch(/Closes #30/);
    // The hostile name appears only inside its code span.
    expect(body.split(HOSTILE).length).toBe(2);
    expect(prTitle(merge, included)).toBe(`Add ${merge.added.length} contributed rival decks from 2 submissions`);
  });

  it('says when there is no range and when nothing of an issue was added', () => {
    const dupMerge = mergeContributions(merge.text, [{ issue: 40, snapshots: kessa }]);
    const body = prBody(dupMerge, [{ issue: 40, name: 'Again', snapshots: kessa }], [], fixed(5, 'no range'));
    expect(body).toContain('No deck from this submission is added');
    expect(body).toMatch(/### Not added/);
    expect(body).toContain('the same deck is already in the contributed pool');
  });

  it('builds Closes lines from whole numbers only', () => {
    expect(() => prBody(merge, [{ issue: 1.5, name: 'x', snapshots: [] }], [], fixed(1))).toThrow();
  });
});

describe('commitMessage', () => {
  it('has a fixed subject, and names that cannot add lines, trailers, mentions or references', () => {
    const included = [{ issue: 9, name: 'Evil\nCo-authored-by: x <a@b.c>\n\nfixes #1 @octocat', snapshots: kessa }];
    const merge = mergeContributions(EMPTY, included);
    const msg = commitMessage(merge, included);
    const lines = msg.split('\n');
    expect(lines[0]).toBe(prTitle(merge, included));
    expect(lines.filter((l) => l.startsWith('- '))).toHaveLength(1);
    expect(msg).not.toMatch(/^Co-authored-by/im);
    expect(msg).not.toMatch(/[@#]/);
    expect(msg).toMatch(/^- issue 9: \d+ decks from "Evil Co-authored-by: x <a\uFF20b\.c> fixes \uFF031 \uFF20octocat"$/m);
  });
});

describe('job summaries', () => {
  it('the manual pull request summary gives the compare link, the title and the body in a fence it cannot close', () => {
    const body = 'Body with ``` and ````` inside\n```\n';
    const s = manualPrSummary('owner/repo', 'main', 'rival-contributions/run-123-1', 'Add 3 contributed rival decks from 1 submission', body);
    expect(s).toContain('https://github.com/owner/repo/compare/main...rival-contributions/run-123-1?expand=1');
    expect(s).toContain('Allow GitHub Actions to create and approve pull requests');
    expect(s).toContain('``````markdown\nBody with');
    expect(() => manualPrSummary('owner/repo', 'main', 'main', 't', body)).toThrow();
    expect(() => manualPrSummary('owner/repo;rm', 'main', 'rival-contributions/run-1-1', 't', body)).toThrow();
    expect(BRANCH_RE.test('rival-contributions/run-1-1')).toBe(true);
    expect(BRANCH_RE.test('main')).toBe(false);
    expect(BRANCH_RE.test('rival-contributions/run-1-1/../../main')).toBe(false);
  });
  it('the nothing-to-add summary', () => {
    expect(nothingSummary([], [], null)).toMatch(/No open issue has the accepted label/);
    expect(nothingSummary([], [{ issue: 3, reason: '@x' }], null)).toContain('- #3 was not included: \\@\u2060x');
    const merge = mergeContributions(EMPTY, []);
    expect(nothingSummary([{ issue: 8, name: 'x', snapshots: [] }], [], merge)).toMatch(/Close those issues by hand: #8\./);
  });
});

describe('collectSubmissions', () => {
  const issue = (number: number, body: string, extra: Partial<Issue> = {}): Issue => ({
    number,
    title: '[Rival] Run submission, 5 decks',
    body,
    labels: [SUBMISSION_LABEL, ACCEPTED_LABEL],
    state: 'open',
    isPullRequest: false,
    ...extra,
  });

  it('checks every issue again from its current text and merges the valid ones', () => {
    const issues = [
      issue(12, formBody(payloadOf(kessa, 'Tamsin'))),
      issue(13, formBody(payloadOf(kessa, 'Tamsin').slice(0, -4))),
      issue(14, 'no code any more'),
      issue(15, formBody(payloadOf(orrin, 'Bram')), { title: 'Not a submission', labels: [ACCEPTED_LABEL] }),
      issue(16, formBody(payloadOf(orrin, 'Bram')), { isPullRequest: true }),
    ];
    const c = collectSubmissions(issues, EMPTY, fixed(15));
    expect(c.included.map((i) => i.issue)).toEqual([12]);
    expect(c.skipped.map((s) => s.issue)).toEqual([13, 14, 15]);
    expect(c.merge.added).toHaveLength(kessa.length);
    expect(c.body).toMatch(/^Closes #12$/m);
    expect(c.body).not.toMatch(/Closes #1[3-6]/);
  });

  it('reads at most MAX_COLLECT_ISSUES issues', () => {
    const many = Array.from({ length: MAX_COLLECT_ISSUES + 5 }, (_, i) => issue(i + 1, 'nothing'));
    expect(collectSubmissions(many, EMPTY, fixed(1)).skipped).toHaveLength(MAX_COLLECT_ISSUES);
  });
});

describe('strengthMeter', () => {
  it('measures a deck against the generated decks of its floor and row, with their range', () => {
    const measure = strengthMeter();
    const g = generatedRivals.find((s) => s.floor === 1 && s.row === 4)!;
    const st = measure(g);
    expect(st.range).not.toBeNull();
    expect(st.range!.decks).toBe(generatedRivals.filter((s) => s.floor === 1 && s.row === 4).length);
    expect(st.lethality).toBeGreaterThanOrEqual(st.range!.min);
    expect(st.lethality).toBeLessThanOrEqual(st.range!.max);
    expect(st.verdict).toBe('within');
    expect(measure(g)).toEqual(st);
    expect(strengthMeter([])(g)).toMatchObject({ verdict: 'no range', range: null });
  });
});

// The collection's pull request body, commit message and job summaries; collectSubmissions from issues.
import { describe, expect, it } from 'vitest';
import { generatedRivals, validateRivalSnapshot, type RivalSnapshot } from '../../src/run';
import { SUBMISSION_LABEL } from '../../src/submission';
import { changedCount, collectSubmissions, MAX_COLLECT_ISSUES } from '../../scripts/submissions/collect';
import { formatContributed, mergeContributions } from '../../scripts/submissions/contributed';
import type { Issue } from '../../scripts/submissions/github';
import { BRANCH_RE, commitMessage, manualPrSummary, nothingSummary, prBody, prTitle } from '../../scripts/submissions/pullRequest';
import { REFERENCE_CHARACTERS } from '../../scripts/lib/lethality';
import { strengthMeter, verdictOf, type Strength } from '../../scripts/submissions/strength';
import { ACCEPTED_LABEL } from '../../scripts/submissions/submission';
import { formBody, fresh, oneRun, payloadOf } from './helpers';

const EMPTY = formatContributed([]);
const fixed = (lethality: number, verdict: Strength['verdict'] = 'within', atCap = false): ((s: RivalSnapshot) => Strength) => () => ({
  lethality,
  deep: lethality * 2,
  range: verdict === 'no range' ? null : { min: 10, median: 15, max: atCap ? 48 : 20, decks: 9, atCap },
  deepRange: verdict === 'no range' ? null : { min: 20, median: 30, max: 40, decks: 9, atCap: false },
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
    // Mentions and references in a name are neutralised (full-width @ and #), inside the code span.
    const shown = '\uFF20octocat \uFF031 [x](y)';
    expect(body).toContain(`### #15 from \` ${shown} \``);
    expect(body).toContain('**above the range: deadlier than every generated deck here, on at least one figure**');
    expect(body).toContain('| Floor 1\\, row 4\\: Kessa\\, ');
    expect((body.match(/<details><summary>/g) ?? []).length).toBe(merge.added.length);
    // The skipped issue: its reason is escaped, it is not closed.
    expect(body).toContain('- #30 was not included: its current text no longer passes the check\\: \\@\u2060evil \\<b\\>');
    expect(body).not.toMatch(/Closes #30/);
    // The hostile name appears only inside its code span, and never as written.
    expect(body.split(shown).length).toBe(2);
    expect(body).not.toContain(HOSTILE);
    expect(body).not.toContain('@octocat');
    expect(prTitle(merge, included)).toBe(`Add ${merge.added.length} contributed rival decks from 2 submissions`);
    expect(body).toContain('| Deck | Lethality (of 48) | Damage before falling (of 240) | Verdict |');
    expect(body).toContain('Strength, two figures');
    expect(body).toContain('- Read the decks above; an outlier in strength');
    expect(body).toContain('- To leave a deck out, delete its line');
    expect(body).toContain('(even if the other is below)');
    expect(body).toContain('| 25.0 (generated 10.0 to 20.0, median 15.0) | 50.0 (generated 20.0 to 40.0, median 30.0) | **above');
    expect(body).not.toContain('at the cap)');
  });

  it('says when the generated lethality range is at the cap', () => {
    const body = prBody(merge, included, [], fixed(48, 'within', true));
    expect(body).toContain('48.0 (generated 10.0 to 48.0 (at the cap), median 15.0)');
  });

  it('names that look like references or mentions stay inert in the body and the commit message', () => {
    const names = [
      { issue: 2, name: 'Closes #1 @octocat', snapshots: kessa },
      { issue: 3, name: 'Fixes GH-1', snapshots: orrin },
    ];
    const m = mergeContributions(EMPTY, names);
    const body = prBody(m, names, [], fixed(10));
    // The only ASCII # are issue references the collection itself writes, and markdown headings.
    const refs = body.match(/#\d+/g) ?? [];
    expect(refs.sort()).toEqual(['#2', '#2', '#3', '#3']);
    expect(body).not.toMatch(/@octocat|GH-1/i);
    expect(body).toContain('### #2 from ` Closes \uFF031 \uFF20octocat `');
    expect(body).toContain('### #3 from ` Fixes GH\u20111 `');
    const msg = commitMessage(m, names);
    expect(msg).not.toMatch(/[@#]|GH-1/i);
    expect(msg).toContain('from "Closes \uFF031 \uFF20octocat"');
    expect(msg).toContain('from "Fixes GH\u20111"');
  });

  it('says when there is no range, and does not close an issue with nothing added', () => {
    const dupMerge = mergeContributions(merge.text, [{ issue: 40, snapshots: kessa }]);
    const body = prBody(dupMerge, [{ issue: 40, name: 'Again', snapshots: kessa }], [], fixed(5, 'no range'));
    expect(body).toContain('No deck from this submission is added');
    expect(body).toContain('does not close the issue: close it by hand');
    expect(body).not.toMatch(/^Closes /m);
    expect(body).toMatch(/### Not added/);
    expect(body).toContain('the same deck is already in the contributed pool');
    // Two issues, one with decks added and one without: only the first is closed.
    const mixed = mergeContributions(EMPTY, [{ issue: 41, snapshots: kessa }, { issue: 42, snapshots: kessa }]);
    const both = [{ issue: 41, name: 'A', snapshots: kessa }, { issue: 42, name: 'B', snapshots: kessa }];
    expect(prBody(mixed, both, [], fixed(5)).match(/^Closes #\d+$/gm)).toEqual(['Closes #41']);
    expect(prTitle(mixed, both)).toBe(`Add ${kessa.length} contributed rival decks from 1 submission`);
  });

  it('lists earlier decks removed to make room under their own heading, apart from incoming decks not added', () => {
    // Three newer decks for each slot of kessa's run displace the ones merged earlier.
    const first = mergeContributions(EMPTY, [{ issue: 1, snapshots: kessa }]);
    const newer = [2, 3, 4].map((issue, k) => ({ issue, name: `N${issue}`, snapshots: kessa.map((s) => fresh(s, 100 + 10 * k)) }));
    const m = mergeContributions(first.text, newer);
    expect(m.madeRoom.length).toBeGreaterThan(0);
    expect(m.madeRoom.every((e) => e.issue === 1)).toBe(true);
    expect(m.displaced).toEqual([]);
    const body = prBody(m, newer, [], fixed(5));
    expect(body).toContain('### Removed to make room');
    expect(body).toMatch(/- From #1, ` /);
    // Earlier decks are not reported as incoming decks left out.
    expect(body).not.toContain('already get 3 newer contributed decks');
    expect(body.split('### Removed to make room')[0]).not.toMatch(/#1,/);
    expect(body).not.toMatch(/Closes #1$/m);
    expect(commitMessage(m, newer)).toContain('- an earlier deck from issue 1 removed to make room');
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
    expect(msg).toMatch(/^- issue 9: \d+ decks added, from "Evil Co-authored-by: x <a\uFF20b\.c> fixes \uFF031 \uFF20octocat"$/m);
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

  it('counts a removal of no-longer-legal entries as a change, with no issue closed', () => {
    const merged = mergeContributions(EMPTY, [{ issue: 3, snapshots: kessa }]);
    const raw = JSON.parse(merged.text) as { rivals: { rival: { deck: string[] } }[] };
    raw.rivals[0]!.rival.deck[0] = 'gone-card';
    const file = JSON.stringify(raw);
    const none = collectSubmissions([], merged.text, fixed(1));
    expect(changedCount(none)).toBe(0);
    const c = collectSubmissions([], file, fixed(1));
    expect(c.merge.added).toEqual([]);
    expect(changedCount(c)).toBe(1);
    expect(c.title).toBe('Remove 1 contributed rival deck that is no longer legal');
    expect(c.body).toContain('### Removed: no longer legal');
    expect(c.body).toContain('It closes no issue.');
    expect(c.body).not.toMatch(/^Closes /m);
    // No deck listed, so no strength explanation.
    expect(c.body).not.toContain('Strength, two figures');
    expect(c.body).not.toContain('The verdict is');
    // Nor the bullet about reading the decks.
    expect(c.body).toContain('### Before merging');
    expect(c.body).not.toContain('Read the decks above');
    expect(c.body).not.toContain('To leave a deck out');
    expect(c.commit).toContain('- entry 0 removed: no longer legal');
    expect(c.merge.text).not.toContain('gone-card');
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
    // The panel is the reference characters' generated decks there (scripts/lib/lethality.ts).
    expect(st.range!.decks).toBe(generatedRivals.filter((s) => s.floor === 1 && s.row === 4 && REFERENCE_CHARACTERS.includes(s.characterId)).length);
    expect(st.range!.decks).toBe(9);
    expect(st.lethality).toBeGreaterThanOrEqual(st.range!.min);
    expect(st.lethality).toBeLessThanOrEqual(st.range!.max);
    expect(st.verdict).toBe('within');
    expect(measure(g)).toEqual(st);
    expect(strengthMeter([])(g)).toMatchObject({ verdict: 'no range', range: null, deepRange: null });
    // The second figure stays well under its cap.
    expect(st.deep).toBeGreaterThanOrEqual(st.deepRange!.min);
    expect(st.deep).toBeLessThanOrEqual(st.deepRange!.max);
    expect(st.deepRange!.atCap).toBe(false);
  });

  it('the verdict looks at both figures: above if either is above (above wins), below if either is below', () => {
    const r = (min: number, max: number) => ({ min, median: (min + max) / 2, max, decks: 5, atCap: false });
    expect(verdictOf([[15, r(10, 20)], [30, r(20, 40)]])).toBe('within');
    expect(verdictOf([[25, r(10, 20)], [30, r(20, 40)]])).toBe('above');
    expect(verdictOf([[15, r(10, 20)], [45, r(20, 40)]])).toBe('above');
    expect(verdictOf([[5, r(10, 20)], [30, r(20, 40)]])).toBe('below');
    expect(verdictOf([[15, r(10, 20)], [10, r(20, 40)]])).toBe('below');
    expect(verdictOf([[25, r(10, 20)], [10, r(20, 40)]])).toBe('above');
    expect(verdictOf([[5, r(10, 20)], [45, r(20, 40)]])).toBe('above');
    expect(verdictOf([[5, null], [45, null]])).toBe('no range');
    expect(verdictOf([[25, r(10, 20)], [45, null]])).toBe('above');
  });

  it("the reviewer's example: Kessa's floor 1 row 4 deck moved to row 8 is above on lethality, within on the other figure, and reads above", () => {
    const measure = strengthMeter();
    const moved = generatedRivals
      .filter((s) => s.characterId === 'kessa' && s.floor === 1 && s.row === 4)
      .map((s) => ({ ...s, row: 8 }))
      .filter((s) => validateRivalSnapshot(s).ok)
      .map(measure);
    const split = moved.filter((x) => x.lethality > x.range!.max && x.deep >= x.deepRange!.min && x.deep <= x.deepRange!.max);
    expect(split.length).toBeGreaterThan(0);
    for (const x of split) expect(x.verdict).toBe('above');
    // Every generated deck moved to another row: lethality above its range always reads above.
    for (const s of generatedRivals) {
      for (let row = 4; row <= 8; row++) {
        const c = { ...s, row };
        if (row === s.row || !validateRivalSnapshot(c).ok) continue;
        const x = measure(c);
        if (x.range && (x.lethality > x.range.max || x.deep > x.deepRange!.max)) expect(x.verdict).toBe('above');
      }
    }
  });

  it('lethality saturates at the deepest floors, and says so; damage before falling does not', () => {
    const measure = strengthMeter();
    const g = generatedRivals.find((s) => s.floor === 3 && s.row === 6)!;
    const st = measure(g);
    expect(st.range!.max).toBe(48);
    expect(st.range!.atCap).toBe(true);
    expect(st.deepRange!.atCap).toBe(false);
    expect(st.deepRange!.max).toBeLessThan(240);
    expect(st.deepRange!.max).toBeGreaterThan(st.deepRange!.min);
  });
});

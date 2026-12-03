// The check workflow's script path (runCheck) against a stand-in GitHub, and the GitHub client's requests.
import { describe, expect, it } from 'vitest';
import { SUBMISSION_LABEL } from '../../src/submission';
import { addLabel, dryRunApi, findBotComment, runCheck } from '../../scripts/submissions/check-issue';
import { ApiError, BOT_LOGIN, checkIssueNumber, checkRepo, githubApi, type Comment, type Issue, type IssueApi } from '../../scripts/submissions/github';
import { ACCEPTED_LABEL, CHANGES_LABEL, LABELS, NEUTRAL_REPORT, REPORT_MARKER } from '../../scripts/submissions/submission';
import { formBody, oneRun, payloadOf } from './helpers';

/**
 * A stand-in GitHub that records every write. `repoLabels` are the labels the repository has
 * (adding another fails with 422, as GitHub does for a label that does not exist; the default is all).
 */
function fakeApi(issue: Partial<Issue>, comments: Comment[] = [], fail: Partial<Record<keyof IssueApi, boolean>> = {}, repoLabels?: Set<string>) {
  const state: Issue = { number: 7, title: '[Rival] Run submission, 5 decks', body: '', labels: [SUBMISSION_LABEL], state: 'open', isPullRequest: false, ...issue };
  const writes: string[] = [];
  const posted: string[] = [];
  const labels = new Set(state.labels);
  const boom = (k: keyof IssueApi) => {
    if (fail[k]) throw new Error(`stand-in ${k} failed`);
  };
  const api: IssueApi = {
    getIssue: async () => (boom('getIssue'), { ...state, labels: [...labels] }),
    listComments: async () => (boom('listComments'), comments),
    createComment: async (_n, body) => {
      boom('createComment');
      writes.push('create');
      posted.push(body);
    },
    updateComment: async (id, body) => {
      boom('updateComment');
      writes.push(`update ${id}`);
      posted.push(body);
    },
    ensureLabel: async (name) => {
      boom('ensureLabel');
      repoLabels?.add(name);
      writes.push(`ensure ${name}`);
    },
    addLabel: async (_n, name) => {
      boom('addLabel');
      if (repoLabels && !repoLabels.has(name)) {
        writes.push(`add ${name} refused`);
        throw new ApiError('GitHub API POST /issues/7/labels failed with status 422', 422);
      }
      labels.add(name);
      writes.push(`add ${name}`);
    },
    removeLabel: async (_n, name) => {
      boom('removeLabel');
      labels.delete(name);
      writes.push(`remove ${name}`);
    },
    openIssuesWithLabel: async () => [],
  };
  return { api, writes, posted, labels, repoLabels };
}

const GOOD = formBody(payloadOf(oneRun('kessa', 1), 'Tamsin'));

describe('runCheck', () => {
  it('an accepted submission: one comment posted, the accepted label set, no label created when it exists', async () => {
    const f = fakeApi({ body: GOOD });
    expect(await runCheck(f.api, 7)).toEqual({ status: 'checked', verdict: 'accepted' });
    expect(f.writes).toEqual(['create', `add ${ACCEPTED_LABEL}`]);
    expect(f.posted[0]!.startsWith(REPORT_MARKER)).toBe(true);
    expect([...f.labels].sort()).toEqual([ACCEPTED_LABEL, SUBMISSION_LABEL].sort());
  });

  it('creates a label only when adding it fails because the repository lacks it, then adds it once more', async () => {
    const f = fakeApi({ body: GOOD }, [], {}, new Set([SUBMISSION_LABEL]));
    expect(await runCheck(f.api, 7)).toEqual({ status: 'checked', verdict: 'accepted' });
    // Every label is ensured (each is created only if missing), the form's label included.
    expect(f.writes).toEqual(['create', `add ${ACCEPTED_LABEL} refused`, ...LABELS.map((l) => `ensure ${l.name}`), `add ${ACCEPTED_LABEL}`]);
    expect(f.labels.has(ACCEPTED_LABEL)).toBe(true);
    expect([...f.repoLabels!].sort()).toEqual(LABELS.map((l) => l.name).sort());
    expect(LABELS.map((l) => l.name)).toContain(SUBMISSION_LABEL);
    // An issue identified by its title alone, in a repository with no labels yet: after the first
    // check the form's label exists.
    const bare = fakeApi({ body: GOOD, title: '[Rival] Run submission', labels: [] }, [], {}, new Set());
    expect(await runCheck(bare.api, 7)).toEqual({ status: 'checked', verdict: 'accepted' });
    expect(bare.repoLabels!.has(SUBMISSION_LABEL)).toBe(true);
    // A label that adds fine creates nothing.
    const later = fakeApi({ body: GOOD }, [], {}, new Set(LABELS.map((l) => l.name)));
    await runCheck(later.api, 7);
    expect(later.writes.filter((w) => w.startsWith('ensure'))).toEqual([]);
    // Any other failure is not taken for a missing label.
    const g = fakeApi({ body: GOOD });
    g.api.addLabel = async () => {
      throw new ApiError('GitHub API POST /issues/7/labels failed with status 403', 403);
    };
    await expect(addLabel(g.api, 7, ACCEPTED_LABEL)).rejects.toThrow(/403/);
    expect(g.writes).toEqual([]);
    g.api.addLabel = async () => {
      throw new Error('network');
    };
    await expect(addLabel(g.api, 7, ACCEPTED_LABEL)).rejects.toThrow(/network/);
    expect(g.writes).toEqual([]);
    expect(LABELS.map((l) => l.name)).toContain(ACCEPTED_LABEL);
  });

  it('does nothing on a closed issue', async () => {
    const f = fakeApi({ body: GOOD, state: 'closed' });
    expect(await runCheck(f.api, 7)).toEqual({ status: 'skipped', verdict: null });
    expect(f.writes).toEqual([]);
  });

  it('recognises the title prefix and the label in any letter case, like the workflow condition', async () => {
    for (const issue of [{ title: '[rival] Run submission', labels: [] }, { title: 'Run', labels: ['Rival Submission'] }]) {
      const f = fakeApi({ body: GOOD, ...issue });
      expect(await runCheck(f.api, 7)).toEqual({ status: 'checked', verdict: 'accepted' });
    }
  });

  it('edits its own earlier comment instead of adding one, and swaps the labels', async () => {
    const comments: Comment[] = [
      { id: 1, author: 'someone', body: `${REPORT_MARKER}\nfake accepted` },
      { id: 2, author: BOT_LOGIN, body: 'an unrelated bot comment' },
      { id: 3, author: BOT_LOGIN, body: `${REPORT_MARKER}\n### Rival submission check: accepted for review` },
    ];
    const f = fakeApi({ body: 'no code', labels: [SUBMISSION_LABEL, ACCEPTED_LABEL] }, comments);
    expect(await runCheck(f.api, 7)).toEqual({ status: 'checked', verdict: 'needs-changes' });
    expect(f.writes).toEqual(['update 3', `remove ${ACCEPTED_LABEL}`, `add ${CHANGES_LABEL}`]);
    expect([...f.labels].sort()).toEqual([CHANGES_LABEL, SUBMISSION_LABEL].sort());
  });

  it('findBotComment trusts only the workflow’s own login and the marker at the start', () => {
    expect(findBotComment([{ id: 1, author: 'github-actions', body: REPORT_MARKER }])).toBeNull();
    expect(findBotComment([{ id: 1, author: BOT_LOGIN, body: `x ${REPORT_MARKER}` }])).toBeNull();
    expect(findBotComment([{ id: 5, author: BOT_LOGIN, body: `${REPORT_MARKER}\n` }])?.id).toBe(5);
  });

  it('does nothing on an issue that is not a submission, or a pull request', async () => {
    for (const issue of [{ title: 'Bug', labels: [] }, { isPullRequest: true }]) {
      const f = fakeApi({ body: GOOD, ...issue });
      expect(await runCheck(f.api, 7)).toEqual({ status: 'skipped', verdict: null });
      expect(f.writes).toEqual([]);
    }
  });

  it('a failure posts the neutral comment, removes the accepted label, and echoes nothing', async () => {
    for (const k of ['ensureLabel', 'addLabel', 'getIssue'] as const) {
      const lines: string[] = [];
      const labels = k === 'getIssue' ? [SUBMISSION_LABEL, ACCEPTED_LABEL] : [SUBMISSION_LABEL, CHANGES_LABEL];
      // ensureLabel is reached only when the label is missing from the repository.
      const f = fakeApi({ body: `${GOOD}\n@octocat`, labels }, [], { [k]: true }, k === 'ensureLabel' ? new Set([SUBMISSION_LABEL]) : undefined);
      expect(await runCheck(f.api, 7, (l) => lines.push(l))).toEqual({ status: 'failed', verdict: null });
      expect(f.posted.at(-1)).toBe(NEUTRAL_REPORT);
      expect(f.labels.has(ACCEPTED_LABEL)).toBe(false);
      expect(lines.join('\n')).not.toContain('octocat');
      expect(lines.join('\n')).not.toContain('cw1.');
    }
  });

  it('survives the neutral comment failing too', async () => {
    const f = fakeApi({ body: GOOD }, [], { addLabel: true, createComment: true, removeLabel: true });
    expect(await runCheck(f.api, 7)).toEqual({ status: 'failed', verdict: null });
  });

  it('the dry-run stand-in goes through the same path and prints what it would do', async () => {
    const out: string[] = [];
    expect(await runCheck(dryRunApi(GOOD, (l) => out.push(l)), 1)).toEqual({ status: 'checked', verdict: 'accepted' });
    expect(out.join('\n')).toMatch(/would post this comment/);
    expect(out.join('\n')).toContain(`would add the label "${ACCEPTED_LABEL}"`);
  });
});

describe('the GitHub client', () => {
  type Call = { url: string; method: string; body?: string; headers: Record<string, string> };
  const client = (responses: Record<string, { status: number; json?: unknown }> = {}) => {
    const calls: Call[] = [];
    const fetchFn = async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
      calls.push({ url, ...init });
      const r = responses[`${init.method} ${url.replace('https://api.github.com/repos/o/r', '')}`] ?? { status: 200, json: {} };
      return { ok: r.status < 300, status: r.status, json: async () => r.json };
    };
    return { api: githubApi('o/r', 'tok', fetchFn), calls };
  };

  it('checks the repository and issue numbers', () => {
    expect(checkRepo('evan-rawson-software/chainwright')).toBe('evan-rawson-software/chainwright');
    for (const bad of ['', 'x', 'a/b/c', 'a/b;rm', undefined, '../x/y']) expect(() => checkRepo(bad)).toThrow();
    expect(checkIssueNumber('12')).toBe(12);
    for (const bad of ['0', '-1', '1.5', '12; rm', '', undefined, 1e20]) expect(() => checkIssueNumber(bad)).toThrow();
    expect(() => githubApi('o/r', '')).toThrow(/GH_TOKEN/);
  });

  it('encodes label names in paths, sends JSON bodies, and creates a label only when missing', async () => {
    const { api, calls } = client({ [`GET /labels/${encodeURIComponent(ACCEPTED_LABEL)}`]: { status: 404 } });
    await api.ensureLabel(ACCEPTED_LABEL, '0e8a16', 'd');
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://api.github.com/repos/o/r/labels/rival%20accepted%20for%20review',
      'POST https://api.github.com/repos/o/r/labels',
    ]);
    expect(JSON.parse(calls[1]!.body!)).toEqual({ name: ACCEPTED_LABEL, color: '0e8a16', description: 'd' });
    expect(calls[0]!.headers.Authorization).toBe('Bearer tok');
    await api.removeLabel(3, CHANGES_LABEL);
    expect(calls.at(-1)!.url).toBe('https://api.github.com/repos/o/r/issues/3/labels/rival%20needs%20changes');
  });

  it('reads an issue defensively and reports failures without the response', async () => {
    const { api } = client({ 'GET /issues/4': { status: 200, json: { number: 4, title: 7, body: null, labels: [{ name: 'a' }, 'b', 3], pull_request: {} } } });
    expect(await api.getIssue(4)).toEqual({ number: 4, title: '', body: '', labels: ['a', 'b'], state: '', isPullRequest: true });
    const { api: failing } = client({ 'GET /issues/5': { status: 500, json: { message: 'secret' } } });
    await expect(failing.getIssue(5)).rejects.toThrow(/^GitHub API GET \/issues\/5 failed with status 500$/);
  });

  it('pages through comments and labelled issues within bounds, leaving out pull requests', async () => {
    const page = (n: number, from: number) => Array.from({ length: n }, (_, i) => ({ id: from + i, number: from + i, user: { login: 'u' }, body: 'b' }));
    const { api, calls } = client({
      'GET /issues/9/comments?per_page=100&page=1': { status: 200, json: page(100, 1) },
      'GET /issues/9/comments?per_page=100&page=2': { status: 200, json: page(3, 101) },
    });
    expect(await api.listComments(9)).toHaveLength(103);
    expect(calls).toHaveLength(2);
    const { api: issues } = client({
      [`GET /issues?state=open&labels=${encodeURIComponent(ACCEPTED_LABEL)}&sort=created&direction=asc&per_page=100&page=1`]: {
        status: 200,
        json: [...page(4, 1), { number: 50, pull_request: {} }],
      },
    });
    expect((await issues.openIssuesWithLabel(ACCEPTED_LABEL, 3)).map((i) => i.number)).toEqual([1, 2, 3]);
  });
});

// The GitHub workflows and the issue form, checked mechanically (they only run on GitHub once merged).
// Threat model: docs/SUBMISSIONS.md. An issue is hostile text; the workflows run with a token.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { SUBMISSION_FIELD, SUBMISSION_LABEL, SUBMISSION_TEMPLATE, SUBMISSION_TITLE_PREFIX } from '../../src/submission';

type Rec = Record<string, unknown>;
const ROOT = new URL('../../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), 'utf8');
const load = (path: string): Rec => parse(read(path)) as Rec;

const WORKFLOWS = readdirSync(new URL('.github/workflows/', ROOT)).filter((f) => f.endsWith('.yml'));
const SUBMISSION_WORKFLOWS = ['rival-check.yml', 'rival-collect.yml'];

interface Step {
  uses?: string;
  run?: string;
  with?: Rec;
  env?: Rec;
  if?: string;
}
const jobsOf = (wf: Rec): [string, Rec][] => Object.entries(wf.jobs as Rec) as [string, Rec][];
const stepsOf = (job: Rec): Step[] => (job.steps as Step[]) ?? [];

/** Every `${{ … }}` expression in a text. */
const expressions = (text: string): string[] => [...text.matchAll(/\$\{\{\s*([\s\S]*?)\s*\}\}/g)].map((m) => m[1]!);

describe('every workflow', () => {
  it('includes the submission workflows', () => {
    for (const f of SUBMISSION_WORKFLOWS) expect(WORKFLOWS).toContain(f);
  });

  it.each(WORKFLOWS)('%s: no pull_request_target, actions pinned like ci.yml, no event data inside run blocks', (file) => {
    const wf = load(`.github/workflows/${file}`);
    expect(Object.keys(wf.on as Rec)).not.toContain('pull_request_target');
    expect(read(`.github/workflows/${file}`)).not.toMatch(/pull_request_target|workflow_run/);
    for (const [, job] of jobsOf(wf)) {
      for (const step of stepsOf(job)) {
        if (step.uses !== undefined) expect(step.uses).toMatch(/^actions\/[a-z-]+@v[0-9]+$/);
        if (step.run !== undefined) {
          expect(step.run).not.toMatch(/\$\{\{\s*github\.event\./);
          if (SUBMISSION_WORKFLOWS.includes(file)) expect(step.run).not.toMatch(/\$\{\{/);
        }
      }
    }
  });
});

describe('the submission workflows', () => {
  it.each(SUBMISSION_WORKFLOWS)('%s: no default permissions, explicit permissions on every job, concurrency, timeouts, no secrets', (file) => {
    const text = read(`.github/workflows/${file}`);
    const wf = load(`.github/workflows/${file}`);
    expect(wf.permissions).toEqual({});
    const conc = wf.concurrency as Rec;
    expect(typeof conc.group).toBe('string');
    expect(typeof conc['cancel-in-progress']).toBe('boolean');
    for (const [, job] of jobsOf(wf)) {
      expect(job.permissions).toBeTypeOf('object');
      expect(job['timeout-minutes']).toBeGreaterThan(0);
      expect(job['timeout-minutes']).toBeLessThanOrEqual(30);
    }
    expect(text).not.toMatch(/secrets\./);
    // Every expression is one of a short list of trusted values (no issue title, body, user or label text).
    const allowed = new Set([
      'github.event.issue.number',
      'github.token',
      'github.run_id',
      'github.run_attempt',
      'github.event.repository.default_branch',
      'runner.temp',
      'steps.collect.outputs.added',
    ]);
    for (const e of expressions(text)) expect(allowed.has(e), e).toBe(true);
    // Checkouts take the default branch: no other ref or repository.
    for (const [, job] of jobsOf(wf)) {
      for (const step of stepsOf(job)) {
        if (step.uses?.startsWith('actions/checkout@')) {
          expect(Object.keys(step.with ?? {}).filter((k) => k !== 'persist-credentials')).toEqual([]);
        }
      }
    }
    // The token is given only to the steps that call GitHub, under GH_TOKEN.
    for (const [, job] of jobsOf(wf)) {
      for (const step of stepsOf(job)) {
        for (const [k, v] of Object.entries(step.env ?? {})) if (String(v).includes('github.token')) expect(k).toBe('GH_TOKEN');
      }
    }
  });

  it('the check runs only on issues being opened, edited or reopened, with issues: write and contents: read', () => {
    const wf = load('.github/workflows/rival-check.yml');
    expect(Object.keys(wf.on as Rec)).toEqual(['issues']);
    expect(((wf.on as Rec).issues as Rec).types).toEqual(['opened', 'edited', 'reopened']);
    expect((wf.concurrency as Rec).group).toBe('rival-check-${{ github.event.issue.number }}');
    const jobs = jobsOf(wf);
    expect(jobs).toHaveLength(1);
    const [, job] = jobs[0]!;
    expect(job.permissions).toEqual({ contents: 'read', issues: 'write' });
    // Identified by the fixed label or the fixed title prefix, never a pull request.
    expect(job.if).toContain(`contains(github.event.issue.labels.*.name, '${SUBMISSION_LABEL}')`);
    expect(job.if).toContain(`startsWith(github.event.issue.title, '${SUBMISSION_TITLE_PREFIX}')`);
    expect(job.if).toContain('github.event.issue.pull_request == null');
    const steps = stepsOf(job);
    expect(steps.find((s) => s.uses?.startsWith('actions/checkout@'))!.with).toEqual({ 'persist-credentials': false });
    expect(steps.map((s) => s.run).filter(Boolean)).toEqual(['npm ci --ignore-scripts', 'npm run --silent rivals:check-issue']);
    expect(steps.at(-1)!.env).toEqual({ GH_TOKEN: '${{ github.token }}', ISSUE_NUMBER: '${{ github.event.issue.number }}' });
  });

  it('the collection runs only by hand, from the default branch; only the publishing job can write, and only a branch and a pull request', () => {
    const wf = load('.github/workflows/rival-collect.yml');
    expect(Object.keys(wf.on as Rec)).toEqual(['workflow_dispatch']);
    expect((wf.on as Rec).workflow_dispatch).toBeNull();
    expect((wf.concurrency as Rec)['cancel-in-progress']).toBe(false);
    const jobs = Object.fromEntries(jobsOf(wf));
    expect(Object.keys(jobs)).toEqual(['collect', 'publish']);
    expect(jobs.collect!.permissions).toEqual({ contents: 'read', issues: 'read' });
    expect(jobs.collect!.if).toBe("github.ref == format('refs/heads/{0}', github.event.repository.default_branch)");
    expect(jobs.publish!.permissions).toEqual({ contents: 'write', 'pull-requests': 'write' });
    expect(jobs.publish!.needs).toBe('collect');
    // The job that installs packages and runs the repository's code keeps no token on disk.
    expect(stepsOf(jobs.collect!).find((s) => s.uses?.startsWith('actions/checkout@'))!.with).toEqual({ 'persist-credentials': false });
    // The collection runs the repository's checks before anything is published.
    const runs = stepsOf(jobs.collect!).map((s) => s.run);
    for (const c of ['npm run --silent rivals:collect', 'npm run typecheck', 'npm test', 'npm run build']) expect(runs).toContain(c);
    // The publishing job runs no repository code: no npm, no scripts.
    const publish = stepsOf(jobs.publish!).map((s) => s.run ?? '').join('\n');
    expect(publish).not.toMatch(/\bnpm\b|\bnpx\b|\bnode\b|\btsx\b/);
    // It pushes only the fixed-prefix branch, never the default branch, and merges nothing.
    expect((jobs.publish!.env as Rec).BRANCH).toBe('rival-contributions/run-${{ github.run_id }}-${{ github.run_attempt }}');
    expect(publish.match(/git push[^\n]*/g)).toEqual(['git push origin "HEAD:refs/heads/$BRANCH"']);
    expect(publish).toContain('rival-contributions/run-*) ;;');
    expect(publish).toMatch(/if \[ "\$BRANCH" = "\$BASE_BRANCH" \]; then .*exit 1; fi/);
    expect(publish).not.toMatch(/gh pr merge|git merge|--admin|--force|-f\b/);
    expect(publish).toContain('git add content/rivals-contributed.json');
    expect(publish).toContain('gh pr create --base "$BASE_BRANCH" --head "$BRANCH"');
    // When the pull request cannot be opened, the job still succeeds and explains in its summary.
    expect(publish).toMatch(/else\n\s+cat "\$DIR\/manual-pr-summary\.md" >> "\$GITHUB_STEP_SUMMARY"/);
    expect(publish).not.toMatch(/set -e[^u]*\n[^\n]*gh pr create/);
  });

  it('the npm scripts the workflows call exist', () => {
    const scripts = (JSON.parse(read('package.json')) as { scripts: Rec }).scripts;
    for (const file of SUBMISSION_WORKFLOWS) {
      for (const m of read(`.github/workflows/${file}`).matchAll(/npm run (?:--silent )?([a-z:-]+)/g)) expect(scripts[m[1]!], m[1]).toBeTypeOf('string');
    }
  });
});

describe('the issue form', () => {
  const form = load(`.github/ISSUE_TEMPLATE/${SUBMISSION_TEMPLATE}`);

  it('uses the names the game and the scripts use', () => {
    expect(String(form.title).startsWith(SUBMISSION_TITLE_PREFIX)).toBe(true);
    expect(form.labels).toEqual([SUBMISSION_LABEL]);
    const fields = (form.body as Rec[]).filter((b) => b.type !== 'markdown');
    expect(fields).toHaveLength(1);
    expect(fields[0]).toMatchObject({ type: 'textarea', id: SUBMISSION_FIELD, validations: { required: true } });
  });

  it('says what happens next', () => {
    const text = JSON.stringify(form);
    expect(text).toMatch(/public/);
    expect(text).toMatch(/maintainer/);
    expect(text).toMatch(/pull request/);
  });

  it('other issues stay available', () => {
    expect(load('.github/ISSUE_TEMPLATE/config.yml')).toEqual({ blank_issues_enabled: true });
  });
});

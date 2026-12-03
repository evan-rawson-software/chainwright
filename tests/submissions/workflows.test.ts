// The GitHub workflows and the issue form, checked mechanically (they only run on GitHub once merged).
// Threat model: docs/SUBMISSIONS.md. An issue is hostile text; the workflows run with a token.
// Each rule is a function returning the problems it finds, run on the real files (no problems) and
// on mutated copies (the problem is found), so a weakened workflow cannot pass by accident.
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
const clone = <T>(x: T): T => structuredClone(x);

/** Every `${{ … }}` expression in a text. */
const expressions = (text: string): string[] => [...text.matchAll(/\$\{\{\s*([\s\S]*?)\s*\}\}/g)].map((m) => m[1]!);

/**
 * Why an expression must not appear in a run block, or null. Anything that can reach the event
 * payload or the head ref, in any spelling: github.event.x, github['event'], format('{0}',
 * github.event.x), github.head_ref, the whole github or inputs object (toJSON(github)), inputs.x.
 */
export function runExpressionProblem(expr: string): string | null {
  const e = expr.replace(/\s+/g, ' ');
  if (/\b(event|head_ref)\b/i.test(e)) return `reads the event or head ref: ${expr}`;
  if (/\binputs\b/.test(e)) return `reads workflow inputs: ${expr}`;
  if (/\bgithub\b(?!\s*\.\s*(run_id|run_attempt|run_number|repository|sha|workspace|token|ref_name|server_url)\b)/.test(e)) return `passes the github context on: ${expr}`;
  return null;
}

/** Rules for every workflow: no dangerous triggers, actions pinned like ci.yml, nothing from the event inside run blocks. */
function generalProblems(wf: Rec): string[] {
  const out: string[] = [];
  const on = wf.on as Rec;
  for (const t of ['pull_request_target', 'workflow_run']) if (Object.keys(on).includes(t)) out.push(`trigger ${t}`);
  for (const [name, job] of jobsOf(wf)) {
    for (const step of stepsOf(job)) {
      if (step.uses !== undefined && !/^actions\/[a-z-]+@v[0-9]+$/.test(step.uses)) out.push(`${name}: unpinned or third-party action ${step.uses}`);
      if (step.run !== undefined) for (const e of expressions(step.run)) {
        const p = runExpressionProblem(e);
        if (p) out.push(`${name}: run block ${p}`);
      }
    }
  }
  return out;
}

const ALLOWED_EXPRESSIONS = new Set([
  'github.event.issue.number',
  'github.token',
  'github.run_id',
  'github.run_attempt',
  'github.event.repository.default_branch',
  'runner.temp',
  'steps.collect.outputs.changed',
]);

/** Rules for the submission workflows. */
function submissionProblems(wf: Rec, text: string): string[] {
  const out: string[] = [];
  if (JSON.stringify(wf.permissions) !== '{}') out.push('top-level permissions are not {}');
  const conc = wf.concurrency as Rec | undefined;
  if (!conc || typeof conc.group !== 'string' || typeof conc['cancel-in-progress'] !== 'boolean') out.push('no concurrency');
  if (/secrets\./.test(text)) out.push('uses secrets');
  for (const e of expressions(text)) if (!ALLOWED_EXPRESSIONS.has(e)) out.push(`expression not allowed: ${e}`);
  for (const [name, job] of jobsOf(wf)) {
    if (typeof job.permissions !== 'object' || job.permissions === null) out.push(`${name}: no explicit permissions`);
    const t = job['timeout-minutes'];
    if (typeof t !== 'number' || t <= 0 || t > 30) out.push(`${name}: no timeout`);
    for (const step of stepsOf(job)) {
      if (step.run !== undefined && /\$\{\{/.test(step.run)) out.push(`${name}: an expression inside a run block`);
      if (step.uses?.startsWith('actions/checkout@') && Object.keys(step.with ?? {}).some((k) => k !== 'persist-credentials')) out.push(`${name}: checkout of another ref or repository`);
      for (const [k, v] of Object.entries(step.env ?? {})) if (String(v).includes('github.token') && k !== 'GH_TOKEN') out.push(`${name}: token under ${k}`);
    }
  }
  return out;
}

/** The check workflow's own rules. */
function checkWorkflowProblems(wf: Rec): string[] {
  const out: string[] = [];
  const on = wf.on as Rec;
  if (JSON.stringify(Object.keys(on)) !== '["issues"]') out.push('triggers other than issues');
  if (JSON.stringify((on.issues as Rec)?.types) !== '["opened","edited","reopened"]') out.push('issue event types');
  if ((wf.concurrency as Rec)?.group !== 'rival-check-${{ github.event.issue.number }}') out.push('concurrency group');
  const jobs = jobsOf(wf);
  if (jobs.length !== 1) return [...out, 'not exactly one job'];
  const [, job] = jobs[0]!;
  if (JSON.stringify(job.permissions) !== JSON.stringify({ contents: 'read', issues: 'write' })) out.push('job permissions');
  const cond = String(job.if ?? '').replace(/\s+/g, ' ');
  for (const part of [
    `contains(github.event.issue.labels.*.name, '${SUBMISSION_LABEL}')`,
    `startsWith(github.event.issue.title, '${SUBMISSION_TITLE_PREFIX}')`,
    'github.event.issue.pull_request == null',
    "github.event.issue.state == 'open'",
    "(github.event.action != 'edited' || github.event.changes.body != null)",
  ]) {
    if (!cond.includes(part)) out.push(`condition lacks ${part}`);
  }
  const steps = stepsOf(job);
  if (JSON.stringify(steps.find((s) => s.uses?.startsWith('actions/checkout@'))?.with) !== '{"persist-credentials":false}') out.push('checkout keeps the token');
  if (JSON.stringify(steps.map((s) => s.run).filter(Boolean)) !== JSON.stringify(['npm ci --ignore-scripts', 'npm run --silent rivals:check-issue'])) out.push('run steps');
  if (JSON.stringify(steps.at(-1)?.env) !== JSON.stringify({ GH_TOKEN: '${{ github.token }}', ISSUE_NUMBER: '${{ github.event.issue.number }}' })) out.push('script env');
  return out;
}

/** The collection workflow's own rules. */
function collectWorkflowProblems(wf: Rec): string[] {
  const out: string[] = [];
  const on = wf.on as Rec;
  if (JSON.stringify(Object.keys(on)) !== '["workflow_dispatch"]' || on.workflow_dispatch !== null) out.push('triggers other than a plain workflow_dispatch');
  if ((wf.concurrency as Rec)?.['cancel-in-progress'] !== false) out.push('concurrency cancels');
  const jobs = Object.fromEntries(jobsOf(wf));
  if (JSON.stringify(Object.keys(jobs)) !== '["collect","publish"]') return [...out, 'jobs'];
  const collect = jobs.collect!;
  const publish = jobs.publish!;
  if (JSON.stringify(collect.permissions) !== JSON.stringify({ contents: 'read', issues: 'read' })) out.push('collect permissions');
  if (collect.if !== "github.ref == format('refs/heads/{0}', github.event.repository.default_branch)") out.push('collect runs off the default branch');
  if (JSON.stringify(publish.permissions) !== JSON.stringify({ contents: 'write', 'pull-requests': 'write' })) out.push('publish permissions');
  if (publish.needs !== 'collect') out.push('publish does not wait for collect');
  if (JSON.stringify(stepsOf(collect).find((s) => s.uses?.startsWith('actions/checkout@'))?.with) !== '{"persist-credentials":false}') out.push('collect checkout keeps the token');
  const runs = stepsOf(collect).map((s) => s.run);
  for (const c of ['npm run --silent rivals:collect', 'npm run typecheck', 'npm test', 'npm run build']) if (!runs.includes(c)) out.push(`collect does not run ${c}`);
  const pub = stepsOf(publish).map((s) => s.run ?? '').join('\n');
  if (/\bnpm\b|\bnpx\b|\bnode\b|\btsx\b/.test(pub)) out.push('publish runs repository code');
  if ((publish.env as Rec)?.BRANCH !== 'rival-contributions/run-${{ github.run_id }}-${{ github.run_attempt }}') out.push('branch name');
  if (JSON.stringify(pub.match(/git push[^\n]*/g)) !== JSON.stringify(['git push origin "HEAD:refs/heads/$BRANCH"'])) out.push('pushes something else');
  if (!pub.includes('rival-contributions/run-*) ;;')) out.push('no branch prefix guard');
  if (!/if \[ "\$BRANCH" = "\$BASE_BRANCH" \]; then .*exit 1; fi/.test(pub)) out.push('no default-branch guard');
  if (/gh pr merge|git merge|--admin|--force|-f\b/.test(pub)) out.push('merges or forces');
  if (!pub.includes('git add content/rivals-contributed.json')) out.push('adds other files');
  if (!pub.includes('gh pr create --base "$BASE_BRANCH" --head "$BRANCH"')) out.push('pull request command');
  if (!/else\n\s+cat "\$DIR\/manual-pr-summary\.md" >> "\$GITHUB_STEP_SUMMARY"/.test(pub)) out.push('no by-hand fallback');
  return out;
}

describe('every workflow', () => {
  it('includes the submission workflows', () => {
    for (const f of SUBMISSION_WORKFLOWS) expect(WORKFLOWS).toContain(f);
  });

  it.each(WORKFLOWS)('%s: no pull_request_target or workflow_run, actions pinned like ci.yml, nothing from the event inside run blocks', (file) => {
    expect(generalProblems(load(`.github/workflows/${file}`))).toEqual([]);
    expect(read(`.github/workflows/${file}`)).not.toMatch(/pull_request_target|workflow_run/);
  });

  it('the run-block rule catches every spelling of event data', () => {
    for (const bad of [
      'github.event.issue.title',
      "format('{0}', github.event.comment.body)",
      "github['event'].comment.body",
      'github [ "event" ] . issue . body',
      'github.head_ref',
      "github['head_ref']",
      'toJSON(github)',
      'join(github.event.issue.labels.*.name)',
      'inputs.text',
      'fromJSON(toJSON(github)).event',
    ]) {
      expect(runExpressionProblem(bad), bad).not.toBeNull();
    }
    for (const ok of ['github.run_id', 'github.repository', 'runner.temp', 'steps.x.outputs.y', 'matrix.node']) expect(runExpressionProblem(ok), ok).toBeNull();
  });

  it('a workflow with such an expression in a run block is refused, ci.yml included', () => {
    const ci = load('.github/workflows/ci.yml');
    const bad = clone(ci);
    stepsOf(jobsOf(bad)[0]![1]).push({ run: "echo ${{ format('{0}', github.event.comment.body) }}" });
    expect(generalProblems(bad)).toHaveLength(1);
    const bad2 = clone(ci);
    stepsOf(jobsOf(bad2)[0]![1]).push({ run: "echo ${{ github['event'].comment.body }}" });
    expect(generalProblems(bad2)).toHaveLength(1);
    const bad3 = clone(ci);
    stepsOf(jobsOf(bad3)[0]![1]).push({ uses: 'someone/action@main' });
    expect(generalProblems(bad3)).toHaveLength(1);
    const bad4 = clone(ci);
    (bad4.on as Rec).pull_request_target = null;
    expect(generalProblems(bad4)).toHaveLength(1);
  });
});

describe('the submission workflows', () => {
  it.each(SUBMISSION_WORKFLOWS)('%s: no default permissions, explicit permissions on every job, concurrency, timeouts, no secrets, only allowed expressions', (file) => {
    expect(submissionProblems(load(`.github/workflows/${file}`), read(`.github/workflows/${file}`))).toEqual([]);
  });

  it('the check runs only on open issues being opened, reopened or edited in their body, with issues: write and contents: read', () => {
    expect(checkWorkflowProblems(load('.github/workflows/rival-check.yml'))).toEqual([]);
  });

  it('the collection runs only by hand, from the default branch; only the publishing job can write, and only a branch and a pull request', () => {
    expect(collectWorkflowProblems(load('.github/workflows/rival-collect.yml'))).toEqual([]);
  });

  describe('mutations are caught', () => {
    const checkText = read('.github/workflows/rival-check.yml');
    const collectText = read('.github/workflows/rival-collect.yml');

    it('the issue title in a run block', () => {
      const text = checkText.replace('run: npm run --silent rivals:check-issue', 'run: echo "${{ github.event.issue.title }}" && npm run --silent rivals:check-issue');
      expect(text).not.toBe(checkText);
      const wf = parse(text) as Rec;
      expect(generalProblems(wf).length).toBeGreaterThan(0);
      expect(submissionProblems(wf, text).length).toBeGreaterThan(0);
      expect(checkWorkflowProblems(wf).length).toBeGreaterThan(0);
    });

    it('the collect job keeping its token on disk', () => {
      const wf = parse(collectText) as Rec;
      const checkout = stepsOf((wf.jobs as Rec).collect as Rec).find((s) => s.uses?.startsWith('actions/checkout@'))!;
      delete checkout.with;
      expect(collectWorkflowProblems(wf)).toContain('collect checkout keeps the token');
    });

    it('more permissions for the publishing job', () => {
      const wf = parse(collectText) as Rec;
      ((wf.jobs as Rec).publish as Rec).permissions = { contents: 'write', 'pull-requests': 'write', actions: 'write' };
      expect(collectWorkflowProblems(wf)).toContain('publish permissions');
    });

    it('other triggers, a checkout ref, a secret, a lost condition', () => {
      const a = parse(checkText) as Rec;
      (a.on as Rec).issue_comment = { types: ['created'] };
      expect(checkWorkflowProblems(a)).toContain('triggers other than issues');
      const b = parse(collectText.replace('persist-credentials: false', 'persist-credentials: false\n          ref: ${{ github.event.inputs.ref }}')) as Rec;
      expect(submissionProblems(b, collectText).length + collectWorkflowProblems(b).length).toBeGreaterThan(0);
      const c = checkText.replace('GH_TOKEN: ${{ github.token }}', 'GH_TOKEN: ${{ secrets.PAT }}');
      expect(submissionProblems(parse(c) as Rec, c).length).toBeGreaterThan(0);
      const d = parse(checkText.replace("github.event.issue.state == 'open' &&", '')) as Rec;
      expect(checkWorkflowProblems(d)).toContain("condition lacks github.event.issue.state == 'open'");
    });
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

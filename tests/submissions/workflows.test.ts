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

/** GitHub runs workflow files ending .yml or .yaml. */
const isYaml = (f: string): boolean => /\.ya?ml$/.test(f);
const WORKFLOWS = readdirSync(new URL('.github/workflows/', ROOT)).filter(isYaml);
const SUBMISSION_WORKFLOWS = ['rival-check.yml', 'rival-collect.yml'];

interface Step {
  uses?: string;
  run?: string;
  with?: Rec;
  env?: Rec;
  if?: string;
  'continue-on-error'?: boolean;
}
const jobsOf = (wf: Rec): [string, Rec][] => Object.entries(wf.jobs as Rec) as [string, Rec][];
const stepsOf = (job: Rec): Step[] => (job.steps as Step[]) ?? [];
const clone = <T>(x: T): T => structuredClone(x);

/** Every `${{ … }}` expression in a text. */
const expressions = (text: string): string[] => [...text.matchAll(/\$\{\{\s*([\s\S]*?)\s*\}\}/g)].map((m) => m[1]!);

/** Whether an expression can read the event payload or the head ref, in any spelling. */
const readsEvent = (expr: string): boolean => /\b(event|head_ref)\b/i.test(expr);

/**
 * Why an expression must not appear in a run block, or null. Anything that can reach the event
 * payload or the head ref, in any spelling: github.event.x, github['event'], format('{0}',
 * github.event.x), github.head_ref, the whole github object (toJSON(github)); and anything that can
 * carry such a value on from elsewhere: env.X, steps.*, needs.*, matrix.*, inputs.* (pass those to
 * a run block as shell variables through env: instead).
 */
export function runExpressionProblem(expr: string): string | null {
  const e = expr.replace(/\s+/g, ' ');
  if (readsEvent(e)) return `reads the event or head ref: ${expr}`;
  const carrier = /\b(env|steps|needs|matrix|inputs)\b/.exec(e);
  if (carrier) return `reads ${carrier[1]} (use a shell variable): ${expr}`;
  if (/\bgithub\b(?!\s*\.\s*(run_id|run_attempt|run_number|repository|sha|workspace|token|ref_name|server_url)\b)/.test(e)) return `passes the github context on: ${expr}`;
  return null;
}

/** The actions the repository uses today, exactly. Adding one is a reviewed change to this list. */
const ALLOWED_ACTIONS = new Set([
  'actions/checkout@v4',
  'actions/setup-node@v4',
  'actions/upload-pages-artifact@v4',
  'actions/deploy-pages@v4',
  'actions/upload-artifact@v4',
  'actions/download-artifact@v4',
  'actions/cache@v4',
]);

/**
 * Every expression the workflows may use where a value reaches an action, a shell or the machine:
 * `with:` inputs, `env:` (workflow, job and step), `runs-on`, `container`, `services`,
 * `working-directory`, `shell`, `defaults`, `environment` (name and url), `concurrency` (workflow
 * and job) and job `outputs` (checked where they are defined). Each entry is an exact "location | expression" pair;
 * anything else (another expression, the same expression elsewhere, a computed index such as
 * github[format(...)], a value carried through env, steps, needs or matrix) is refused. These are
 * the pairs the repository's workflows use today; adding one is a reviewed change to this list.
 */
const GUARDED_ALLOWED = new Set([
  'env.GH_TOKEN | github.token',
  'env.ISSUE_NUMBER | github.event.issue.number',
  'env.OUT_DIR | runner.temp',
  'env.DIR | runner.temp',
  'env.BRANCH | github.run_id',
  'env.BRANCH | github.run_attempt',
  'env.BASE_BRANCH | github.event.repository.default_branch',
  'with.actions/upload-artifact@v4.path | runner.temp',
  'with.actions/download-artifact@v4.path | runner.temp',
  'with.actions/upload-pages-artifact@v4.name | github.run_attempt',
  'with.actions/deploy-pages@v4.artifact_name | needs.check.outputs.pages_artifact',
  'concurrency | github.event.issue.number',
  'environment | steps.deployment.outputs.page_url',
  'outputs.pages_artifact | github.run_attempt',
  'outputs.changed | steps.collect.outputs.changed',
  "with.actions/cache@v4.key | hashFiles('godot/.godot-version')",
  "with.actions/cache@v4.key | hashFiles('godot/.godot-sha512')",
]);

/** Every expression in a guarded location of a workflow, as "location | expression". */
export function guardedExpressions(wf: Rec): string[] {
  const out: string[] = [];
  const add = (loc: string, value: unknown) => {
    for (const e of expressions(typeof value === 'string' ? value : JSON.stringify(value ?? null))) out.push(`${loc} | ${e.replace(/\s+/g, ' ')}`);
  };
  const envOf = (env: unknown) => {
    if (typeof env === 'string') add('env', env);
    else for (const [k, v] of Object.entries((env ?? {}) as Rec)) add(`env.${k}`, v);
  };
  envOf(wf.env);
  add('defaults', wf.defaults);
  add('concurrency', wf.concurrency);
  for (const [, job] of jobsOf(wf)) {
    envOf(job.env);
    for (const k of ['runs-on', 'container', 'services', 'defaults', 'concurrency', 'environment']) add(k, job[k]);
    if (typeof job.outputs === 'object' && job.outputs !== null) for (const [k, v] of Object.entries(job.outputs as Rec)) add(`outputs.${k}`, v);
    else add('outputs', job.outputs);
    for (const step of stepsOf(job) as (Step & Rec)[]) {
      envOf(step.env);
      for (const k of ['working-directory', 'shell']) add(k, step[k]);
      if (typeof step.with !== 'object' || step.with === null) add(`with.${step.uses ?? '?'}`, step.with);
      else for (const [input, v] of Object.entries(step.with)) add(`with.${step.uses ?? '?'}.${input}`, v);
    }
  }
  return out;
}

/** Rules for every workflow: no dangerous triggers, only the listed actions, nothing from the event inside run blocks or action inputs. */
function generalProblems(wf: Rec): string[] {
  const out: string[] = [];
  const on = (wf.on ?? {}) as Rec;
  for (const t of ['pull_request_target', 'workflow_run']) if (typeof on === 'object' && Object.keys(on).includes(t)) out.push(`trigger ${t}`);
  for (const [name, job] of jobsOf(wf)) {
    if (job.uses !== undefined) out.push(`${name}: calls another workflow (${String(job.uses)})`);
    for (const step of stepsOf(job)) {
      if (step.uses !== undefined && !ALLOWED_ACTIONS.has(step.uses)) out.push(`${name}: action not on the allow-list: ${step.uses}`);
      if (step.run !== undefined) for (const e of expressions(step.run)) {
        const p = runExpressionProblem(e);
        if (p) out.push(`${name}: run block ${p}`);
      }
    }
  }
  for (const g of guardedExpressions(wf)) if (!GUARDED_ALLOWED.has(g)) out.push(`expression not on the allow-list: ${g}`);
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
  // Concurrency on the workflow, or on every job.
  const hasConc = (c: unknown): boolean => typeof c === 'object' && c !== null && typeof (c as Rec).group === 'string' && typeof (c as Rec)['cancel-in-progress'] === 'boolean';
  if (!hasConc(wf.concurrency) && !jobsOf(wf).every(([, j]) => hasConc(j.concurrency))) out.push('no concurrency');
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
  // The group is on the job: a run whose job is skipped (e.g. a title-only edit) must not cancel a
  // check in progress, and skipped jobs take no part in a job-level group.
  if (wf.concurrency !== undefined) out.push('concurrency at the workflow level');
  const jobs = jobsOf(wf);
  if (jobs.length !== 1) return [...out, 'not exactly one job'];
  const [, job] = jobs[0]!;
  if (JSON.stringify(job.concurrency) !== JSON.stringify({ group: 'rival-check-${{ github.event.issue.number }}', 'cancel-in-progress': true })) out.push('job concurrency');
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

  it('lists .yaml workflow files as well as .yml', () => {
    expect(['ci.yml', 'extra.yaml', 'README.md', 'x.yml.bak'].filter(isYaml)).toEqual(['ci.yml', 'extra.yaml']);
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
      'env.BODY',
      "env['BODY']",
      'steps.x.outputs.y',
      'needs.a.outputs.b',
      'matrix.node',
      'format(\'{0}\', env.BODY)',
    ]) {
      expect(runExpressionProblem(bad), bad).not.toBeNull();
    }
    for (const ok of ['github.run_id', 'github.repository', 'runner.temp', 'github.token']) expect(runExpressionProblem(ok), ok).toBeNull();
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

  // A workflow triggered by comments, with the comment body reaching code by a side door.
  const commentWorkflow = (steps: Step[], jobEnv?: Rec): Rec => ({
    on: { issue_comment: { types: ['created'] } },
    permissions: {},
    jobs: { echo: { 'runs-on': 'ubuntu-latest', permissions: {}, ...(jobEnv ? { env: jobEnv } : {}), steps } },
  });

  it('refuses the event passed through env and read back with an expression in a run block, job- or step-level', () => {
    const viaJob = commentWorkflow([{ run: 'echo "${{ env.BODY }}"' }], { BODY: '${{ github.event.comment.body }}' });
    expect(generalProblems(viaJob)).toContain('echo: run block reads env (use a shell variable): env.BODY');
    const viaStep = commentWorkflow([{ env: { BODY: '${{ github.event.comment.body }}' }, run: 'echo "${{ env.BODY }}"' }]);
    expect(generalProblems(viaStep)).toContain('echo: run block reads env (use a shell variable): env.BODY');
    // Even as a shell variable, an env value must be an allowed pair: the comment body is not one.
    const shellVar = commentWorkflow([{ env: { BODY: '${{ github.event.comment.body }}' }, run: 'printf "%s" "$BODY"' }]);
    expect(generalProblems(shellVar)).toEqual(['expression not on the allow-list: env.BODY | github.event.comment.body']);
    // An allowed pair passes.
    expect(generalProblems(commentWorkflow([{ env: { GH_TOKEN: '${{ github.token }}' }, run: 'gh --version' }]))).toEqual([]);
    // Step outputs and needs outputs likewise.
    expect(generalProblems(commentWorkflow([{ run: 'echo ${{ steps.a.outputs.b }}' }]))).toHaveLength(1);
    expect(generalProblems(commentWorkflow([{ run: 'echo ${{ needs.a.outputs.b }}' }]))).toHaveLength(1);
  });

  it('refuses the final review\'s three bypasses: a value carried through env, a computed index, a container image', () => {
    // 1. The event carried through env into an input.
    const viaEnv = commentWorkflow([{ env: { REF: '${{ github.event.issue.pull_request.url }}' }, uses: 'actions/checkout@v4', with: { ref: '${{ env.REF }}' } }]);
    expect(generalProblems(viaEnv)).toEqual([
      'expression not on the allow-list: env.REF | github.event.issue.pull_request.url',
      'expression not on the allow-list: with.actions/checkout@v4.ref | env.REF',
    ]);
    const viaJobEnv = commentWorkflow([{ uses: 'actions/checkout@v4', with: { ref: '${{ env.REF }}' } }], { REF: 'main' });
    expect(generalProblems(viaJobEnv)).toEqual(['expression not on the allow-list: with.actions/checkout@v4.ref | env.REF']);
    // 2. A computed index.
    const computed = commentWorkflow([{ uses: 'actions/checkout@v4', with: { ref: "${{ github[format('{0}vent','e')].comment.body }}" } }]);
    expect(generalProblems(computed)).toEqual(["expression not on the allow-list: with.actions/checkout@v4.ref | github[format('{0}vent','e')].comment.body"]);
    // 3. Job-level fields that reach the machine.
    for (const [field, value] of [
      ['container', { image: '${{ github.event.comment.body }}' }],
      ['container', '${{ github.event.comment.body }}'],
      ['services', { db: { image: '${{ github.event.comment.body }}' } }],
      ['runs-on', '${{ github.event.comment.body }}'],
      ['defaults', { run: { shell: '${{ github.event.comment.body }}' } }],
    ] as const) {
      const wf = commentWorkflow([{ run: 'true' }]);
      ((wf.jobs as Rec).echo as Rec)[field] = value;
      expect(generalProblems(wf), field).toHaveLength(1);
    }
    for (const field of ['working-directory', 'shell']) {
      expect(generalProblems(commentWorkflow([{ run: 'true', [field]: '${{ github.event.comment.body }}' } as Step])), field).toHaveLength(1);
    }
    // An environment name or url, a concurrency group (workflow or job) and a job output from the event.
    for (const [field, value] of [
      ['environment', { name: '${{ github.event.comment.body }}' }],
      ['environment', { name: 'x', url: '${{ github.event.comment.body }}' }],
      ['environment', '${{ github.event.comment.body }}'],
      ['concurrency', { group: '${{ github.event.comment.body }}', 'cancel-in-progress': false }],
      ['concurrency', '${{ github.event.comment.body }}'],
      ['outputs', { body: '${{ github.event.comment.body }}' }],
    ] as const) {
      const wf = commentWorkflow([{ run: 'true' }]);
      ((wf.jobs as Rec).echo as Rec)[field] = value;
      expect(generalProblems(wf), `${field} ${JSON.stringify(value)}`).toHaveLength(1);
    }
    const wfConc = commentWorkflow([{ run: 'true' }]);
    wfConc.concurrency = { group: 'c-${{ github.event.comment.body }}' };
    expect(generalProblems(wfConc)).toEqual(['expression not on the allow-list: concurrency | github.event.comment.body']);
    // Allowed pairs elsewhere are not allowed here.
    const moved = commentWorkflow([{ run: 'true' }]);
    ((moved.jobs as Rec).echo as Rec).outputs = { changed: '${{ github.run_attempt }}' };
    expect(generalProblems(moved)).toHaveLength(1);
    const wfEnv = commentWorkflow([{ run: 'true' }]);
    wfEnv.env = { X: '${{ github.event.comment.body }}' };
    expect(generalProblems(wfEnv)).toHaveLength(1);
  });

  it('refuses the event in an action input, and actions off the allow-list (github-script)', () => {
    const script = commentWorkflow([{ uses: 'actions/github-script@v7', with: { script: 'console.log("${{ github.event.comment.body }}")' } }]);
    const problems = generalProblems(script);
    expect(problems).toContain('echo: action not on the allow-list: actions/github-script@v7');
    expect(problems).toContain('expression not on the allow-list: with.actions/github-script@v7.script | github.event.comment.body');
    // Even an allowed action may not take the event in an input.
    const ref = commentWorkflow([{ uses: 'actions/checkout@v4', with: { ref: "${{ github['event'].comment.body }}" } }]);
    expect(generalProblems(ref)).toEqual(["expression not on the allow-list: with.actions/checkout@v4.ref | github['event'].comment.body"]);
    // Other versions or owners of listed actions, and reusable workflows, are refused too.
    expect(generalProblems(commentWorkflow([{ uses: 'actions/checkout@main' }]))).toHaveLength(1);
    expect(generalProblems(commentWorkflow([{ uses: 'someone/checkout@v4' }]))).toHaveLength(1);
    // An allowed expression in the wrong place is refused too.
    expect(generalProblems(commentWorkflow([{ uses: 'actions/checkout@v4', with: { ref: '${{ needs.check.outputs.pages_artifact }}' } }]))).toHaveLength(1);
    const reusable = commentWorkflow([]);
    ((reusable.jobs as Rec).echo as Rec).uses = 'someone/repo/.github/workflows/x.yml@main';
    expect(generalProblems(reusable)).toHaveLength(1);
  });
});

/** The CI workflow's Pages layout: upload in one job, deploy-pages alone in another, the artifact named per attempt. */
function pagesProblems(wf: Rec): string[] {
  const out: string[] = [];
  const jobs = jobsOf(wf);
  const UPLOAD = 'actions/upload-pages-artifact@v4';
  const DEPLOY = 'actions/deploy-pages@v4';
  const uploaders = jobs.filter(([, j]) => stepsOf(j).some((s) => s.uses === UPLOAD));
  const deployers = jobs.filter(([, j]) => stepsOf(j).some((s) => s.uses === DEPLOY));
  if (uploaders.length !== 1 || deployers.length !== 1) return ['not exactly one uploading and one deploying job'];
  const [upName, up] = uploaders[0]!;
  const [depName, dep] = deployers[0]!;
  if (upName === depName) return ['the same job uploads and deploys'];
  // The deploying job: deploy-pages alone, after the uploading job, only on a push to main.
  const depSteps = stepsOf(dep);
  if (depSteps.length !== 1) out.push('the deploying job has other steps');
  if (depSteps.some((s) => s.run !== undefined)) out.push('the deploying job runs commands');
  if (depSteps.some((s) => s.uses?.startsWith('actions/checkout@'))) out.push('the deploying job checks out the code');
  if (JSON.stringify(dep).match(/\bnpm\b|\bnpx\b|\bnode\b/)) out.push('the deploying job runs npm');
  if (dep.needs !== upName && !(Array.isArray(dep.needs) && dep.needs.includes(upName))) out.push('the deploying job does not wait for the upload');
  if (dep.if !== "github.event_name == 'push' && github.ref == 'refs/heads/main'") out.push('the deploy runs off a push to main');
  if (JSON.stringify(dep.permissions) !== JSON.stringify({ contents: 'read', pages: 'write', 'id-token': 'write' })) out.push('deploy permissions');
  if (JSON.stringify(dep.concurrency) !== JSON.stringify({ group: 'pages', 'cancel-in-progress': false })) out.push('deploy concurrency');
  const deployStep = depSteps.find((s) => s.uses === DEPLOY) as (Step & { id?: string }) | undefined;
  const env = dep.environment as Rec | undefined;
  if (env?.name !== 'github-pages' || env.url !== `\${{ steps.${deployStep?.id ?? '?'}.outputs.page_url }}`) out.push('deploy environment');
  // The uploading job: no write permission, the checks before the upload, the upload only on a push to main.
  if (JSON.stringify(wf.permissions) !== JSON.stringify({ contents: 'read' })) out.push('top-level permissions');
  if (up.permissions !== undefined && Object.values(up.permissions as Rec).some((v) => v !== 'read')) out.push('the uploading job can write');
  if (up.if !== undefined) out.push('the checking job does not run on every push and pull request');
  const upSteps = stepsOf(up);
  const at = (run: string) => upSteps.findIndex((s) => s.run === run);
  const uploadAt = upSteps.findIndex((s) => s.uses === UPLOAD);
  for (const c of ['npm run typecheck', 'npm test', 'npm run build']) if (at(c) < 0 || at(c) > uploadAt) out.push(`${c} does not run before the upload`);
  const upload = upSteps[uploadAt]!;
  if (upload.if !== "github.event_name == 'push' && github.ref == 'refs/heads/main'") out.push('the upload runs off a push to main');
  // The artifact name: per attempt, passed to deploy-pages through the uploading job's output.
  const name = String(upload.with?.name ?? '');
  if (!name.includes('${{ github.run_attempt }}')) out.push('the artifact name does not carry the run attempt');
  const outputs = (up.outputs ?? {}) as Rec;
  const key = Object.keys(outputs).find((k) => outputs[k] === name);
  if (!key) out.push('no job output gives the artifact name');
  else if (deployStep?.with?.artifact_name !== `\${{ needs.${upName}.outputs.${key} }}`) out.push('deploy-pages does not read the artifact name from the job output');
  return out;
}

describe('the CI workflow', () => {
  const text = read('.github/workflows/ci.yml');
  const ci = () => parse(text) as Rec;
  const job = (wf: Rec, n: string) => (wf.jobs as Rec)[n] as Rec;

  it('uploads the Pages artifact in the checking job and deploys it from a separate job holding only deploy-pages, by a per-attempt name', () => {
    expect(pagesProblems(ci())).toEqual([]);
  });

  it('mutations are caught', () => {
    // The upload back in the deploying job.
    const a = ci();
    const upload = stepsOf(job(a, 'check')).pop()!;
    stepsOf(job(a, 'deploy')).unshift(upload);
    expect(pagesProblems(a)).toContain('the same job uploads and deploys');
    // A checkout or npm in the deploying job.
    const b = ci();
    stepsOf(job(b, 'deploy')).unshift({ uses: 'actions/checkout@v4' });
    expect(pagesProblems(b)).toEqual(expect.arrayContaining(['the deploying job has other steps', 'the deploying job checks out the code']));
    const c = ci();
    stepsOf(job(c, 'deploy')).unshift({ run: 'npm run build' });
    expect(pagesProblems(c)).toEqual(expect.arrayContaining(['the deploying job runs commands', 'the deploying job runs npm']));
    // A fixed artifact name, or one not passed through the job output.
    const d = ci();
    stepsOf(job(d, 'check')).at(-1)!.with!.name = 'github-pages';
    expect(pagesProblems(d)).toEqual(expect.arrayContaining(['the artifact name does not carry the run attempt', 'no job output gives the artifact name']));
    const e = ci();
    stepsOf(job(e, 'deploy'))[0]!.with = { artifact_name: 'github-pages-${{ github.run_attempt }}' };
    expect(pagesProblems(e)).toContain('deploy-pages does not read the artifact name from the job output');
    // Write access for the job running npm, or more for the deploy.
    const f = ci();
    job(f, 'check').permissions = { contents: 'read', pages: 'write' };
    expect(pagesProblems(f)).toContain('the uploading job can write');
    const g = ci();
    job(g, 'deploy').permissions = { contents: 'write', pages: 'write', 'id-token': 'write' };
    expect(pagesProblems(g)).toContain('deploy permissions');
    // The checks skipped on pull requests, the deploy off main, the concurrency cancelling.
    const h = ci();
    job(h, 'check').if = "github.event_name == 'push'";
    expect(pagesProblems(h)).toContain('the checking job does not run on every push and pull request');
    const i = ci();
    delete job(i, 'deploy').if;
    expect(pagesProblems(i)).toContain('the deploy runs off a push to main');
    const j = ci();
    (job(j, 'deploy').concurrency as Rec)['cancel-in-progress'] = true;
    expect(pagesProblems(j)).toContain('deploy concurrency');
    // The upload before the tests.
    const k = ci();
    const steps = stepsOf(job(k, 'check'));
    steps.splice(steps.findIndex((s) => s.run === 'npm test'), 1);
    steps.push({ run: 'npm test' });
    expect(pagesProblems(k)).toContain('npm test does not run before the upload');
  });
});

/** The Godot parity job (README.md, "Godot port of the rules"): separate from the checks and the deploy, read-only, pinned Godot. */
const GODOT_RUNS = {
  sync: 'npm run godot:sync -- --check && node scripts/godot/unicode-classes.mjs --check',
  golden: 'npm run godot:golden',
  check: 'npm run godot:check',
  test: 'npm run godot:test',
  ui: 'npm run godot:ui',
} as const;

function godotJobProblems(wf: Rec): string[] {
  const out: string[] = [];
  const jobs = Object.fromEntries(jobsOf(wf));
  const g = jobs.godot;
  if (!g) return ['no godot job'];
  if (g.permissions !== undefined) out.push('the godot job sets permissions (it needs only the read-only default)');
  if (g.needs !== undefined) out.push('the godot job waits for another job');
  // Never skipped or allowed to fail: no condition and no continue-on-error, on the job or any step.
  if (g.if !== undefined) out.push('the godot job has a condition');
  if (g['continue-on-error'] !== undefined) out.push('the godot job may fail without failing the run');
  if (g.strategy !== undefined) out.push('the godot job has a strategy');
  for (const [name, j] of Object.entries(jobs)) {
    const needs = Array.isArray(j.needs) ? j.needs : [j.needs];
    if (name !== 'godot' && needs.includes('godot')) out.push(`${name} waits for the godot job`);
  }
  const t = g['timeout-minutes'];
  if (typeof t !== 'number' || t <= 0 || t > 30) out.push('no timeout');
  const steps = stepsOf(g);
  steps.forEach((s, i) => {
    if (s.if !== undefined) out.push(`step ${i + 1} has a condition`);
    if (s['continue-on-error'] !== undefined) out.push(`step ${i + 1} may fail without failing the job`);
  });
  const runs = steps.map((s) => s.run ?? '');
  const at = (part: string) => runs.findIndex((r) => r.includes(part));
  for (const part of ['npm ci', 'godot:sync -- --check', 'unicode-classes.mjs --check', 'npm run godot:golden', 'npm run godot:test', 'npm run godot:ui']) if (at(part) < 0) out.push(`does not run ${part}`);
  // The checks run exactly as written here (no extra arguments, no "|| true", no other suite list).
  const exact = (r: string) => runs.indexOf(r);
  for (const [what, r] of Object.entries(GODOT_RUNS)) if (exact(r) < 0) out.push(`the ${what} step is not exactly "${r}"`);
  for (const r of runs) {
    if (r === '' || r === 'npm ci') continue;
    if (!(Object.values(GODOT_RUNS) as string[]).includes(r)) out.push(`an unexpected step runs "${r}"`);
  }
  if (at('npm run godot:golden') > at('npm run godot:test')) out.push('tests before the goldens');
  if (at('npm run godot:golden') > at('npm run godot:ui')) out.push('UI play-through before the goldens');
  const cache = steps.find((s) => s.uses === 'actions/cache@v4');
  if (!cache || cache.with?.path !== '.cache/godot' || !String(cache.with?.key ?? '').includes("hashFiles('godot/.godot-version')")) out.push('the Godot cache is not keyed by godot/.godot-version');
  if (steps.some((s) => s.uses?.startsWith('actions/upload-pages-artifact') || s.uses?.startsWith('actions/deploy-pages'))) out.push('the godot job touches Pages');
  return out;
}

describe('the Godot parity job', () => {
  const ci = () => parse(read('.github/workflows/ci.yml')) as Rec;
  const godotJob = (wf: Rec) => (wf.jobs as Rec).godot as Rec;
  const stepRunning = (wf: Rec, r: string) => stepsOf(godotJob(wf)).find((s) => s.run === r)!;
  it('runs on its own, read-only, after generating the goldens, with Godot cached by its pinned version', () => {
    expect(godotJobProblems(ci())).toEqual([]);
  });
  it('mutations are caught', () => {
    const a = ci();
    ((a.jobs as Rec).deploy as Rec).needs = ['check', 'godot'];
    expect(godotJobProblems(a)).toContain('deploy waits for the godot job');
    const b = ci();
    godotJob(b).permissions = { contents: 'write' };
    expect(godotJobProblems(b)).toContain('the godot job sets permissions (it needs only the read-only default)');
    const c = ci();
    const steps = stepsOf(godotJob(c));
    steps.splice(steps.findIndex((s) => s.run === 'npm run godot:golden'), 1);
    expect(godotJobProblems(c)).toContain('does not run npm run godot:golden');
    const d = ci();
    stepsOf(godotJob(d)).find((s) => s.uses === 'actions/cache@v4')!.with!.key = 'godot-latest';
    expect(godotJobProblems(d)).toContain('the Godot cache is not keyed by godot/.godot-version');
    const e = ci();
    const eSteps = stepsOf(godotJob(e));
    eSteps.splice(eSteps.findIndex((s) => s.run === 'npm run godot:ui'), 1);
    expect(godotJobProblems(e)).toContain('does not run npm run godot:ui');
  });
  it('a job that is skipped, allowed to fail or narrowed is caught', () => {
    const a = ci();
    godotJob(a)['continue-on-error'] = true;
    expect(godotJobProblems(a)).toContain('the godot job may fail without failing the run');
    const b = ci();
    godotJob(b).if = false;
    expect(godotJobProblems(b)).toContain('the godot job has a condition');
    const c = ci();
    stepRunning(c, 'npm run godot:test').run = 'npm run godot:test -- --suite js';
    expect(godotJobProblems(c)).toContain('the test step is not exactly "npm run godot:test"');
    const d = ci();
    stepRunning(d, 'npm run godot:test').run = 'npm run godot:test || true';
    expect(godotJobProblems(d)).toContain('the test step is not exactly "npm run godot:test"');
    const e = ci();
    stepRunning(e, 'npm run godot:test').if = "github.event_name == 'push'";
    expect(godotJobProblems(e)).toContain(`step ${stepsOf(godotJob(e)).findIndex((s) => s.run === 'npm run godot:test') + 1} has a condition`);
    const f = ci();
    stepRunning(f, 'npm run godot:ui')['continue-on-error'] = true;
    expect(godotJobProblems(f).some((p) => p.endsWith('may fail without failing the job'))).toBe(true);
    for (const r of Object.values(GODOT_RUNS)) {
      const g = ci();
      stepRunning(g, r).run = `${r} || true`;
      expect(godotJobProblems(g).some((p) => p.includes(`exactly "${r}"`))).toBe(true);
    }
    const h = ci();
    stepRunning(h, 'npm run godot:check').run = 'npm run godot:check; exit 0';
    expect(godotJobProblems(h)).toContain('the check step is not exactly "npm run godot:check"');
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

    it('the check concurrency moved back to the workflow level', () => {
      const wf = parse(checkText) as Rec;
      const job = (wf.jobs as Rec).check as Rec;
      wf.concurrency = job.concurrency;
      delete job.concurrency;
      const problems = checkWorkflowProblems(wf);
      expect(problems).toContain('concurrency at the workflow level');
      expect(problems).toContain('job concurrency');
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

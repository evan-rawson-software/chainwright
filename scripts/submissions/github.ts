// The few GitHub REST calls the submission workflows make, over fetch with the workflow's token.
// The repository comes from the workflow (GITHUB_REPOSITORY), never from an issue; issue numbers are
// checked to be whole numbers, and label names are fixed constants, URL-encoded in paths. Every
// request is bounded (pages, items). No secrets but the default token.

export interface Issue {
  number: number;
  title: string;
  body: string;
  labels: string[];
  state: string;
  isPullRequest: boolean;
}

export interface Comment {
  id: number;
  author: string;
  body: string;
}

/** What the scripts need from GitHub; githubApi is the real one, tests and dry runs use their own. */
export interface IssueApi {
  getIssue(issue: number): Promise<Issue>;
  listComments(issue: number): Promise<Comment[]>;
  createComment(issue: number, body: string): Promise<void>;
  updateComment(id: number, body: string): Promise<void>;
  /** Create the label if the repository does not have it. */
  ensureLabel(name: string, color: string, description: string): Promise<void>;
  addLabel(issue: number, name: string): Promise<void>;
  /** Remove the label from the issue (nothing when it is not there). */
  removeLabel(issue: number, name: string): Promise<void>;
  /** Open issues (not pull requests) with this label, oldest first, at most `max`. */
  openIssuesWithLabel(name: string, max: number): Promise<Issue[]>;
}

/** A failed GitHub API call, with its HTTP status (the response body is never kept). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** The workflow's own login, whose comments are the bot's. */
export const BOT_LOGIN = 'github-actions[bot]';
const MAX_PAGES = 10;
const PER_PAGE = 100;

const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;

export function checkRepo(repo: unknown): string {
  if (typeof repo !== 'string' || !REPO_RE.test(repo)) throw new Error('GITHUB_REPOSITORY is missing or not owner/name');
  return repo;
}

export function checkIssueNumber(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^[0-9]{1,10}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('the issue number is missing or not a positive whole number');
  return n;
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const asIssue = (x: unknown): Issue => {
  const o = (x ?? {}) as Record<string, unknown>;
  return {
    number: checkIssueNumber(o.number),
    title: typeof o.title === 'string' ? o.title : '',
    body: typeof o.body === 'string' ? o.body : '',
    labels: Array.isArray(o.labels) ? o.labels.map((l) => (typeof l === 'string' ? l : typeof (l as { name?: unknown })?.name === 'string' ? (l as { name: string }).name : '')).filter(Boolean) : [],
    state: typeof o.state === 'string' ? o.state : '',
    isPullRequest: o.pull_request !== undefined && o.pull_request !== null,
  };
};

/** The real API for one repository. */
export function githubApi(repo: string, token: string, fetchFn: Fetch = fetch as unknown as Fetch): IssueApi {
  const base = `https://api.github.com/repos/${checkRepo(repo)}`;
  if (!token) throw new Error('GH_TOKEN is missing');
  const call = async (method: string, path: string, body?: unknown, okStatuses: number[] = []): Promise<unknown> => {
    const res = await fetchFn(`${base}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'chainwright-rival-submissions',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok && !okStatuses.includes(res.status)) throw new ApiError(`GitHub API ${method} ${path.replace(/\?.*$/, '')} failed with status ${res.status}`, res.status);
    if (!res.ok || res.status === 204) return null;
    return res.json();
  };
  const label = (name: string) => encodeURIComponent(name);
  return {
    async getIssue(issue) {
      return asIssue(await call('GET', `/issues/${checkIssueNumber(issue)}`));
    },
    async listComments(issue) {
      const out: Comment[] = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        const got = await call('GET', `/issues/${checkIssueNumber(issue)}/comments?per_page=${PER_PAGE}&page=${page}`);
        const list = Array.isArray(got) ? got : [];
        for (const c of list as Record<string, unknown>[]) {
          const user = (c.user ?? {}) as Record<string, unknown>;
          if (typeof c.id === 'number') out.push({ id: c.id, author: typeof user.login === 'string' ? user.login : '', body: typeof c.body === 'string' ? c.body : '' });
        }
        if (list.length < PER_PAGE) break;
      }
      return out;
    },
    async createComment(issue, body) {
      await call('POST', `/issues/${checkIssueNumber(issue)}/comments`, { body });
    },
    async updateComment(id, body) {
      if (!Number.isSafeInteger(id) || id < 1) throw new Error('not a comment id');
      await call('PATCH', `/issues/comments/${id}`, { body });
    },
    async ensureLabel(name, color, description) {
      const got = await call('GET', `/labels/${label(name)}`, undefined, [404]);
      if (got === null) await call('POST', '/labels', { name, color, description }, [422]);
    },
    async addLabel(issue, name) {
      await call('POST', `/issues/${checkIssueNumber(issue)}/labels`, { labels: [name] });
    },
    async removeLabel(issue, name) {
      await call('DELETE', `/issues/${checkIssueNumber(issue)}/labels/${label(name)}`, undefined, [404]);
    },
    async openIssuesWithLabel(name, max) {
      const out: Issue[] = [];
      for (let page = 1; page <= MAX_PAGES && out.length < max; page++) {
        const got = await call('GET', `/issues?state=open&labels=${label(name)}&sort=created&direction=asc&per_page=${PER_PAGE}&page=${page}`);
        const list = Array.isArray(got) ? got : [];
        for (const x of list) {
          const issue = asIssue(x);
          if (!issue.isPullRequest && out.length < max) out.push(issue);
        }
        if (list.length < PER_PAGE) break;
      }
      return out;
    },
  };
}

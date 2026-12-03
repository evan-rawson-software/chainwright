// Pure: the GitHub address the share panel's "Submit my run" button opens (DESIGN.md 6.1, Part B;
// docs/SUBMISSIONS.md). It is the new-issue page of the game's repository with the rival submission
// form, its title and its one field prefilled with the run link's payload. Nothing is sent: the
// player sees the issue on GitHub and creates it only by pressing Submit there.
//
// GitHub refuses very long addresses. Measured against github.com (December 2026, a signed-out
// request to the new-issue page): up to about 7,600 characters the page redirects to sign-in and
// keeps the address to come back to; from about 7,650 the sign-in redirect drops it (the prefill
// is lost); from about 8,200 GitHub answers 414 (URI too long). MAX_SUBMIT_URL_LENGTH stays well
// below all of these. A full three-floor run's address is about 1,250 to 1,400 characters, so the limit only
// matters for runs with very large decks; above it the player is given the run code to paste into
// the empty form instead.

import { GITHUB_REPOSITORY, SUBMISSION_FIELD, SUBMISSION_TEMPLATE, SUBMISSION_TITLE_PREFIX } from '../submission';

/** The longest prefilled address the button opens, in characters (see the measurements above). */
export const MAX_SUBMIT_URL_LENGTH = 6000;

const PAYLOAD_RE = /^cw[0-9]{1,6}\.[A-Za-z0-9_-]+$/;

/** The repository's new-issue page with the submission form, plus the given prefilled values. */
export function newIssueUrl(params: readonly (readonly [string, string])[] = []): string {
  const base = `https://github.com/${encodeURIComponent(GITHUB_REPOSITORY.owner)}/${encodeURIComponent(GITHUB_REPOSITORY.name)}/issues/new`;
  const query = [['template', SUBMISSION_TEMPLATE] as const, ...params].map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  return `${base}?${query}`;
}

/** The submission issue's title: "[Rival] Run submission, 7 decks". */
export function submissionTitle(decks: number): string {
  return `${SUBMISSION_TITLE_PREFIX} Run submission, ${decks} deck${decks === 1 ? '' : 's'}`;
}

/** What the Submit button does: open a prefilled form, or open the empty form and have the player paste the code. */
export type SubmitLink =
  | { kind: 'prefilled'; url: string }
  | { kind: 'paste'; url: string; payload: string };

/**
 * The submission address for a run link payload (runLinkPayload) carrying `decks` decks: the form
 * prefilled with the title and the payload, or, when that address would be longer than `limit`,
 * the form with the title only and the payload to paste. Throws on a payload that is not in the run
 * link format (the button is only shown for a payload the run module made).
 */
export function submitLink(payload: string, decks: number, limit: number = MAX_SUBMIT_URL_LENGTH): SubmitLink {
  if (!PAYLOAD_RE.test(payload)) throw new Error('submitLink: not a run link payload');
  const title: [string, string] = ['title', submissionTitle(decks)];
  const full = newIssueUrl([title, [SUBMISSION_FIELD, payload]]);
  if (full.length <= limit) return { kind: 'prefilled', url: full };
  return { kind: 'paste', url: newIssueUrl([title]), payload };
}

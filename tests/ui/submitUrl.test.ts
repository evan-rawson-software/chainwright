// The address the share panel's "Submit my run" button opens.
import { describe, expect, it } from 'vitest';
import { encodeRunLink, generatedRivals, type RivalSnapshot } from '../../src/run';
import { GITHUB_REPOSITORY, SUBMISSION_FIELD, SUBMISSION_TEMPLATE } from '../../src/submission';
import { MAX_SUBMIT_URL_LENGTH, newIssueUrl, submissionTitle, submitLink } from '../../src/ui/submitUrl';
import { extractPayload } from '../../scripts/submissions/submission';

const fullRun = (): RivalSnapshot[] => {
  const out: RivalSnapshot[] = [];
  for (let floor = 1; floor <= 3; floor++) for (let row = 4; row <= 8; row++) out.push(generatedRivals.find((s) => s.characterId === 'nettle' && s.floor === floor && s.row === row)!);
  return out;
};

describe('submitLink', () => {
  const payload = encodeRunLink(fullRun(), 'Tamsin');

  it('opens the repository’s new-issue form with the title and the run code filled in', () => {
    const link = submitLink(payload, 15);
    expect(link.kind).toBe('prefilled');
    const url = new URL(link.url);
    expect(url.origin).toBe('https://github.com');
    expect(url.pathname).toBe(`/${GITHUB_REPOSITORY.owner}/${GITHUB_REPOSITORY.name}/issues/new`);
    expect(url.searchParams.get('template')).toBe(SUBMISSION_TEMPLATE);
    expect(url.searchParams.get('title')).toBe('[Rival] Run submission, 15 decks');
    expect(url.searchParams.get(SUBMISSION_FIELD)).toBe(payload);
    expect([...url.searchParams.keys()]).toEqual(['template', 'title', SUBMISSION_FIELD]);
    // The payload goes in as it is (URL-safe), so GitHub's field holds exactly the run link's payload.
    expect(link.url).toContain(`&${SUBMISSION_FIELD}=${payload}`);
    expect(link.url).toBe(
      `https://github.com/evan-rawson-software/chainwright/issues/new?template=rival-submission.yml&title=%5BRival%5D%20Run%20submission%2C%2015%20decks&run-code=${payload}`,
    );
  });

  it('a full three-floor run is far below the limit; the body GitHub makes from it is read back by the check', () => {
    const link = submitLink(payload, 15);
    expect(link.url.length).toBeLessThan(2000);
    expect(MAX_SUBMIT_URL_LENGTH).toBeLessThan(7600);
    const body = `### Run code\n\n\`\`\`text\n${new URL(link.url).searchParams.get(SUBMISSION_FIELD)}\n\`\`\`\n`;
    expect(extractPayload(body)).toEqual({ ok: true, payload });
  });

  it('over the limit: the form with the title only, and the code to paste', () => {
    const full = submitLink(payload, 15);
    expect(submitLink(payload, 15, full.url.length)).toEqual(full);
    const short = submitLink(payload, 15, full.url.length - 1);
    expect(short).toEqual({ kind: 'paste', url: newIssueUrl([['title', submissionTitle(15)]]), payload });
    expect(short.url).not.toContain(payload);
    expect(short.url.length).toBeLessThan(200);
  });

  it('refuses anything that is not a run link payload', () => {
    for (const bad of ['', 'cw1.', 'cw1.a b', 'cw1.abc&x=1', 'javascript:alert(1)', 'cw1.abc#x', 'xcw1.abc']) expect(() => submitLink(bad, 1)).toThrow();
  });

  it('titles count the decks', () => {
    expect(submissionTitle(1)).toBe('[Rival] Run submission, 1 deck');
    expect(submissionTitle(7)).toBe('[Rival] Run submission, 7 decks');
  });
});

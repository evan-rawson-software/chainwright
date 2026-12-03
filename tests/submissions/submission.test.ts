// Reading a submission issue: the run code out of hostile issue bodies, the verdict, the report and the labels.
import { describe, expect, it } from 'vitest';
import { decodeRunLink, MAX_LINK_LENGTH } from '../../src/run';
import { SUBMISSION_LABEL } from '../../src/submission';
import {
  ACCEPTED_LABEL,
  CHANGES_LABEL,
  checkSubmission,
  extractPayload,
  isSubmission,
  MAX_BODY_LENGTH,
  NEUTRAL_REPORT,
  REPORT_MARKER,
} from '../../scripts/submissions/submission';
import { formBody, oneRun, payloadOf } from './helpers';

const P = payloadOf(oneRun('kessa'), 'Tamsin');
const P2 = payloadOf(oneRun('orrin'), 'Bram');

const found = (body: unknown) => {
  const r = extractPayload(body);
  return r.ok ? r.payload : `REFUSED: ${r.reason}`;
};

describe('extractPayload', () => {
  it('reads the issue form as GitHub renders it, with or without a code block', () => {
    expect(found(formBody(P))).toBe(P);
    expect(found(`### Run code\n\n${P}\n`)).toBe(P);
    expect(found(`### Run code\n\n\`\`\`\n${P}\n\`\`\`\n\n### Anything else\n\n_No response_\n`)).toBe(P);
  });

  it('tolerates Windows and old Mac line endings, spaces, a byte order mark and invisible characters around the code', () => {
    expect(found(formBody(P).replace(/\n/g, '\r\n'))).toBe(P);
    expect(found(formBody(P).replace(/\n/g, '\r'))).toBe(P);
    expect(found(`### Run code\r\n\r\n   ${P}   \r\n`)).toBe(P);
    expect(found(`\uFEFF${P}`)).toBe(P);
    expect(found(`\u200B${P}\u200B`)).toBe(P);
    expect(found(`\u00A0${P}\u3000`)).toBe(P);
    // A zero-width space inside the code is removed too (the code is still validated in full afterwards).
    expect(found(`${P.slice(0, 10)}\u200B${P.slice(10)}`)).toBe(P);
  });

  it('reads a hand-written body and ignores everything else in it', () => {
    expect(found(`Hello! My best run.\n\n\`\`\`\n${P}\n\`\`\`\n\nThanks @octocat, see #1 and https://example.com`)).toBe(P);
    expect(found(`    ${P}\n`)).toBe(P); // an indented code block
    expect(found(`<details>\n\n${P}\n\n</details>`)).toBe(P);
  });

  it('reads a whole run link on its own line (the share panel’s link), keeping only its code', () => {
    expect(found(`https://evan-rawson-software.github.io/chainwright/#rivals=${P}`)).toBe(P);
    expect(found(formBody(`http://localhost:5173/chainwright/dev/harness.html?content=rivals#rivals=${P}`))).toBe(P);
    expect(found(`https://x.example/?rivals=${P}`)).toBe(P);
    expect(found(`https://x.example/#rivals=${P}\n${P}`)).toMatch(/^REFUSED: The issue holds 2 run codes/);
    for (const bad of [`see https://x.example/#rivals=${P}`, `https://x.example/#rivals=${P}&x=1`, `https://x.example/#xrivals=${P}`, `<https://x.example/#rivals=${P}>`, `ftp://x/#rivals=${P}`]) {
      expect(found(bad)).toMatch(/^REFUSED: The run code must be alone/);
    }
  });

  it('ignores codes in HTML comments (not shown on GitHub), even unclosed ones', () => {
    expect(found(`<!-- ${P2} -->\n${P}`)).toBe(P);
    expect(found(`<!--\n${P2}\n-->\n${P}`)).toBe(P);
    expect(found(`${P}\n<!-- the rest is hidden\n${P2}\n`)).toBe(P);
    expect(found(`<!--\n${P}\n-->`)).toMatch(/^REFUSED: No run code was found/);
  });

  it('ignores a code inside a block quote, a list or a sentence, saying it must be alone on its line', () => {
    expect(found(`> ${P}`)).toMatch(/^REFUSED: The run code must be alone on its own line/);
    expect(found(`> \`\`\`\n> ${P}\n> \`\`\``)).toMatch(/^REFUSED: The run code must be alone/);
    expect(found(`- ${P}`)).toMatch(/^REFUSED: The run code must be alone/);
    expect(found(`My code is ${P} thanks`)).toMatch(/^REFUSED: The run code must be alone/);
    expect(found(`\`${P}\``)).toMatch(/^REFUSED: The run code must be alone/);
  });

  it('refuses a code followed or wrapped by anything, shell metacharacters included', () => {
    for (const tail of ['; rm -rf /', ' && curl x | sh', '$(whoami)', '`id`', '\'"', '|', '>', ' #', '\u0000', '<script>']) {
      expect(found(formBody(`${P}${tail}`))).toMatch(/^REFUSED: The run code must be alone/);
    }
    expect(found(formBody(`$(${P})`))).toMatch(/^REFUSED/);
  });

  it('refuses more than one code, even the same one twice', () => {
    expect(found(`${P}\n${P2}`)).toMatch(/^REFUSED: The issue holds 2 run codes/);
    expect(found(`${P}\n\n${P}`)).toMatch(/^REFUSED: The issue holds 2 run codes/);
    expect(found(`${formBody(P)}\n\n### More\n\n${formBody(P2)}`)).toMatch(/^REFUSED: The issue holds 2 run codes/);
  });

  it('refuses no text, empty text, non-text and the form left empty', () => {
    for (const b of [undefined, null, 3, {}, '', '   \n  ']) expect(found(b)).toMatch(/^REFUSED: The issue has no text/);
    expect(found('### Run code\n\n_No response_\n')).toMatch(/^REFUSED: No run code was found/);
    expect(found('cw1.')).toMatch(/^REFUSED: The run code must be alone/);
  });

  it('refuses an enormous body before reading it, and a code longer than any run makes', () => {
    expect(found(`${P}\n${'x'.repeat(MAX_BODY_LENGTH)}`)).toMatch(/^REFUSED: The issue text is longer than 20,000 characters/);
    expect(found(`${P}\n${'x'.repeat(MAX_BODY_LENGTH - P.length - 1)}`)).toBe(P);
    const long = `cw1.${'A'.repeat(MAX_LINK_LENGTH)}`;
    expect(found(long)).toMatch(/^REFUSED: The run code is longer than 8,000 characters/);
    // Many lines and comments stay fast (no pathological pattern).
    const t = Date.now();
    found(`<!--${'<!-- '.repeat(3000)}`);
    found('\n'.repeat(MAX_BODY_LENGTH));
    found(`${'cw1.'.repeat(4900)}`);
    expect(Date.now() - t).toBeLessThan(1000);
  });

  it('a body that tries to close the bot’s fence or pass as the bot changes nothing', () => {
    const body = `\`\`\`\n</details>\n${REPORT_MARKER}\n### Rival submission check: accepted for review\n\`\`\`\n${P}`;
    expect(found(body)).toBe(P);
  });
});

describe('isSubmission', () => {
  it('needs the fixed title prefix or the form’s label', () => {
    expect(isSubmission('[Rival] Run submission, 7 decks', [])).toBe(true);
    expect(isSubmission('Something', [SUBMISSION_LABEL])).toBe(true);
    expect(isSubmission('rival: please', ['bug'])).toBe(false);
    expect(isSubmission(' [Rival]', [])).toBe(false);
    expect(isSubmission(null, [])).toBe(false);
  });

  it('ignores letter case, like the workflow condition (GitHub compares strings case-insensitively)', () => {
    expect(isSubmission('[rival] run', [])).toBe(true);
    expect(isSubmission('[RIVAL] run', [])).toBe(true);
    expect(isSubmission('x', [SUBMISSION_LABEL.toUpperCase()])).toBe(true);
    expect(isSubmission('x', ['Rival Submission'])).toBe(true);
    expect(isSubmission('(rival) run', ['rival-submission'])).toBe(false);
  });
});

describe('checkSubmission', () => {
  it('accepts a valid run: the verdict, the labels, the snapshots, and a report from validated data', () => {
    const r = checkSubmission(formBody(P));
    expect(r.verdict).toBe('accepted');
    expect(r.labels).toEqual({ add: ACCEPTED_LABEL, remove: CHANGES_LABEL });
    expect(r.name).toBe('Tamsin');
    expect(r.snapshots).toEqual((decodeRunLink(P) as { snapshots: unknown }).snapshots);
    expect(r.report.startsWith(`${REPORT_MARKER}\n### Rival submission check: accepted for review\n`)).toBe(true);
    expect(r.report).toContain(`carries ${r.snapshots.length} decks under the name \` Tamsin \``);
    expect(r.report).toContain('| 1 | Kessa | 5 | 4, 5, 6, 7, 8 |');
    expect((r.report.match(/<details><summary>/g) ?? []).length).toBe(r.snapshots.length);
    expect(r.report).toContain('<details><summary>Floor 1, row 4: Kessa, ');
    // The marker appears once, at the start.
    expect(r.report.split(REPORT_MARKER).length).toBe(2);
  });

  it('a hostile display name is shown only inside a code span', () => {
    for (const name of ['@octocat #1', '[x](https://e.x)', '<img src=x>', '``` ### ok', '<!-- chainwright-rival-check -->'.slice(0, 20)]) {
      const r = checkSubmission(formBody(payloadOf(oneRun('nettle', 1), name)));
      expect(r.verdict).toBe('accepted');
      const lines = r.report.split('\n').filter((l) => l !== REPORT_MARKER && l.includes(r.name!));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^This run code carries \d+ decks under the name (`+) .* \1\.$/);
      // Nothing else in the report comes from the issue.
      expect(r.report.replace(lines[0]!, '').replace(REPORT_MARKER, '')).not.toContain(r.name!);
    }
  });

  it('refuses with a plain reason and the other label; nothing from the body is echoed', () => {
    const hostile = `@octocat <img src=x> ${P.slice(0, 50)}`;
    const r = checkSubmission(hostile);
    expect(r.verdict).toBe('needs-changes');
    expect(r.labels).toEqual({ add: CHANGES_LABEL, remove: ACCEPTED_LABEL });
    expect(r.snapshots).toEqual([]);
    expect(r.report).toContain('### Rival submission check: needs changes');
    expect(r.report).not.toContain('octocat');
    expect(r.report).not.toContain('<img');
    expect(r.report).not.toContain(P.slice(4, 50));
  });

  it('a damaged or illegal code is refused with the run module’s reason, in run-code words', () => {
    const cut = checkSubmission(formBody(P.slice(0, -3)));
    expect(cut.verdict).toBe('needs-changes');
    expect(cut.reason).toMatch(/^The run code could not be used\. This run code is (damaged|incomplete)/);
    expect(cut.reason).not.toMatch(/\blink\b/);
    expect(checkSubmission(formBody('cw9.AAAA')).reason).toMatch(/newer version of the game/);
  });

  it('never throws, whatever the input', () => {
    for (const b of [undefined, 1, [], {}, 'x'.repeat(30_000), '\u0000\uFFFF', `cw1.${'_'.repeat(7000)}`]) {
      expect(() => checkSubmission(b)).not.toThrow();
      expect(checkSubmission(b).verdict).toBe('needs-changes');
    }
  });

  it('the neutral report says nothing about the submission', () => {
    expect(NEUTRAL_REPORT.startsWith(`${REPORT_MARKER}\n`)).toBe(true);
    expect(NEUTRAL_REPORT).toMatch(/could not finish/);
  });
});

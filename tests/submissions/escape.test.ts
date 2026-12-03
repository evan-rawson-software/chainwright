// Escaping for each sink the submission automation writes untrusted text into.
import { describe, expect, it } from 'vitest';
import { sanitizeRivalName } from '../../src/run';
import { commitText, htmlText, mdCode, mdFence, mdText, neutralRefs, oneLine, prName } from '../../scripts/submissions/escape';

const WJ = '\u2060';

/** Hostile display names, each also run through the game's own sanitising first (as in a real submission). */
const HOSTILE = [
  '@octocat',
  'hi @evan-rawson-software',
  '#1',
  'fixes #12',
  'GH-12',
  'owner/repo#3',
  '[click](https://evil.example)',
  '![x](https://evil.example/a.png)',
  '<img src=x onerror=alert(1)>',
  '<script>alert(1)</script>',
  '<!-- chainwright-rival-check -->',
  '### Result: accepted',
  '**accepted for review**',
  '| a | b |',
  '```',
  '`` ` ``',
  '~~~',
  'a`b``c```d',
  'line\nbreak\r\n### heading',
  'https://evil.example',
  'www.evil.example',
  'x@y.example',
  'deadbeefcafe1234',
  '\u202Eevil\u202C',
  'zero\u200Bwidth',
  '&lt;b&gt;',
  '\\`',
];

describe('mdCode (display names in Markdown)', () => {
  it('is one code span whose fence nothing inside can close', () => {
    for (const raw of HOSTILE) {
      for (const name of [raw, sanitizeRivalName(raw)]) {
        const out = mdCode(name);
        const fence = /^(`+) /.exec(out)![1]!;
        expect(out.endsWith(` ${fence}`)).toBe(true);
        const inner = out.slice(fence.length + 1, out.length - fence.length - 1);
        // No run of backticks inside is as long as the fence.
        for (const run of inner.match(/`+/g) ?? []) expect(run.length).toBeLessThan(fence.length);
        expect(out).not.toMatch(/[\r\n\u2028\u2029]/);
        expect(inner).toBe(oneLine(name));
      }
    }
  });
  it('keeps the text itself (shown as typed, as code)', () => {
    expect(mdCode('Tamsin Reed')).toBe('` Tamsin Reed `');
    expect(mdCode('Fen `Wright`')).toBe('`` Fen `Wright` ``');
    expect(mdCode('@octocat')).toBe('` @octocat `');
    expect(mdCode('')).toBe('`  `');
  });
});

describe('mdText (other text in Markdown)', () => {
  it('escapes every ASCII punctuation character and keeps one line', () => {
    expect(mdText('a*b_c[d](e)')).toBe('a\\*b\\_c\\[d\\]\\(e\\)');
    expect(mdText('### heading')).toBe(`\\#${WJ}\\#${WJ}\\#${WJ} heading`);
    expect(mdText('one\ntwo\r\nthree')).toBe('one two three');
    for (const raw of HOSTILE) {
      const out = mdText(raw);
      // Every ASCII punctuation character is preceded by a backslash.
      const chars = [...out];
      chars.forEach((c, i) => {
        if (/[!-/:-@[-`{-~]/.test(c) && c !== '\\') expect(chars[i - 1]).toBe('\\');
      });
      expect(out).not.toMatch(/[\r\n]/);
      expect(out).not.toMatch(/(^|[^\\])</);
    }
  });
  it('breaks mentions, references, URLs and hashes with an invisible word joiner', () => {
    expect(mdText('@octocat')).toBe(`\\@${WJ}octocat`);
    expect(mdText('#12')).toBe(`\\#${WJ}12`);
    expect(mdText('GH-12')).toBe(`GH${WJ}\\-12`);
    expect(mdText('https://x.example')).toBe(`https\\:${WJ}\\/\\/x\\.example`);
    expect(mdText('www.x.example')).toBe(`www${WJ}\\.x\\.example`);
    expect(mdText('deadbeefcafe')).toBe(`deadbe${WJ}efcafe`);
    for (const raw of HOSTILE) {
      const plain = mdText(raw).replace(/\\/g, '');
      expect(plain).not.toMatch(/@[A-Za-z0-9]/);
      expect(plain).not.toMatch(/#[0-9]/);
      expect(plain).not.toMatch(/:\/\//);
      expect(plain).not.toMatch(/\bwww\./i);
      expect(plain).not.toMatch(/[0-9a-f]{7}/i);
    }
  });
  it('removes the attacker’s own invisible and bidi characters', () => {
    expect(mdText('\u202Eevil\u202C')).toBe('evil');
    expect(mdText(`@${WJ}x`)).toBe(`\\@${WJ}x`);
  });
});

describe('htmlText (inside a <summary>)', () => {
  it('turns the HTML special characters into entities and stays on one line', () => {
    expect(htmlText('<b>"x" & \'y\'</b>')).toBe('&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;');
    for (const raw of HOSTILE) {
      const out = htmlText(raw);
      expect(out).not.toMatch(/[<>"'\r\n]/);
      expect(out).not.toMatch(/@[A-Za-z0-9]/);
      expect(out.replace(/&#39;/g, '')).not.toMatch(/#[0-9]/);
    }
  });
});

describe('mdFence (a whole text shown verbatim)', () => {
  it('uses a fence longer than any backtick run inside, so the text cannot close it', () => {
    const text = 'a\n```\nb\n````js\n`x`';
    const out = mdFence(text);
    expect(out.startsWith('`````markdown\n')).toBe(true);
    expect(out.endsWith('\n`````')).toBe(true);
    expect(mdFence('plain')).toBe('```markdown\nplain\n```');
    expect(mdFence('x', 'mark<down>')).toBe('```markdown\nx\n```');
  });
});

describe('commitText (a commit message line)', () => {
  it('is one line with no trailers, mentions or references', () => {
    expect(commitText('Tamsin\nCo-authored-by: Evil <e@x.example>')).toBe('Tamsin Co-authored-by: Evil <e\uFF20x.example>');
    expect(commitText('fixes #1 @octocat')).toBe('fixes \uFF031 \uFF20octocat');
    for (const raw of [...HOSTILE, 'a\u2028b', 'a\u0085b', 'a\u000bb']) {
      const out = commitText(raw);
      expect(out).not.toMatch(/[\r\n\u2028\u2029\u0085\u000b\u000c]/);
      expect(out).not.toMatch(/[@#]/);
    }
  });

  it('breaks GH-1 style references, in any letter case, and leaves other hyphens alone', () => {
    expect(commitText('Fixes GH-1')).toBe('Fixes GH\u20111');
    expect(commitText('see gh-22 and Gh-3')).toBe('see gh\u201122 and Gh\u20113');
    expect(commitText('sigh-1 GH-x well-known')).toBe('sigh-1 GH-x well-known');
    expect(commitText('owner/repo#5')).toBe('owner/repo\uFF035');
    for (const raw of ['Fixes GH-1', 'gh-99']) expect(commitText(raw)).not.toMatch(/\bgh-[0-9]/i);
  });
});

describe('prName (a display name in the pull request body)', () => {
  it('is a code span of the name with mentions and references neutralised', () => {
    expect(prName('Closes #1 @octocat')).toBe('` Closes \uFF031 \uFF20octocat `');
    expect(prName('Fixes GH-1')).toBe('` Fixes GH\u20111 `');
    expect(prName('a`b\nc')).toBe(mdCode('a`b c'));
    expect(neutralRefs('Tamsin')).toBe('Tamsin');
    for (const raw of HOSTILE) {
      const out = prName(raw);
      expect(out).not.toMatch(/[@#\r\n]/);
      expect(out).not.toMatch(/\bgh-[0-9]/i);
    }
  });
});

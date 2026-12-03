// Escaping untrusted text for every place the submission automation writes it (docs/SUBMISSIONS.md).
// A display name is the submitter's own text: even after sanitizeRivalName it may hold "@someone",
// "#1", "](http://…)", "<img …>", backticks or "### Result: accepted". Each sink has one function:
//
// - mdCode:   a display name inside Markdown (issue comment, pull request body, job summary): an
//             inline code span whose fence is longer than any backtick run in the text, on one line.
//             GitHub never turns anything inside a code span into a mention, reference, link,
//             image or HTML. Never put it inside a table (a "|" splits table cells even there).
// - mdText:   other text in Markdown (reasons, card names): every ASCII punctuation character
//             backslash-escaped, one line, and the patterns GitHub links in plain text (mentions,
//             "#1", "GH-1", URLs, "www.", commit hashes) broken with an invisible word joiner.
// - htmlText: text inside the HTML of a <summary> line.
// - mdFence:  a whole Markdown text shown as text (the job summary's pull request description to
//             copy): a fenced block whose fence is longer than any backtick run in it.
// - commitText: text in a commit message: one line, no control characters, "@" and "#" replaced
//             with their full-width forms and the hyphen of "GH-1" with a non-breaking one, so it
//             adds no line, trailer, mention, reference or closing keyword.
// - prName:   a display name in a pull request body: mdCode with the same replacements as
//             commitText, since a squash merge can make the body a commit message on main.

/** U+2060 WORD JOINER: invisible, and breaks the patterns GitHub would otherwise link. */
const WJ = '\u2060';

/** Control, format (bidi, zero-width …), surrogate, private-use and unassigned characters. */
const INVISIBLE_RE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/gu;
/** White space of every kind, line and paragraph separators included. */
const SPACE_RE = /[\s\p{Zl}\p{Zp}\p{Zs}]+/gu;

/** One line of visible text: white space collapsed to single spaces (line breaks included), invisible characters removed, trimmed. */
export function oneLine(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : String(raw ?? '');
  return text.replace(SPACE_RE, ' ').replace(INVISIBLE_RE, '').replace(SPACE_RE, ' ').trim();
}

const longestRun = (text: string, ch: string): number => {
  let best = 0;
  let run = 0;
  for (const c of text) {
    run = c === ch ? run + 1 : 0;
    if (run > best) best = run;
  }
  return best;
};

/** Untrusted text as an inline code span (see the file comment). Empty text gives a code span holding one space. */
export function mdCode(raw: unknown): string {
  const text = oneLine(raw);
  const fence = '`'.repeat(longestRun(text, '`') + 1);
  // One space each side is always removed by the renderer, so a text starting or ending with a backtick is safe.
  return `${fence} ${text} ${fence}`;
}

const ASCII_PUNCT_RE = /[!-/:-@[-`{-~]/g;

/** Untrusted text as plain Markdown text on one line (see the file comment). */
export function mdText(raw: unknown): string {
  let t = oneLine(raw);
  // Break what GitHub links in plain text, before escaping (the patterns are easier to find).
  t = t.replace(/[@#]/g, (c) => `${c}${WJ}`);
  t = t.replace(/:\/\//g, `:${WJ}//`);
  t = t.replace(/\bwww\./gi, (m) => `${m.slice(0, 3)}${WJ}.`);
  t = t.replace(/\b(gh)-(?=\d)/gi, `$1${WJ}-`);
  t = t.replace(/[0-9a-f]{7,}/gi, (m) => m.replace(/([0-9a-f]{6})(?=[0-9a-f])/gi, `$1${WJ}`));
  return t.replace(ASCII_PUNCT_RE, (c) => `\\${c}`);
}

/** Text for inside an HTML element (a <summary>): one line, the five HTML special characters as entities, mentions and references broken. */
export function htmlText(raw: unknown): string {
  return oneLine(raw)
    .replace(/[@#]/g, (c) => `${c}${WJ}`)
    .replace(/:\/\//g, `:${WJ}//`)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A whole text shown verbatim in Markdown: a fenced code block that nothing inside can close. */
export function mdFence(raw: string, info = 'markdown'): string {
  const text = raw.replace(/\r\n?/g, '\n');
  let longest = 0;
  for (const line of text.split('\n')) {
    const m = /^\s*(`+)/.exec(line);
    if (m) longest = Math.max(longest, m[1]!.length);
  }
  longest = Math.max(longest, longestRun(text, '`'));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${info.replace(/[^a-z]/g, '')}\n${text.replace(/\n?$/, '')}\n${fence}`;
}

/**
 * Text with what GitHub links or acts on in a commit message replaced by look-alikes that it does
 * not: "@" and "#" by their full-width forms, and the hyphen of "GH-1" by a non-breaking hyphen. Used
 * for commit messages and for names in a pull request body (which a squash merge can turn into a
 * commit message, where "Closes #1" would close an issue).
 */
export function neutralRefs(text: string): string {
  return text
    .replace(/@/g, '\uFF20')
    .replace(/#/g, '\uFF03')
    .replace(/\b(gh)-(?=[0-9])/gi, '$1\u2011');
}

/** Untrusted text inside one line of a commit message (see the file comment). */
export function commitText(raw: unknown): string {
  return neutralRefs(oneLine(raw));
}

/** A display name in a pull request body: mdCode of the name with neutralRefs applied. */
export function prName(raw: unknown): string {
  return mdCode(neutralRefs(oneLine(raw)));
}

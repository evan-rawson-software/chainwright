// The run summary's share panel (DESIGN.md 6.1): a display name (remembered in this browser), what
// the link carries, the link itself and a Copy button. The name shown and sent is always the run
// module's sanitised form; the link is built from runLinkPayload. Nothing is uploaded.
//
// Below it, "Submit my run" (Part B, docs/SUBMISSIONS.md): a link that opens the game's GitHub
// new-issue form in a new tab, prefilled with the same payload (submitUrl.ts). The game sends
// nothing; the player decides on GitHub. When the prefilled address would be too long for GitHub,
// the link opens the empty form and the panel gives the code to paste.

import type { App } from '../app';
import { h, prefersReducedMotion } from '../dom';
import { shareView, type ShareView } from '../rivalView';
import { submitLink } from '../submitUrl';

const COPIED_MS = 2500;

export interface SharePanel {
  el: HTMLElement;
  cleanup: () => void;
  /** Bring the name field into view and focus it; null when there is nothing to share. */
  focus: (() => void) | null;
}

export function sharePanel(app: App): SharePanel {
  const run = app.run!;
  const content = app.content;
  const href = app.pageHref();
  let typed = app.rivals.loadName();
  let view: ShareView = shareView(run, typed, href, content);
  let timer = 0;

  const title = h('h2', { class: 'eyebrow', text: 'Share this run as rivals', attrs: { id: 'share-title' } });
  if (view.url === null) {
    return {
      el: h(
        'section',
        { class: 'panel share share--empty', attrs: { 'aria-labelledby': 'share-title' } },
        title,
        h('p', { class: 'share__empty', text: view.empty ?? 'This run has no decks to share.' }),
      ),
      cleanup: () => undefined,
      focus: null,
    };
  }

  const input = h('input', {
    class: 'share__input',
    attrs: {
      id: 'share-name',
      type: 'text',
      autocomplete: 'nickname',
      spellcheck: 'false',
      maxlength: 200,
      'aria-describedby': 'share-name-preview share-name-note',
    },
  });
  input.value = typed;
  const shownName = h('bdi', { class: 'share__shown' });
  const nameNote = h('span', { class: 'muted small share__note', attrs: { id: 'share-name-note' } });
  const carries = h('p', { class: 'share__carries' });
  const linkBox = h('textarea', {
    class: 'share__link',
    attrs: { id: 'share-link', readonly: true, rows: 4, spellcheck: 'false', autocomplete: 'off', 'aria-describedby': 'share-privacy' },
  });
  const status = h('p', { class: 'share__status', attrs: { role: 'status', 'aria-live': 'polite' } });
  const copyBtn = h('button', { class: 'btn btn--primary share__copy', text: 'Copy link', attrs: { type: 'button' }, on: { click: () => void copy() } });

  // Submitting to the game's bundled rivals through GitHub.
  const submitBtn = h('a', {
    class: 'btn share__submit-link',
    text: 'Submit my run on GitHub',
    attrs: { id: 'share-submit', target: '_blank', rel: 'noopener noreferrer', 'aria-describedby': 'share-submit-what' },
  });
  const pasteBox = h('textarea', {
    class: 'share__link share__code',
    attrs: { id: 'share-code', readonly: true, rows: 3, spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Run code to paste on GitHub' },
  });
  const submitOpens = h('span');
  const pasteStatus = h('p', { class: 'share__status', attrs: { role: 'status', 'aria-live': 'polite' } });
  const pasteCopyBtn = h('button', { class: 'btn share__copy', text: 'Copy code', attrs: { type: 'button' }, on: { click: () => void copyCode() } });
  const paste = h(
    'div',
    { class: 'share__paste', attrs: { id: 'share-paste' } },
    h('p', {
      class: 'small',
      text: 'This run is too long to fill in on GitHub by itself. Copy the code below, then press Submit my run on GitHub and paste the code into the Run code field.',
    }),
    pasteBox,
    h('div', { class: 'share__actions' }, pasteCopyBtn, pasteStatus),
  );
  paste.hidden = true;

  const update = (): void => {
    view = shareView(run, typed, href, content);
    shownName.textContent = view.name;
    nameNote.textContent = view.nameNote ?? '';
    nameNote.hidden = !view.nameNote;
    carries.textContent = `The link carries ${view.carries}`;
    linkBox.value = view.url ?? '';
    copyBtn.textContent = 'Copy link';
    const sub = view.payload ? submitLink(view.payload, view.count, app.submitUrlLimit) : null;
    if (sub) submitBtn.setAttribute('href', sub.url);
    else submitBtn.removeAttribute('href');
    paste.hidden = sub?.kind !== 'paste';
    submitOpens.textContent =
      sub?.kind === 'paste'
        ? 'The button opens a new issue on GitHub in a new tab, where you paste the code below.'
        : 'The button opens a new issue on GitHub in a new tab, with these decks and the name above filled in.';
    pasteBox.value = sub?.kind === 'paste' ? sub.payload : '';
    pasteStatus.textContent = '';
  };

  const say = (text: string, ok: boolean): void => {
    status.textContent = text;
    status.classList.toggle('is-bad', !ok);
    status.classList.toggle('is-good', ok);
  };

  /** Copy text to the clipboard; when the browser refuses, select it in `box` and try the older copy command. */
  const copyText = async (text: string, box: HTMLTextAreaElement): Promise<boolean> => {
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      // The clipboard API is missing or refused (an insecure page, a permission): select the text so
      // it can be copied by hand, and try the older copy command.
      box.focus();
      box.select();
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      }
    }
    return copied;
  };

  const copy = async (): Promise<void> => {
    app.rivals.saveName(typed);
    const copied = await copyText(view.url ?? '', linkBox);
    if (copied) {
      say(`Link copied, with your name shown as "${view.name}". Paste it anywhere to share it.`, true);
      copyBtn.textContent = 'Copied';
      window.clearTimeout(timer);
      timer = window.setTimeout(() => (copyBtn.textContent = 'Copy link'), COPIED_MS);
    } else {
      say('This browser did not let the game copy. The link above is selected: copy it with Ctrl+C (Cmd+C on a Mac), or press and hold it.', false);
    }
  };

  const copyCode = async (): Promise<void> => {
    app.rivals.saveName(typed);
    const copied = await copyText(pasteBox.value, pasteBox);
    pasteStatus.classList.toggle('is-good', copied);
    pasteStatus.classList.toggle('is-bad', !copied);
    pasteStatus.textContent = copied
      ? 'Code copied. Press Submit my run on GitHub and paste it into the Run code field.'
      : 'This browser did not let the game copy. The code above is selected: copy it with Ctrl+C (Cmd+C on a Mac), or press and hold it.';
  };

  input.addEventListener('input', () => {
    typed = input.value;
    status.textContent = '';
    update();
  });
  input.addEventListener('change', () => app.rivals.saveName(typed));
  // Clicking into the link selects all of it (it is long), for copying by hand.
  linkBox.addEventListener('focus', () => linkBox.select());
  pasteBox.addEventListener('focus', () => pasteBox.select());
  submitBtn.addEventListener('click', () => app.rivals.saveName(typed));

  update();

  const el = h(
    'section',
    { class: 'panel share', attrs: { 'aria-labelledby': 'share-title' } },
    title,
    h(
      'p',
      { class: 'share__lead' },
      'Other players can meet your decks as rivals: send them this link. Opening it asks them before anything is added to their game.',
    ),
    h(
      'div',
      { class: 'share__field' },
      h('label', { class: 'share__label', text: 'Your name in the link', attrs: { for: 'share-name' } }),
      input,
      h('p', { class: 'share__preview', attrs: { id: 'share-name-preview' } }, h('span', { class: 'muted', text: 'Shown to others as: ' }), shownName),
      nameNote,
    ),
    carries,
    h(
      'div',
      { class: 'share__field' },
      h('label', { class: 'share__label', text: 'Run link', attrs: { for: 'share-link' } }),
      linkBox,
    ),
    h('div', { class: 'share__actions' }, copyBtn, status),
    h(
      'p',
      { class: 'muted small', attrs: { id: 'share-privacy' } },
      'Everything is inside the link itself: your decks with their order, upgrades and duration changes, your starting bonuses and reload, and the name above. Nothing is uploaded anywhere.',
    ),
    h(
      'div',
      { class: 'share__submit', attrs: { role: 'group', 'aria-labelledby': 'share-submit-title' } },
      h('h3', { class: 'share__subhead', text: "Offer your decks to the game's rivals", attrs: { id: 'share-submit-title' } }),
      h(
        'p',
        { class: 'small', attrs: { id: 'share-submit-what' } },
        submitOpens,
        ' Nothing is sent unless you press Submit on that page. If you do, your decks and name are posted publicly on GitHub under your GitHub account (you need one), a maintainer reviews them, and only decks they accept are added to the rivals every player can meet, in a later version of the game.',
      ),
      paste,
      h('div', { class: 'share__actions' }, submitBtn),
    ),
  );
  return {
    el,
    cleanup: () => window.clearTimeout(timer),
    focus: () => {
      input.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      input.focus({ preventScroll: true });
    },
  };
}

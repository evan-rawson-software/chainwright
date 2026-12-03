// Opening a run link (DESIGN.md 6.1): who it is from and how many decks it carries per floor and
// character, then Add or Don't add. A refused link shows the run module's reason. Either way the
// player then goes on to the title (or character select); a saved run is never touched here.
// The name in a link is untrusted text: it is only ever set as text.

import { decodeRunLink } from '../../run';
import type { App } from '../app';
import { h } from '../dom';
import { importView, mergeMessage } from '../rivalView';
import { rivalItem } from './rivalDeck';

export function renderRunLink(root: HTMLElement, app: App, payload: string): void {
  root.classList.add('screen--runlink');
  const decoded = decodeRunLink(payload, app.content);
  const stored = app.rivals.load();
  const view = importView(decoded, stored.ok ? stored.rivals : null, app.content);
  const hasRun = app.run !== null && app.run.phase !== 'over';
  const onward = hasRun ? 'Go to my saved run' : 'Continue';

  const status = h('p', { class: 'runlink__status', attrs: { role: 'status' } });

  if (view.kind === 'refused') {
    root.append(
      app.header('Run link'),
      h(
        'section',
        { class: 'panel runlink runlink--refused', attrs: { 'aria-labelledby': 'runlink-title' } },
        h('p', { class: 'eyebrow', text: 'Run link refused' }),
        h('h2', { class: 'section-title', text: 'This run link cannot be used', attrs: { id: 'runlink-title', 'data-autofocus': '', tabindex: '-1' } }),
        h('p', { class: 'runlink__reason', text: view.reason }),
        h('p', { class: 'muted', text: 'Nothing was added to your collected rivals. A link that was cut short or changed on the way can be copied again from the run summary it was made on.' }),
        h(
          'div',
          { class: 'runlink__actions' },
          h('button', { class: 'btn btn--primary btn--big', text: onward, attrs: { type: 'button', 'data-focus': 'continue' }, on: { click: () => app.leaveRunLink() } }),
        ),
      ),
    );
    return;
  }

  const finish = (text: string): void => {
    app.notify(text);
    app.leaveRunLink();
  };

  const add = (): void => {
    const r = app.rivals.add(view.snapshots);
    if (!r.ok) {
      status.textContent = `${r.error} Nothing was added.`;
      status.classList.add('is-bad');
      return;
    }
    finish(mergeMessage(r.value, view.named ? view.from : 'an unnamed player', r.cleaned));
  };

  const skip = (): void => finish(view.named ? `The decks from ${view.from} were not added.` : 'The decks from that link were not added.');

  root.append(
    app.header('Run link'),
    h(
      'section',
      { class: 'panel runlink', attrs: { 'aria-labelledby': 'runlink-title' } },
      h('p', { class: 'eyebrow', text: 'A run link' }),
      h(
        'h2',
        { class: 'section-title runlink__title', attrs: { id: 'runlink-title', 'data-autofocus': '', tabindex: '-1' } },
        ...(view.named ? ['Rivals from ', h('bdi', { class: 'runlink__name', text: view.from })] : ['Rivals from an unnamed player']),
      ),
      view.named ? null : h('p', { class: 'muted', text: `The player who shared this link gave no name, so their decks appear as "${view.from}".` }),
      h('p', { class: 'runlink__lead', text: view.lead }),
      h('ul', { class: 'runlink__floors', attrs: { 'aria-label': 'Decks by floor' } }, ...view.floors.map((f) => h('li', { text: f.line }))),
      h(
        'p',
        { class: 'muted' },
        'Adding them keeps these decks in this browser as rivals. Your next new runs can meet them at Rival nodes on the same floor; a run already in progress keeps the rivals it started with.',
      ),
      view.preview ? h('p', { class: 'runlink__preview', text: view.preview }) : null,
      view.canAdd ? null : h('p', { class: 'warnline', text: `${stored.ok ? '' : stored.error} They cannot be added here.` }),
      status,
      h(
        'div',
        { class: 'runlink__actions' },
        h('button', {
          class: 'btn btn--primary btn--big',
          text: view.count === 1 ? 'Add this rival' : `Add these ${view.count} rivals`,
          attrs: { type: 'button', disabled: !view.canAdd, 'data-focus': 'add' },
          on: { click: add },
        }),
        h('button', { class: 'btn btn--big', text: "Don't add", attrs: { type: 'button', 'data-focus': 'skip' }, on: { click: skip } }),
      ),
      hasRun ? h('p', { class: 'muted small', text: 'Your saved run is not changed either way.' }) : null,
    ),
    // Each deck, to look at before deciding (DESIGN.md 6.1). Add and Don't add stay above.
    h(
      'section',
      { class: 'runlink__decks', attrs: { 'aria-labelledby': 'runlink-decks' } },
      h('h2', { class: 'eyebrow', text: `The ${view.count === 1 ? 'deck' : `${view.count} decks`} in this link`, attrs: { id: 'runlink-decks' } }),
      h('ol', { class: 'rivals__list' }, ...view.entries.map((e, i) => rivalItem(app, e, `link-${i}`, { showName: false }))),
    ),
  );
}

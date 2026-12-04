// A first-time tip at the top of a run screen (DESIGN.md 9.2). It never takes focus, never blocks
// the screen and never changes what the screen does: it is a note in the reading order under the
// top bar, with "Got it" and "Turn off tips". The app decides whether a screen gets one (app.tip).

import { h } from './dom';

export interface TipActions {
  /** "Got it": this tip is seen. */
  onGotIt(): void;
  /** "Turn off tips": no tip shows again (until How to play turns them back on). */
  onTurnOff(): void;
  /** The tip has gone (either button). Focus was on it when `hadFocus`. */
  onGone(hadFocus: boolean): void;
}

export function tipNote(text: string, actions: TipActions): HTMLElement {
  const el = h('aside', { class: 'tip', attrs: { 'aria-label': 'Tip' } });
  const gone = (): void => {
    const hadFocus = el.contains(document.activeElement);
    el.remove();
    actions.onGone(hadFocus);
  };
  el.append(
    h('p', { class: 'tip__text' }, h('span', { class: 'tip__k', text: 'Tip' }), ' ', text),
    h(
      'div',
      { class: 'tip__actions' },
      h('button', {
        class: 'btn btn--small',
        text: 'Got it',
        attrs: { type: 'button' },
        on: {
          click: () => {
            actions.onGotIt();
            gone();
          },
        },
      }),
      h('button', {
        class: 'btn btn--ghost btn--small',
        text: 'Turn off tips',
        attrs: { type: 'button' },
        on: {
          click: () => {
            actions.onTurnOff();
            gone();
          },
        },
      }),
    ),
  );
  return el;
}

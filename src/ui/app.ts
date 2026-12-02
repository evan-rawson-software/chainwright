// The app shell: which screen is showing, the current run, and the transitions between screens.

import { getCharacter, type BattleResult, type CharacterId, type EnemyDef } from '../sim';
import { h } from './dom';
import { parseSeedParam, randomSeed, seedHref } from './seed';
import { renderArrange } from './screens/arrange';
import { renderCombat } from './screens/combat';
import { renderDraft } from './screens/draft';
import { renderResult } from './screens/result';
import { renderSelect } from './screens/select';

export interface Run {
  seed: number;
  characterId: CharacterId;
  /** Card ids in play order. Empty until the draft is done. */
  deck: string[];
}

export type Cleanup = () => void;

export interface App {
  run: Run | null;
  showSelect(): void;
  startRun(characterId: CharacterId): void;
  showArrange(): void;
  showCombat(): void;
  showResult(result: BattleResult, enemy: EnemyDef): void;
  /** Header shared by every screen. */
  header(subtitle: string, middle?: Node | null, right?: Node | null): HTMLElement;
}

export function createApp(root: HTMLElement): App {
  let cleanup: Cleanup | void;
  /** A ?seed= in the URL applies to the first run started in this page load. */
  let urlSeed = parseSeedParam(location.search);

  const main = h('main', { class: 'screen', attrs: { id: 'main', tabindex: '-1' } });
  const seedLine = h('p', { class: 'seedline' });
  root.replaceChildren(main, h('footer', { class: 'footer' }, seedLine));

  const show = (render: (el: HTMLElement) => Cleanup | void, title: string): void => {
    if (cleanup) cleanup();
    cleanup = undefined;
    main.replaceChildren();
    main.className = 'screen';
    document.title = `${title} · Chainwright`;
    cleanup = render(main);
    updateSeedLine();
    window.scrollTo(0, 0);
    // Move focus to the new screen's heading so keyboard and screen reader users start there.
    const heading = main.querySelector<HTMLElement>('[data-autofocus]') ?? main.querySelector<HTMLElement>('h1');
    if (heading) {
      if (!heading.hasAttribute('tabindex') && !(heading instanceof HTMLButtonElement)) heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    }
  };

  const updateSeedLine = (): void => {
    seedLine.replaceChildren();
    if (!app.run) return;
    seedLine.append(
      `Seed ${app.run.seed} · `,
      h('a', { text: 'link to replay this run', attrs: { href: seedHref(app.run.seed) } }),
    );
  };

  const app: App = {
    run: null,
    showSelect() {
      app.run = null;
      show((el) => renderSelect(el, app), 'Choose a character');
    },
    startRun(characterId) {
      const seed = urlSeed ?? randomSeed();
      urlSeed = null;
      app.run = { seed, characterId, deck: [] };
      show((el) => renderDraft(el, app), 'Opening draft');
    },
    showArrange() {
      show((el) => renderArrange(el, app), 'Arrange your deck');
    },
    showCombat() {
      show((el) => renderCombat(el, app), 'Fight');
    },
    showResult(result, enemy) {
      show((el) => renderResult(el, app, result, enemy), 'Result');
    },
    header(subtitle, middle = null, right = null) {
      return h(
        'header',
        { class: 'topbar' },
        h(
          'div',
          { class: 'topbar__left' },
          h('span', { class: 'brand', text: 'CHAINWRIGHT' }),
          h('h1', { class: 'topbar__title', text: subtitle }),
        ),
        middle ? h('div', { class: 'topbar__mid' }, middle) : null,
        right ? h('div', { class: 'topbar__right' }, right) : null,
      );
    },
  };
  return app;
}

/** Name of the run's character, e.g. "Kessa". */
export function characterName(run: Run): string {
  return getCharacter(run.characterId).name;
}

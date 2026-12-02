// The app shell: one run, driven by RunState and applyAction. It keeps the current state, saves it
// after every action, and shows the screen for the run's phase. No rule lives here.

import { createRun, tryApplyAction, type RunAction, type RunState } from '../run';
import type { CharacterId, Content } from '../sim';
import { confirmDialog } from './confirm';
import { h } from './dom';
import { parseSeedParam, randomSeed, seedHref } from './seed';
import type { RunStore } from './storage';
import { renderAfterFight } from './screens/afterFight';
import { renderArrange } from './screens/arrange';
import { renderCombat } from './screens/combat';
import { renderDraft } from './screens/draft';
import { renderEncounter } from './screens/encounter';
import { renderMap } from './screens/map';
import { renderRest } from './screens/rest';
import { renderReward } from './screens/reward';
import { renderSelect } from './screens/select';
import { renderSummary } from './screens/summary';
import { renderTitle } from './screens/title';

export type Cleanup = () => void;

export interface AppOptions {
  /** The game content every rule call uses (the bundled content in production). */
  content: Content;
  /** Where the run is saved. */
  store: RunStore;
  /** The page's query string; a ?seed= applies to the first new run of this page load. */
  search?: string;
}

export interface App {
  readonly content: Content;
  /** The current (or saved) run, or null. */
  readonly run: RunState | null;
  /** Load the saved run (if any) and show the first screen. */
  start(): void;
  /** Apply an action to the run and save it. False (with a notice) if the run refused it. */
  act(action: RunAction): boolean;
  /** Show the screen for the run's current phase (the title when there is no run). */
  go(): void;
  showTitle(): void;
  showSelect(): void;
  /** Start a new run as this character (replacing any saved run). */
  newRun(characterId: CharacterId): void;
  /** Ask, then delete the run and go back to character select. */
  abandon(): Promise<void>;
  /** The deck screen; Back returns to the phase's screen. */
  showDeck(): void;
  /** The after-fight screen for the fight just finished. */
  showAfterFight(): void;
  /** Replay the last fight again, then come back to the after-fight screen. */
  watchAgain(): void;
  /** A brief message above the next (or current) screen. */
  notify(text: string): void;
  /** Header shared by every screen. */
  header(subtitle: string, middle?: Node | null, right?: Node | null): HTMLElement;
}

export function createApp(root: HTMLElement, opts: AppOptions): App {
  const { content, store } = opts;
  let cleanup: Cleanup | void;
  let urlSeed = parseSeedParam(opts.search ?? '');
  let run: RunState | null = null;
  let pendingNotice: string | null = null;
  let warnedSave = false;

  const noticeText = h('p', { class: 'notice__text' });
  const notice = h(
    'div',
    { class: 'notice', attrs: { role: 'status' } },
    noticeText,
    h('button', {
      class: 'btn btn--ghost notice__close',
      text: 'Dismiss',
      attrs: { type: 'button' },
      on: { click: () => (notice.hidden = true) },
    }),
  );
  notice.hidden = true;
  const main = h('main', { class: 'screen', attrs: { id: 'main', tabindex: '-1' } });
  const seedLine = h('p', { class: 'seedline' });
  root.replaceChildren(h('div', { class: 'notice-wrap' }, notice), main, h('footer', { class: 'footer' }, seedLine));

  const show = (render: (el: HTMLElement) => Cleanup | void, title: string, showSeed = true): void => {
    if (cleanup) cleanup();
    cleanup = undefined;
    main.replaceChildren();
    main.className = 'screen';
    document.title = `${title} · Chainwright`;
    if (pendingNotice) {
      noticeText.textContent = pendingNotice;
      notice.hidden = false;
      pendingNotice = null;
    } else {
      notice.hidden = true;
    }
    cleanup = render(main);
    updateSeedLine(showSeed);
    window.scrollTo(0, 0);
    // Move focus to the new screen's heading so keyboard and screen reader users start there.
    const heading = main.querySelector<HTMLElement>('[data-autofocus]') ?? main.querySelector<HTMLElement>('h1');
    if (heading) {
      if (!heading.hasAttribute('tabindex') && !(heading instanceof HTMLButtonElement)) heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    }
  };

  const updateSeedLine = (visible: boolean): void => {
    seedLine.replaceChildren();
    if (!run || !visible) return;
    seedLine.append(`Seed ${run.seed} · `, h('a', { text: 'link to play this seed', attrs: { href: seedHref(run.seed) } }));
  };

  const save = (): void => {
    if (!run) return;
    if (!store.save(run) && !warnedSave) {
      warnedSave = true;
      app.notify('This browser is not saving the run, so it will be lost if you leave the page.');
    }
  };

  const app: App = {
    content,
    get run() {
      return run;
    },
    start() {
      const loaded = store.load();
      switch (loaded.kind) {
        case 'ok':
          run = loaded.state;
          app.showTitle();
          return;
        case 'corrupt':
          pendingNotice = `Your saved run could not be loaded, so a new run starts. (${loaded.error})`;
          break;
        case 'unavailable':
          warnedSave = true;
          pendingNotice = 'This browser is not letting the game save, so a run will be lost if you leave the page.';
          break;
        case 'none':
          break;
      }
      app.showSelect();
    },
    act(action) {
      if (!run) return false;
      const r = tryApplyAction(run, action, content);
      if (!r.ok) {
        app.notify(`That did not work: ${r.error}`);
        return false;
      }
      run = r.state;
      save();
      return true;
    },
    go() {
      if (!run) {
        app.showSelect();
        return;
      }
      const r = run;
      switch (r.phase) {
        case 'draft':
          show((el) => renderDraft(el, app), 'Opening draft');
          return;
        case 'map':
          show((el) => renderMap(el, app), 'Floor map');
          return;
        case 'encounter':
          show((el) => renderEncounter(el, app), 'Before the fight');
          return;
        case 'fight':
          show((el) => renderCombat(el, app, { review: false }), 'Fight');
          return;
        case 'reward':
          show((el) => renderReward(el, app), 'Reward');
          return;
        case 'rest':
          show((el) => renderRest(el, app), 'Rest site');
          return;
        case 'over':
          show((el) => renderSummary(el, app), r.outcome === 'victory' ? 'Victory' : 'Run over');
          return;
      }
    },
    showTitle() {
      if (!run) {
        app.showSelect();
        return;
      }
      show((el) => renderTitle(el, app), 'Chainwright');
    },
    showSelect() {
      show((el) => renderSelect(el, app), 'Choose a character', false);
    },
    newRun(characterId) {
      const seed = urlSeed ?? randomSeed();
      urlSeed = null;
      run = createRun(seed, characterId, content);
      save();
      app.go();
    },
    async abandon() {
      if (!run) return;
      const ok = await confirmDialog({
        title: 'Abandon this run?',
        text: 'The run ends here and its save is deleted. This cannot be undone.',
        confirm: 'Abandon run',
        cancel: 'Keep playing',
        danger: true,
      });
      if (!ok) return;
      store.clear();
      run = null;
      app.showSelect();
    },
    showDeck() {
      show((el) => renderArrange(el, app), 'Your deck');
    },
    showAfterFight() {
      show((el) => renderAfterFight(el, app), 'After the fight');
    },
    watchAgain() {
      show((el) => renderCombat(el, app, { review: true }), 'Fight replay');
    },
    notify(text) {
      pendingNotice = text;
      noticeText.textContent = text;
      notice.hidden = false;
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

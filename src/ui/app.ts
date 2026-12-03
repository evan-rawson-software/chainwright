// The app shell: one run, driven by RunState and applyAction. It keeps the current state, saves it
// after every action, and shows the screen for the run's phase. No rule lives here.
// Several tabs may share the save: before every write the tab checks the save has not moved on
// since it last read or wrote it (sync.ts), and it catches up when storage changes elsewhere.
// Collected rivals (DESIGN.md 6.1) are kept apart from the run (rivalStore.ts); a run link in the
// address (runLinkUrl.ts) is shown before anything else, and never touches the saved run.

import { createRun, defaultRivals, tryApplyAction, type RunAction, type RunState } from '../run';
import type { CharacterId, Content } from '../sim';
import { confirmDialog, type ConfirmOptions } from './confirm';
import { h } from './dom';
import type { RivalStore } from './rivalStore';
import { findRunLink, withoutRunLink } from './runLinkUrl';
import { parseSeedParam, randomSeed, seedHref } from './seed';
import type { RunStore } from './storage';
import { beforeWrite, confirmStillApplies, onStorageChange, seenAfterSave, type Seen } from './sync';
import { renderAfterFight } from './screens/afterFight';
import { renderArrange } from './screens/arrange';
import { renderCombat } from './screens/combat';
import { renderDraft } from './screens/draft';
import { renderEncounter } from './screens/encounter';
import { renderEvent } from './screens/event';
import { renderFloorCleared } from './screens/floorCleared';
import { renderMap } from './screens/map';
import { renderRest } from './screens/rest';
import { renderReward } from './screens/reward';
import { renderRivals } from './screens/rivals';
import { renderRunLink } from './screens/runLink';
import { renderSelect } from './screens/select';
import { renderShop } from './screens/shop';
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
  /** Where the rivals collected from run links (and the last name used to share) are kept. */
  rivals: RivalStore;
  /** The page's address now (run links are read from it, and share links built on it). Default: location.href. */
  href?: () => string;
  /** Replace the address without reloading (to remove a handled run link). Default: history.replaceState. */
  replaceUrl?: (href: string) => void;
}

export interface App {
  readonly content: Content;
  /** The current (or saved) run, or null. */
  readonly run: RunState | null;
  /** Load the saved run (if any), show the first screen, and start following changes made in other tabs. */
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
  /**
   * A confirm dialog for a choice about the run on screen. True only if the player confirmed and
   * that run is still the current one. Any screen change (including catching up with another tab)
   * closes it as cancelled. Every confirm-then-act path uses this.
   */
  confirm(opts: ConfirmOptions): Promise<boolean>;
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
  /** The collected rivals and the last name used to share. */
  readonly rivals: RivalStore;
  /** The page's address now (for share links). */
  pageHref(): string;
  /** The collected rivals screen (review, remove one, clear all). Back returns to the title. */
  showRivals(): void;
  /** The screen for a run link payload: who it is from, how many decks, Add or Don't add. */
  showRunLink(payload: string): void;
  /** Leave the run link screen: the payload leaves the address bar, then the title or character select. */
  leaveRunLink(): void;
}

export function createApp(root: HTMLElement, opts: AppOptions): App {
  const { content, store, rivals } = opts;
  const pageHref = opts.href ?? ((): string => location.href);
  const replaceUrl =
    opts.replaceUrl ??
    ((href: string): void => {
      try {
        history.replaceState(history.state, '', href);
      } catch {
        // A sandboxed page may refuse; the link then stays in the address (it is harmless).
      }
    });
  let cleanup: Cleanup | void;
  let urlSeed = parseSeedParam(opts.search ?? '');
  let run: RunState | null = null;
  let pendingNotice: string | null = null;
  let warnedSave = false;
  /** The save text this tab last read or wrote (see sync.ts). */
  let seen: Seen = null;
  /** Aborted (and replaced) whenever the screen changes: open confirm dialogs close as cancelled. */
  let dialogs = new AbortController();
  /** Re-renders the screen on show when it shows collected rivals (after another tab changed them). */
  let rivalsRefresh: (() => void) | null = null;
  /** True while the run link screen is shown: catching up with another tab then does not leave it. */
  let onLinkScreen = false;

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

  const cancelDialogs = (): void => {
    dialogs.abort();
    dialogs = new AbortController();
  };

  interface ShowOptions {
    /** The screen shows collected rivals: re-render it when another tab changes them. */
    rivals?: boolean;
    /** Re-rendering in place (another tab changed something): keep the scroll position and focus. */
    quiet?: boolean;
  }

  const show = (render: (el: HTMLElement) => Cleanup | void, title: string, showSeed = true, so: ShowOptions = {}): void => {
    cancelDialogs();
    if (cleanup) cleanup();
    cleanup = undefined;
    rivalsRefresh = so.rivals ? () => show(render, title, showSeed, { ...so, quiet: true }) : null;
    const scrollY = window.scrollY;
    main.replaceChildren();
    main.className = 'screen';
    document.title = `${title} · Chainwright`;
    if (so.quiet) {
      // Keep whatever notice is up.
    } else if (pendingNotice) {
      noticeText.textContent = pendingNotice;
      notice.hidden = false;
      pendingNotice = null;
    } else {
      notice.hidden = true;
    }
    cleanup = render(main);
    updateSeedLine(showSeed);
    if (so.quiet) {
      window.scrollTo(0, scrollY);
      return;
    }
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

  const warnSaveFailed = (): void => {
    if (warnedSave) return;
    warnedSave = true;
    app.notify('Progress cannot be saved in this browser right now, so this run will be lost if you leave or reload the page.');
  };

  /** Make `next` the run and store it (null: delete the save). */
  const commit = (next: RunState | null): void => {
    run = next;
    if (next) {
      const result = store.save(next);
      seen = seenAfterSave(seen, result);
      if (!result.ok) warnSaveFailed();
    } else if (store.clear()) {
      seen = null;
    }
  };

  /**
   * Whether this tab may write now. When the save moved on in another tab, reload it into this tab
   * (with a brief notice), show its screen, and return false: the caller must not apply or write.
   */
  const mayWrite = (): boolean => {
    if (beforeWrite(seen, store.read()) === 'write') return true;
    resync();
    return false;
  };

  /** Replace this tab's run with the stored one and show it. */
  const resync = (): void => {
    cancelDialogs(); // a dialog was opened for the run being replaced (show() does this too)
    const loaded = store.load({ keepUnreadable: true });
    switch (loaded.kind) {
      case 'ok':
        run = loaded.state;
        seen = loaded.text;
        app.notify('This run was continued in another tab, so this tab has caught up with it.');
        if (!onLinkScreen) app.go();
        return;
      case 'none':
        run = null;
        seen = null;
        app.notify('This run was ended in another tab.');
        if (!onLinkScreen) app.showSelect();
        return;
      case 'corrupt':
        run = null;
        seen = loaded.text;
        app.notify(`The run was changed in another tab, and this tab cannot read it. (${loaded.error})`);
        if (!onLinkScreen) app.showSelect();
        return;
      case 'unavailable':
        return;
    }
  };

  const onExternalChange = (): void => {
    if (onStorageChange(seen, store.read()) === 'resync') resync();
  };

  const onStorage = (e: StorageEvent): void => {
    // Collected rivals changed in another tab (or all storage was cleared): show the new list.
    if ((e.key === rivals.key || e.key === null) && rivalsRefresh) rivalsRefresh();
    onExternalChange();
  };

  /** Remove a run link from the address bar (without reloading), so a refresh does not ask again. */
  const clearLinkFromUrl = (): void => {
    const next = withoutRunLink(pageHref());
    if (next !== null) replaceUrl(next);
  };

  const app: App = {
    content,
    get run() {
      return run;
    },
    start() {
      window.addEventListener('storage', onStorage);
      window.addEventListener('pageshow', (e) => {
        if (e.persisted) {
          onExternalChange();
          rivalsRefresh?.();
        }
      });
      // A run link pasted into the address of an open game: show it as on a fresh load.
      window.addEventListener('hashchange', () => {
        const p = findRunLink(pageHref());
        if (p !== null) app.showRunLink(p);
      });
      const link = findRunLink(pageHref());
      const loaded = store.load();
      switch (loaded.kind) {
        case 'ok':
          run = loaded.state;
          seen = loaded.text;
          if (link !== null) app.showRunLink(link);
          else app.showTitle();
          return;
        case 'corrupt':
          seen = loaded.text;
          pendingNotice = `Your saved run could not be loaded, so a new run starts. (${loaded.error})`;
          break;
        case 'unavailable':
          warnedSave = true;
          pendingNotice = 'This browser is not letting the game save, so a run will be lost if you leave the page.';
          break;
        case 'none':
          break;
      }
      if (link !== null) app.showRunLink(link);
      else app.showSelect();
    },
    act(action) {
      if (!run || !mayWrite()) return false;
      const r = tryApplyAction(run, action, content);
      if (!r.ok) {
        app.notify(`That did not work: ${r.error}`);
        return false;
      }
      commit(r.state);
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
        case 'shop':
          show((el) => renderShop(el, app), 'Shop');
          return;
        case 'event':
          show((el) => renderEvent(el, app), 'Event');
          return;
        case 'floorCleared':
          show((el) => renderFloorCleared(el, app), 'Floor cleared');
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
      show((el) => renderTitle(el, app), 'Chainwright', true, { rivals: true });
    },
    showSelect() {
      show((el) => renderSelect(el, app), 'Choose a character', false, { rivals: true });
    },
    rivals,
    pageHref,
    showRivals() {
      show((el) => renderRivals(el, app), 'Collected rivals', false, { rivals: true });
    },
    showRunLink(payload) {
      show(
        (el) => {
          onLinkScreen = true;
          renderRunLink(el, app, payload);
          return () => {
            onLinkScreen = false;
          };
        },
        'Run link',
        false,
        { rivals: true },
      );
    },
    leaveRunLink() {
      clearLinkFromUrl();
      onLinkScreen = false;
      app.showTitle();
    },
    newRun(characterId) {
      if (!mayWrite()) return;
      const seed = urlSeed ?? randomSeed();
      urlSeed = null;
      // Rivals (DESIGN.md 6.1): those collected in this browser from run links, then the bundled pool.
      // The run stores the opponents it was given, so later changes to either never affect it.
      const collected = rivals.load();
      commit(createRun(seed, characterId, { collected: collected.ok ? collected.rivals : [], bundled: defaultRivals }, content));
      app.go();
    },
    async abandon() {
      if (!run) return;
      const ok = await app.confirm({
        title: 'Abandon this run?',
        text: 'The run ends here and its save is deleted. This cannot be undone.',
        confirm: 'Abandon run',
        cancel: 'Keep playing',
        danger: true,
      });
      if (!ok || !mayWrite()) return;
      commit(null);
      app.showSelect();
    },
    async confirm(opts) {
      const openedFor = run;
      const ok = await confirmDialog(opts, dialogs.signal);
      return confirmStillApplies(ok, openedFor, run);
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

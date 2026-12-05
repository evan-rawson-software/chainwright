// The app shell: one run, driven by RunState and applyAction. It keeps the current state, saves it
// after every action, and shows the screen for the run's phase. No rule lives here.
// Several tabs may share the save: before every write the tab checks the save has not moved on
// since it last read or wrote it (sync.ts), and it catches up when storage changes elsewhere.
// Collected rivals (DESIGN.md 6.1) are kept apart from the run (rivalStore.ts); a run link in the
// address (runLinkUrl.ts) is shown before anything else, and never touches the saved run.
// Learning the game (DESIGN.md 9): Training and the How to play page are "learning screens". They
// never act on the run or write its save. Opening one sets the screen it was opened from aside,
// intact and stopped (its own <main>, see `parked`); leaving shows that screen again as it was (its
// fight clock, selection, typed text, scroll and focus), unless the run changed meanwhile in another
// tab. Tips (tips.ts) and Training progress live under their own keys (learnStore.ts).

import { createRun, defaultRivals, tryApplyAction, type RunAction, type RunState } from '../run';
import type { CharacterId, Content } from '../sim';
import { confirmDialog, type ConfirmOptions } from './confirm';
import { h, PARK_EVENT, UNPARK_EVENT } from './dom';
import { motion } from './motion';
import type { RivalStore } from './rivalStore';
import { findRunLink, withoutRunLink } from './runLinkUrl';
import { parseSeedParam, randomSeed, seedHref } from './seed';
import type { RunStore } from './storage';
import { MAX_SUBMIT_URL_LENGTH } from './submitUrl';
import { defaultTutorial, fillText, type TipId, type Tutorial } from '../tutorial';
import { createLearnStore, type LearnStore } from './learnStore';
import { browserStorage } from './storage';
import { tipNote } from './tips';
import { renderHowToPlay } from './screens/howToPlay';
import { startTraining } from './screens/training';
import { beforeWrite, confirmStillApplies, onStorageChange, seenAfterSave, type Seen } from './sync';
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
  /** Go back one history entry. Default: history.back(). */
  historyBack?: () => void;
  /** The longest prefilled GitHub address the share panel's Submit button opens (default MAX_SUBMIT_URL_LENGTH; the harness lowers it to show the paste case). */
  submitUrlLimit?: number;
  /** Training lessons, tips and How to play (default: the bundled content/tutorial.json). */
  tutorial?: Tutorial;
  /** Where Training progress, tips and the played flag are kept (default: localStorage, learnStore.ts keys). */
  learn?: LearnStore;
}

export interface App {
  readonly content: Content;
  /** The current (or saved) run, or null. */
  readonly run: RunState | null;
  /** Load the saved run (if any), show the first screen, and start following changes made in other tabs. */
  start(): void;
  /** Apply an action to the run and save it. False (with a notice) if the run refused it. */
  act(action: RunAction): boolean;
  /**
   * Show the screen for the run's current phase (the title when there is no run). `fromFight`: the
   * run has just left its fight (there is no after-fight screen): the screen opens at its fight recap.
   */
  go(opts?: { fromFight?: boolean }): void;
  /** True while drawing a screen reached by go({ fromFight: true }): its recap's outcome line takes focus. */
  readonly arrivedFromFight: boolean;
  showTitle(): void;
  showSelect(): void;
  /** Start a new run as this character (replacing any saved run). */
  newRun(characterId: CharacterId): void;
  /** Ask, then delete the run and go back to character select. */
  abandon(): Promise<void>;
  /**
   * A confirm dialog for a choice about the run on screen. True only if the player confirmed and
   * that run is still the current one (and `stillValid`, when given, still holds). Any screen change
   * (including catching up with another tab) closes it as cancelled, except a re-render in place
   * after another tab changed the collected rivals, which keeps it while `stillValid` holds. Focus
   * returns to the control that opened it (or the screen's heading). Every confirm-then-act path uses this.
   */
  confirm(opts: ConfirmOptions, stillValid?: () => boolean): Promise<boolean>;
  /** The deck screen; Back returns to the phase's screen. */
  showDeck(): void;
  /** Replay the fight just finished (from its recap); Back returns to the run's current screen. */
  watchAgain(): void;
  /** Which run the figures on screen belong to, for motion.settle after a re-render in place. */
  motionKey(): string;
  /** A brief message above the next (or current) screen. */
  notify(text: string): void;
  /** Header shared by every screen. */
  header(subtitle: string, middle?: Node | null, right?: Node | null): HTMLElement;
  /** The collected rivals and the last name used to share. */
  readonly rivals: RivalStore;
  /** The page's address now (for share links). */
  pageHref(): string;
  /** The longest prefilled GitHub address the Submit button opens (submitUrl.ts). */
  readonly submitUrlLimit: number;
  /** The collected rivals screen (review, remove one, clear all). Back returns to the title. */
  showRivals(): void;
  /** The screen for a run link payload: who it is from, how many decks, Add or Don't add. */
  showRunLink(payload: string): void;
  /** Leave the run link screen: the payload leaves the address bar, then the title or character select. */
  leaveRunLink(): void;
  /** Training lessons, tips and the How to play text (DESIGN.md 9). */
  readonly tutorial: Tutorial;
  /** Training progress, tips seen and on or off, and whether a run was ever started here. */
  readonly learn: LearnStore;
  /**
   * This screen's first-time tip (DESIGN.md 9.2), to put under its top bar; null when tips are off
   * or it has been seen. A tip shown is recorded as seen when the player leaves the screen.
   */
  tip(id: TipId): HTMLElement | null;
  /** The How to play page (DESIGN.md 9.3). */
  showHowToPlay(): void;
  /** Training (DESIGN.md 9.1), at the start of a lesson (default: the first). */
  startTraining(lessonId?: string): void;
  /** Show a learning screen (Training, How to play): no run action, no How to play button, not a place to return to. */
  showLearning(render: (el: HTMLElement) => Cleanup | void, title: string): void;
  /** Leave Training or How to play: back to exactly the screen they were opened from. */
  leaveLearning(): void;
  /**
   * What leaveLearning shows now: a screen of the run ('run'), character select ('select'), or
   * another screen (the title, collected rivals, a run link).
   */
  leavingTo(): 'run' | 'select' | 'other';
}

export function createApp(root: HTMLElement, opts: AppOptions): App {
  const { content, store, rivals } = opts;
  const pageHref = opts.href ?? ((): string => location.href);
  const historyBack = opts.historyBack ?? ((): void => history.back());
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
  /**
   * Open confirm dialogs. Any screen change closes them as cancelled, except a re-render in place
   * (another tab changed the collected rivals), which keeps a dialog whose `stillValid` still holds.
   */
  const dialogs = new Set<{ abort: AbortController; stillValid: (() => boolean) | null }>();
  /** Re-renders the screen on show when it shows collected rivals (after another tab changed them). */
  let rivalsRefresh: (() => void) | null = null;
  /** The address before a run link was pasted into the open game (see the hashchange handler), else null. */
  let linkEntryOver: string | null = null;
  /** True while the run link screen is shown: catching up with another tab then does not leave it. */
  let onLinkScreen = false;
  const tutorial = opts.tutorial ?? defaultTutorial;
  const learn = opts.learn ?? createLearnStore(browserStorage);
  /** True while a learning screen (Training, How to play) is shown: catching up with another tab does not leave it either. */
  let onLearning = false;
  /** See App.arrivedFromFight. */
  let fromFight = false;
  /** Whether the screen being drawn gets the How to play button in its top bar. */
  let helpInHeader = true;
  /** The screen on show now: its title, seed line and options (what parking it keeps). */
  let current: { title: string; showSeed: boolean; so: ShowOptions } | null = null;
  /**
   * The screen a learning screen was opened from, set aside whole while the learning screen shows:
   * its own <main> (detached, its clock and frames stopped by PARK_EVENT), its cleanup (run exactly
   * once: when it is discarded, or later as the current screen's), and where the player was on it.
   */
  let parked: {
    main: HTMLElement;
    cleanup: Cleanup | void;
    title: string;
    docTitle: string;
    showSeed: boolean;
    so: ShowOptions;
    scrollY: number;
    focus: HTMLElement | null;
    /** The run when it was parked: if the run is another one on return, the screen is stale. */
    run: RunState | null;
    rivalsRefresh: (() => void) | null;
  } | null = null;
  /** Tips shown on the current screen: seen once the player leaves it. */
  const shownTips = new Set<TipId>();
  const tipsSeen = (): void => {
    for (const id of shownTips) learn.seeTip(id);
    shownTips.clear();
  };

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
  // Motion follows the Effects setting on every screen (motion.ts).
  motion.start();
  /** Which run counted figures belong to (motion.settle). */
  // A run in its opening draft counts apart from the rest of it, so a new run of the same seed and
  // character never counts from where the last one ended.
  const motionKey = (): string => (run ? `${run.seed}:${run.characterId}:${run.phase === 'draft' ? 'draft' : 'run'}` : '');
  const newMain = (): HTMLElement => h('main', { class: 'screen', attrs: { id: 'main', tabindex: '-1' } });
  let main = newMain();
  const seedLine = h('p', { class: 'seedline' });
  root.replaceChildren(h('div', { class: 'notice-wrap' }, notice), main, h('footer', { class: 'footer' }, seedLine));

  const cancelDialogs = (keepValid = false): void => {
    for (const d of [...dialogs]) {
      if (keepValid && d.stillValid && d.stillValid()) continue;
      dialogs.delete(d);
      d.abort.abort();
    }
  };

  /** What identifies a focusable element across a re-render: its data-focus, else its id. */
  const focusKeyOf = (el: Element | null): string | null => {
    if (!(el instanceof HTMLElement) || !main.contains(el)) return null;
    return el.dataset.focus ? `[data-focus="${CSS.escape(el.dataset.focus)}"]` : el.id ? `#${CSS.escape(el.id)}` : null;
  };

  /** Focus the screen's heading (where every screen starts). */
  const focusHeading = (): void => {
    const heading = main.querySelector<HTMLElement>('[data-autofocus]') ?? main.querySelector<HTMLElement>('h1');
    if (!heading) return;
    if (!heading.hasAttribute('tabindex') && !(heading instanceof HTMLButtonElement)) heading.setAttribute('tabindex', '-1');
    heading.focus({ preventScroll: true });
  };

  /** Put focus back on the element with this key (or the heading) when it was lost to the page body. */
  const restoreFocus = (key: string | null): void => {
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const target = key ? main.querySelector<HTMLElement>(key) : null;
    if (target && !(target as HTMLButtonElement).disabled) target.focus({ preventScroll: true });
    else focusHeading();
  };

  interface ShowOptions {
    /** The screen shows collected rivals: re-render it when another tab changes them. */
    rivals?: boolean;
    /** Re-rendering in place (another tab changed something): keep the scroll position and focus. */
    quiet?: boolean;
    /** A learning screen (Training, How to play). */
    learning?: boolean;
    /** No How to play button in the top bar, and not a place to return to (the run link screen). */
    noHelp?: boolean;
    /** Character select (where leaving a learning screen may lead: leavingTo). */
    select?: boolean;
  }

  /** Drop the parked screen (it will not be shown again): its cleanup runs now. */
  const discardParked = (): void => {
    const p = parked;
    parked = null;
    if (p?.cleanup) p.cleanup();
  };

  const show = (render: (el: HTMLElement) => Cleanup | void, title: string, showSeed = true, so: ShowOptions = {}): void => {
    cancelDialogs(so.quiet);
    // A learning screen opened from a run (or any other) screen: set that screen aside as it is.
    const parking = !!so.learning && !onLearning && current !== null && !parked;
    // Leaving a screen (not re-drawing it in place, nor setting it aside) records its tip as seen (DESIGN.md 9.2).
    if (!so.quiet && !(so.learning && (parking || parked))) tipsSeen();
    // Any other screen replaces the one set aside for good.
    if (!so.learning) discardParked();
    if (parking) {
      const active = document.activeElement;
      parked = {
        main,
        cleanup,
        title: current!.title,
        docTitle: document.title,
        showSeed: current!.showSeed,
        so: current!.so,
        scrollY: window.scrollY,
        focus: active instanceof HTMLElement && main.contains(active) ? active : null,
        run,
        rivalsRefresh,
      };
      cleanup = undefined;
      main.dispatchEvent(new Event(PARK_EVENT));
      const fresh = newMain();
      main.replaceWith(fresh);
      main = fresh;
    }
    onLearning = !!so.learning;
    helpInHeader = !so.learning && !so.noHelp;
    current = { title, showSeed, so: { ...so, quiet: false } };
    const focusKey = so.quiet ? focusKeyOf(document.activeElement) : null;
    const focusInMain = so.quiet && main.contains(document.activeElement);
    if (cleanup) cleanup();
    cleanup = undefined;
    rivalsRefresh = so.rivals ? () => show(render, title, showSeed, { ...so, quiet: true }) : null;
    const scrollY = window.scrollY;
    // What the last screen set moving stops with it (DESIGN.md 10.3).
    motion.clear();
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
    motion.settle(main, motionKey());
    if (!so.quiet) motion.screenIn(main);
    if (so.quiet) {
      window.scrollTo(0, scrollY);
      // Focus was on something now replaced: put it on the same control, or the heading. Focus in an
      // open dialog stays where it is.
      if (focusInMain) restoreFocus(focusKey);
      return;
    }
    window.scrollTo(0, 0);
    // Move focus to the new screen's heading so keyboard and screen reader users start there.
    focusHeading();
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
        if (onLearning) discardParked();
        else if (!onLinkScreen) app.go();
        return;
      case 'none':
        run = null;
        seen = null;
        app.notify('This run was ended in another tab.');
        if (onLearning) discardParked();
        else if (!onLinkScreen) app.showSelect();
        return;
      case 'corrupt':
        run = null;
        seen = loaded.text;
        app.notify(`The run was changed in another tab, and this tab cannot read it. (${loaded.error})`);
        if (onLearning) discardParked();
        else if (!onLinkScreen) app.showSelect();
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

  /** App.go without the arrival flag. */
  const goNow = (): void => {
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
  };

  const app: App = {
    content,
    get run() {
      return run;
    },
    start() {
      window.addEventListener('storage', onStorage);
      // Leaving the page leaves its screen: a tip shown there is seen.
      window.addEventListener('pagehide', tipsSeen);
      window.addEventListener('pageshow', (e) => {
        if (e.persisted) {
          onExternalChange();
          rivalsRefresh?.();
        }
      });
      // A run link pasted into the address of an open game: show it as on a fresh load.
      window.addEventListener('hashchange', (e) => {
        const p = findRunLink(pageHref());
        if (p === null) return;
        // Pasting a link into the address bar of the open game adds a history entry. When it is just
        // the previous address plus the link, leaving the link screen goes back to that entry rather
        // than rewriting this one (which would leave two identical entries, and a Back that seems to
        // do nothing).
        linkEntryOver = withoutRunLink(e.newURL) === e.oldURL ? e.oldURL : null;
        app.showRunLink(p);
      });
      const link = findRunLink(pageHref());
      // Before the save is read (a corrupt one is removed): a browser that played before Stage 5 counts as having played.
      learn.migrate();
      const loaded = store.load();
      // A save of any kind means a run was started here (the Training offer's "never started").
      if (loaded.kind === 'ok' || loaded.kind === 'corrupt') learn.markPlayed();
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
      // A learning screen never acts, and a screen set aside behind one (a drag ending, a timer)
      // must not change the run while it is hidden.
      if (onLearning) return false;
      if (!run || !mayWrite()) return false;
      const r = tryApplyAction(run, action, content);
      if (!r.ok) {
        app.notify(`That did not work: ${r.error}`);
        return false;
      }
      commit(r.state);
      return true;
    },
    get arrivedFromFight() {
      return fromFight;
    },
    go(opts) {
      fromFight = !!opts?.fromFight;
      try {
        goNow();
      } finally {
        fromFight = false;
      }
    },
    showTitle() {
      if (!run) {
        app.showSelect();
        return;
      }
      show((el) => renderTitle(el, app), 'Chainwright', true, { rivals: true });
    },
    motionKey,
    showSelect() {
      show((el) => renderSelect(el, app), 'Choose a character', false, { rivals: true, select: true });
    },
    rivals,
    pageHref,
    submitUrlLimit: opts.submitUrlLimit ?? MAX_SUBMIT_URL_LENGTH,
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
        { rivals: true, noHelp: true },
      );
    },
    leaveRunLink() {
      const back = linkEntryOver;
      linkEntryOver = null;
      if (back !== null && withoutRunLink(pageHref()) === back) historyBack();
      else clearLinkFromUrl();
      onLinkScreen = false;
      app.showTitle();
    },
    newRun(characterId) {
      if (onLearning || !mayWrite()) return;
      const seed = urlSeed ?? randomSeed();
      urlSeed = null;
      // Rivals (DESIGN.md 6.1): those collected in this browser from run links, then the bundled pool.
      // The run stores the opponents it was given, so later changes to either never affect it.
      const collected = rivals.load();
      learn.markPlayed();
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
    async confirm(opts, stillValid) {
      const openedFor = run;
      const returnKey = focusKeyOf(document.activeElement);
      const entry = { abort: new AbortController(), stillValid: stillValid ?? null };
      dialogs.add(entry);
      const ok = await confirmDialog(opts, entry.abort.signal);
      dialogs.delete(entry);
      // The control that opened the dialog may have been re-rendered meanwhile: never leave focus on the page body.
      restoreFocus(returnKey);
      return confirmStillApplies(ok, openedFor, run) && (stillValid ? stillValid() : true);
    },
    showDeck() {
      show((el) => renderArrange(el, app), 'Your deck');
    },
    watchAgain() {
      show((el) => renderCombat(el, app, { review: true }), 'Fight replay');
    },
    notify(text) {
      pendingNotice = text;
      noticeText.textContent = text;
      notice.hidden = false;
    },
    tutorial,
    learn,
    tip(id) {
      const state = learn.tips();
      const entry = tutorial.tips.find((t) => t.id === id);
      if (!entry || state.off || state.seen.includes(id)) return null;
      shownTips.add(id);
      return tipNote(fillText(entry.text, content), {
        onGotIt: () => {
          shownTips.delete(id);
          learn.seeTip(id);
        },
        onTurnOff: () => {
          shownTips.delete(id);
          learn.setTipsOff(true);
        },
        // The button that was focused has gone: start again from the screen's heading.
        onGone: (hadFocus) => {
          if (hadFocus) focusHeading();
        },
      });
    },
    showHowToPlay() {
      app.showLearning((el) => renderHowToPlay(el, app), 'How to play');
    },
    startTraining(lessonId) {
      startTraining(app, lessonId);
    },
    showLearning(render, title) {
      show(render, title, false, { learning: true });
    },
    leavingTo() {
      const p = parked;
      if (p && p.run === run) return p.so.select ? 'select' : p.so.rivals || p.so.noHelp ? 'other' : 'run';
      return run ? 'run' : 'select';
    },
    leaveLearning() {
      const p = parked;
      if (!p || p.run !== run) {
        // Nothing set aside, or the run changed meanwhile (another tab): show the run as it is now.
        discardParked();
        if (run) app.go();
        else app.showSelect();
        return;
      }
      // Show the parked screen again, exactly as it was left.
      parked = null;
      cancelDialogs();
      if (cleanup) cleanup();
      cleanup = p.cleanup;
      main.replaceWith(p.main);
      main = p.main;
      // Tips turned off meanwhile (How to play): the screen's tip goes too, as "Turn off tips" would.
      if (learn.tips().off) {
        for (const tip of main.querySelectorAll('.tip')) tip.remove();
        shownTips.clear();
      }
      onLearning = false;
      helpInHeader = !p.so.noHelp;
      current = { title: p.title, showSeed: p.showSeed, so: p.so };
      rivalsRefresh = p.rivalsRefresh;
      document.title = p.docTitle;
      if (pendingNotice) {
        noticeText.textContent = pendingNotice;
        notice.hidden = false;
        pendingNotice = null;
      } else {
        notice.hidden = true;
      }
      updateSeedLine(p.showSeed);
      main.dispatchEvent(new Event(UNPARK_EVENT));
      window.scrollTo(0, p.scrollY);
      if (p.focus && p.focus.isConnected && !(p.focus as HTMLButtonElement).disabled) p.focus.focus({ preventScroll: true });
      else focusHeading();
      // Screens that list collected rivals or the Training offer may be out of date: redraw them in place.
      if (p.so.rivals) rivalsRefresh?.();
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
          // DESIGN.md 9.3: How to play from the top bar of every screen (not from Training or How to play themselves).
          helpInHeader
            ? h('button', { class: 'btn btn--ghost btn--small topbar__help', text: 'How to play', attrs: { type: 'button', 'data-focus': 'help' }, on: { click: () => app.showHowToPlay() } })
            : null,
        ),
        middle ? h('div', { class: 'topbar__mid' }, middle) : null,
        right ? h('div', { class: 'topbar__right' }, right) : null,
      );
    },
  };
  return app;
}

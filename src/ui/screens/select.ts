// Character select: every character, their identity, and a look at their card pools.

import { floorCount } from '../../run';
import type { CharacterDef, CharacterId } from '../../sim';
import type { App } from '../app';
import { fullCard } from '../cards';
import { characterArt } from '../art';
import { h } from '../dom';
import { offerTraining } from '../learnStore';
import { fillText } from '../../tutorial';
import { climbWords } from '../runView';
import { rivalsButton } from './rivalsPanel';

export function renderSelect(root: HTMLElement, app: App): void {
  root.classList.add('screen--select');
  const content = app.content;
  const characters = content.characters;
  const neutral = content.cards.filter((c) => c.owner === 'neutral');

  const poolSection = h('section', { class: 'panel pool', attrs: { id: 'pool', 'aria-label': 'Card pool' } });
  poolSection.hidden = true;
  let openId: CharacterId | null = null;
  const toggles = new Map<CharacterId, HTMLButtonElement>();

  const showPool = (c: CharacterDef): void => {
    if (openId === c.id) {
      openId = null;
      poolSection.hidden = true;
    } else {
      openId = c.id;
      poolSection.hidden = false;
      renderPool(c);
    }
    for (const [id, b] of toggles) {
      b.setAttribute('aria-expanded', String(id === openId));
      b.textContent = id === openId ? 'Hide cards' : `See ${content.characterById.get(id)!.name}'s cards`;
    }
  };

  const renderPool = (c: CharacterDef): void => {
    const own = content.cards.filter((card) => card.owner === c.id);
    const neutralGrid = h('div', { class: 'pool__grid', attrs: { id: 'neutral-grid' } }, ...neutral.map((card) => fullCard(card, { size: 'small' })));
    neutralGrid.hidden = true;
    const neutralToggle = h('button', {
      class: 'btn btn--ghost',
      text: `Show the ${neutral.length} neutral cards`,
      attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'neutral-grid' },
      on: {
        click: () => {
          neutralGrid.hidden = !neutralGrid.hidden;
          neutralToggle.setAttribute('aria-expanded', String(!neutralGrid.hidden));
          neutralToggle.textContent = neutralGrid.hidden ? `Show the ${neutral.length} neutral cards` : 'Hide the neutral cards';
        },
      },
    });
    poolSection.replaceChildren(
      h('div', { class: 'pool__head' }, h('h2', { class: 'section-title', text: `${c.name}'s cards` }), h('span', { class: 'muted', text: `${own.length} cards` })),
      h('div', { class: 'pool__grid' }, ...own.map((card) => fullCard(card, { size: 'small' }))),
      h(
        'div',
        { class: 'pool__note' },
        h('p', { text: `Drafts also offer ${neutral.length} neutral cards that every character shares: basics, energy and setups.` }),
        neutralToggle,
      ),
      neutralGrid,
    );
  };

  const cards = characters.map((c) => {
    const toggle = h('button', {
      class: 'btn btn--ghost',
      text: `See ${c.name}'s cards`,
      attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'pool' },
      on: { click: () => showPool(c) },
    });
    toggles.set(c.id, toggle);
    return h(
      'article',
      { class: `panel char char--${c.id}`, attrs: { 'aria-labelledby': `char-${c.id}` } },
      characterArt(c.id, 'char__portrait'),
      h('h2', { class: 'char__name', attrs: { id: `char-${c.id}` } }, c.name, ' ', h('span', { class: 'char__title', text: c.title })),
      h('p', { class: 'char__identity', text: c.identity }),
      h('p', { class: 'char__stats muted', text: `${c.startingHealth} health · ${content.cards.filter((card) => card.owner === c.id).length} cards of their own` }),
      h(
        'div',
        { class: 'char__actions' },
        h('button', {
          class: 'btn btn--primary',
          text: `Play as ${c.name}`,
          attrs: { type: 'button' },
          on: { click: () => app.newRun(c.id) },
        }),
        toggle,
      ),
    );
  });

  // Reached from the title's New run: the saved run stays until a character is chosen.
  const saved = app.run && app.run.phase !== 'over' ? app.run : null;
  const back = saved
    ? h('button', { class: 'btn', text: 'Back to my saved run', attrs: { type: 'button' }, on: { click: () => app.showTitle() } })
    : null;

  // DESIGN.md 9.1, "The offer": above the characters, only for a new player. Never a gate.
  const progress = app.learn.training();
  const lessonIds = app.tutorial.lessons.map((l) => l.id);
  let offer: HTMLElement | '' = '';
  if (offerTraining({ savedRun: app.run !== null, playedBefore: app.learn.playedBefore(), progress, lessonIds })) {
    const nextLesson = lessonIds.find((id) => !progress.finished.includes(id));
    const started = progress.finished.length > 0;
    const panel = h(
      'section',
      { class: 'panel offer', attrs: { 'aria-labelledby': 'offer-title' } },
      h('h2', { class: 'section-title', text: fillText(app.tutorial.offer.title, app.content), attrs: { id: 'offer-title' } }),
      h('p', { class: 'offer__text', text: fillText(app.tutorial.offer.text, app.content) }),
      h(
        'div',
        { class: 'offer__actions' },
        h('button', {
          class: 'btn btn--primary',
          text: started ? 'Continue Training' : 'Start Training',
          attrs: { type: 'button' },
          on: { click: () => app.startTraining(nextLesson) },
        }),
        h('button', {
          class: 'btn',
          text: 'Skip Training',
          attrs: { type: 'button' },
          on: {
            click: () => {
              app.learn.dismissOffer();
              panel.remove();
              // The button pressed has gone: go on to the first character.
              root.querySelector<HTMLElement>('.char .btn--primary')?.focus();
            },
          },
        }),
      ),
    );
    offer = panel;
  }

  root.append(
    app.header('Choose a character', null, h('div', { class: 'topbar__buttons' }, rivalsButton(app), back)),
    offer,
    h(
      'p',
      { class: 'lede' },
      `Draft six cards, put them in order, then ${climbWords(floorCount(content))} Your deck fights on its own and cards always play in the order you set, so the game is building a chain that works. Health carries from fight to fight, and one loss ends the run.`,
    ),
    saved ? h('p', { class: 'warnline', text: 'Choosing a character starts a new run and replaces your saved one.' }) : '',
    h('div', { class: 'chars' }, ...cards),
    poolSection,
  );
}

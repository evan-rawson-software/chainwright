// Entry point: mount the app on the bundled content, saving the run and collected rivals in localStorage.
import './ui/style.css';
import { defaultContent } from './sim';
import { createApp } from './ui/app';
import { createRivalStore } from './ui/rivalStore';
import { browserStorage, createRunStore } from './ui/storage';

const root = document.querySelector<HTMLElement>('#app');
if (root) {
  createApp(root, {
    content: defaultContent,
    store: createRunStore(browserStorage, defaultContent),
    rivals: createRivalStore(browserStorage, defaultContent),
    search: location.search,
  }).start();
}

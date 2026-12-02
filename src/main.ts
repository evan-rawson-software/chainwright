// Entry point: mount the app on the bundled content, saving the run in localStorage.
import './ui/style.css';
import { defaultContent } from './sim';
import { createApp } from './ui/app';
import { browserStorage, createRunStore } from './ui/storage';

const root = document.querySelector<HTMLElement>('#app');
if (root) {
  createApp(root, {
    content: defaultContent,
    store: createRunStore(browserStorage, defaultContent),
    search: location.search,
  }).start();
}

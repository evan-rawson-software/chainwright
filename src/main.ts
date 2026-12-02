// Entry point: mount the app.
import './ui/style.css';
import { createApp } from './ui/app';

const root = document.querySelector<HTMLElement>('#app');
if (root) createApp(root).showSelect();

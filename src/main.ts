import './style.css';
import { initRoutes } from './router';
import { playLoadingScreen } from './loading-screen';
import { initScrollType } from './scroll';
import { mountTrophy, TROPHY_NAMES } from './trophy';
import type { TrophyName } from './trophies';

const DEFAULT_TROPHY: TrophyName = 'petal';
const asked = new URLSearchParams(location.search).get('trophy');
const initial = TROPHY_NAMES.find((name) => name === asked) ?? DEFAULT_TROPHY;

const trophy = mountTrophy(document.getElementById('trophy-mount')!, initial);
const hero = initScrollType();
const stops = [initRoutes(), hero.stop, trophy.dispose];
// The trophy starts rising as the loader fades.
playLoadingScreen(document.querySelector<HTMLElement>('.lockup')!, hero.reveal).then(() => {
  // The poros (and their model) load after the intro, so they don't hold up the first screen.
  import('./poros').then(({ mountPoros }) => stops.push(mountPoros()));
});

import.meta.hot?.dispose(() => stops.forEach((stop) => stop()));

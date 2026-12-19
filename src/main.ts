import './style.css';
import { initRoutes } from './router';
import { playIntro } from './intro';
import { initScrollType } from './scroll';
import { initSmoothScroll } from './smooth';
import { mountTrophy, TROPHY_NAMES } from './trophy';
import type { TrophyName } from './trophies';

const DEFAULT_TROPHY: TrophyName = 'petal';
const asked = new URLSearchParams(location.search).get('trophy');
const initial = TROPHY_NAMES.find((name) => name === asked) ?? DEFAULT_TROPHY;

const stopSmooth = initSmoothScroll();
const trophy = mountTrophy(document.getElementById('trophy-mount')!, initial);
const hero = initScrollType();
const stops = [stopSmooth, initRoutes(), hero.stop, trophy.dispose];
playIntro(document.querySelector<HTMLElement>('.lockup')!).then(() => {
  hero.reveal();
  // The poros (and their model) load after the intro, so they don't hold up the first screen.
  import('./poros').then(({ mountPoros }) => stops.push(mountPoros()));
});

import.meta.hot?.dispose(() => stops.forEach((stop) => stop()));

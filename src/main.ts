import './style.css';
import { initRoutes } from './router';
import { playLoadingScreen } from './loading-screen';
import { initScrollType } from './scroll';
import { initBand } from './band';
import { sparks } from './pixelfx';
import { mountTrophy, TROPHY_NAMES } from './trophy';
import type { TrophyName } from './trophies';
import { inject } from '@vercel/analytics';
inject();

const DEFAULT_TROPHY: TrophyName = 'petal';
const asked = new URLSearchParams(location.search).get('trophy');
const initial = TROPHY_NAMES.find((name) => name === asked) ?? DEFAULT_TROPHY;

const trophy = mountTrophy(document.getElementById('trophy-mount')!, initial);
const hero = initScrollType();
const stops = [initRoutes(), hero.stop, trophy.dispose, initBand()];
// Every click or tap anywhere pops a few blue and white pixel sparks (pixelfx.ts).
const onPoint = (e: PointerEvent) => { if (e.isPrimary && e.button === 0) sparks(e.clientX, e.clientY); };
addEventListener('pointerdown', onPoint);
stops.push(() => removeEventListener('pointerdown', onPoint));
// The trophy starts rising as the loader fades.
playLoadingScreen(document.querySelector<HTMLElement>('.lockup')!, hero.reveal).then(() => {
  // The poros (and their model) load after the intro, so they don't hold up the first screen.
  import('./poros').then(({ mountPoros }) => stops.push(mountPoros()));
});

import.meta.hot?.dispose(() => stops.forEach((stop) => stop()));

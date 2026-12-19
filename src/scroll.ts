// Lays out the hero: the name fits the width, the trophy rises after the intro and burns away on scroll.
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const range = (p: number, a: number, b: number) => clamp((p - a) / (b - a));
const ease = (t: number) => t * t * (3 - 2 * t);

// Read by the trophy every frame. top and cx are in px from the stage's top left; side means the desktop layout.
export const hero = { top: 0, cx: 0, side: false, reveal: 0, burn: 0 };

// Seconds for the trophy to rise out of the fire once the intro starts fading.
const REVEAL_SECONDS = 0.9;

// Desktop (this wide and up): the name sits in a left column and the whole trophy stands on the right.
// Narrower screens keep the name across the full width with the trophy below it.
const SIDE_MIN = 900;
const SIDE_NAME = 0.5; // share of the screen width the name's column takes on desktop
const STACK_SECONDS = 0.7; // how long the one-line name takes to split into its stacked form after the intro
// The details (.meta): stacked one item per line under the name, below a chrome rule, sized so the longest line
// spans the name's width.
const META_FILL = 1; // share of the name's width the longest line fills: lower it to make the details smaller
const META_MAX = 80; // px: the details never get bigger than this
const META_IN = [0.85, 1.25]; // desktop: seconds after the intro fades when the details fade in (once LE has landed)

// Where the name sits. On desktop it is one line during the intro (stacked = false), which lands across the
// left column at the top of where the stacked name will be; then it splits into THOMAS over ◆ LE (stacked = true).
// Shared with the intro so it lands exactly there.
export function nameLayout(stacked: boolean): { x: number; y: number; scale: number; side: boolean } {
  const vw = document.documentElement.clientWidth;
  const vh = innerHeight;
  const lockup = document.querySelector<HTMLElement>('.lockup')!;
  const meta = document.querySelector<HTMLElement>('.meta')!;
  const side = vw >= SIDE_MIN;
  if (!side) {
    lockup.classList.remove('stacked');
    return { x: 24, y: 76, scale: (vw - 48) / lockup.offsetWidth, side };
  }
  const column = vw * SIDE_NAME - 24;
  // The stacked name: as big as the column allows, unless it and the details would run off the bottom.
  lockup.classList.add('stacked');
  const room = vh - 76 - 24 - 8 - meta.offsetHeight;
  const big = Math.min(column / lockup.offsetWidth, room / lockup.offsetHeight);
  const y = Math.max(76, (vh - (lockup.offsetHeight * big + 8 + meta.offsetHeight)) / 2);
  if (stacked) return { x: 24, y, scale: big, side };
  lockup.classList.remove('stacked');
  return { x: 24, y, scale: column / lockup.offsetWidth, side };
}

export function initScrollType(): { stop: () => void; reveal: () => void } {
  const intro = document.querySelector<HTMLElement>('.intro')!;
  const stage = intro.querySelector<HTMLElement>('.stage')!;
  const lockup = intro.querySelector<HTMLElement>('.lockup')!;
  const meta = intro.querySelector<HTMLElement>('.meta')!;
  const headings = [...document.querySelectorAll<HTMLElement>('.kinetic')];
  headings.forEach((el) => el.classList.add('reveal')); // hidden until revealed only when this script runs
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let revealStart = Infinity;
  let metaFor = -1; // the name width the details were last sized for

  const update = () => {
    frame = 0;
    const vw = document.documentElement.clientWidth;
    const vh = stage.clientHeight;
    // The details span the name's width (set before the name: their height changes how big it can be).
    const nameW = vw >= SIDE_MIN ? vw * SIDE_NAME - 24 : vw - 48;
    stage.style.setProperty('--meta-right', `${vw - 24 - nameW}px`);
    if (nameW !== metaFor) {
      // Measure the longest line at 100px, then scale it to span META_FILL of the name's width.
      metaFor = nameW;
      meta.style.fontSize = '100px';
      const longest = Math.max(...[...meta.children].map((el) => el.getBoundingClientRect().width));
      meta.style.fontSize = `${Math.min(META_MAX, (nameW * META_FILL * 100) / longest)}px`;
    }
    const { x, y: top, scale: fit, side } = nameLayout(revealStart < Infinity);
    lockup.style.transform = `translate3d(${x}px, ${top}px, 0) scale(${fit})`;
    const nameH = lockup.offsetHeight * fit;
    const metaTop = top + nameH + 8;
    const t = still.matches && revealStart < Infinity ? Infinity : (performance.now() - revealStart) / 1000;
    const r = clamp(t / REVEAL_SECONDS);
    stage.style.setProperty('--meta-top', `${metaTop}px`);
    const metaShown = side ? range(t, META_IN[0], META_IN[1]) : range(r, 0.3, 0.8);
    stage.style.setProperty('--meta', String(metaShown));
    if (metaShown > 0) meta.classList.add('shine'); // experiment: the see-through sweep on the details (style.css)

    // The trophy rises behind the lower half of the name; on narrow screens it starts below the details.
    hero.side = side;
    hero.cx = side ? (24 + nameW + vw) / 2 : vw / 2;
    hero.top = side ? 84 : vw < 700 ? metaTop + meta.offsetHeight + 16 : top + nameH * 0.5;
    hero.reveal = ease(r);
    hero.burn = clamp(-intro.getBoundingClientRect().top / (vh * 0.65));

    // Titles cut in once they're well into view, and reset once they're back below the screen so they play again.
    for (const el of headings) {
      const y = el.getBoundingClientRect().top;
      if (y < innerHeight * 0.8) el.classList.add('is-in');
      else if (y > innerHeight) el.classList.remove('is-in');
    }
    if (t > 0 && t < Math.max(REVEAL_SECONDS, META_IN[1])) queue();
  };

  const queue = () => { frame ||= requestAnimationFrame(update); };
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);
  still.addEventListener('change', queue);
  document.fonts.ready.then(() => { metaFor = -1; queue(); }); // re-measure the details in the real font
  update();

  return {
    reveal: () => {
      // FLIP: note where each piece of the name is, stack it, then glide the pieces from the old spots to the new.
      const pieces = [...lockup.children] as (HTMLElement | SVGElement)[];
      const before = pieces.map((el) => el.getBoundingClientRect());
      revealStart = performance.now();
      update();
      if (!hero.side || still.matches) return;
      const scale = lockup.getBoundingClientRect().width / lockup.offsetWidth;
      // Match centres, not top left corners: the two layouts use different line-heights, but the letters sit at
      // the same spot relative to their box's centre in both, so this keeps each piece exactly where it was.
      pieces.forEach((el, i) => {
        const a = before[i], b = el.getBoundingClientRect();
        const dx = (a.left + a.width / 2 - (b.left + b.width / 2)) / scale;
        const dy = (a.top + a.height / 2 - (b.top + b.height / 2)) / scale;
        el.style.transformOrigin = '50% 50%';
        el.style.transition = 'none';
        el.style.transform = `translate(${dx}px, ${dy}px) scale(${a.width / b.width})`;
      });
      lockup.getBoundingClientRect(); // apply the starting spots before the transition begins
      pieces.forEach((el, i) => {
        el.style.transition = `transform ${STACK_SECONDS}s cubic-bezier(.7, 0, .2, 1) ${0.25 + i * 0.06}s`;
        el.style.transform = '';
        el.addEventListener('transitionend', () => { el.style.transition = ''; }, { once: true });
      });
    },
    stop: () => {
      cancelAnimationFrame(frame);
      removeEventListener('scroll', queue);
      removeEventListener('resize', queue);
      still.removeEventListener('change', queue);
      headings.forEach((el) => el.classList.remove('reveal', 'is-in'));
    },
  };
}

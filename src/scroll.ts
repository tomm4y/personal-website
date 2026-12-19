// Lays out the hero: the name fits the width, the trophy rises after the intro and burns away on scroll.
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const range = (p: number, a: number, b: number) => clamp((p - a) / (b - a));
const ease = (t: number) => t * t * (3 - 2 * t);

// Read by the trophy every frame. top is in px from the top of the stage.
export const hero = { top: 0, reveal: 0, burn: 0 };

// Seconds for the trophy to rise out of the fire once the intro ends.
const REVEAL_SECONDS = 1.4;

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

  const update = () => {
    frame = 0;
    const vw = document.documentElement.clientWidth;
    const vh = stage.clientHeight;
    const top = 76;
    const fit = (vw - 48) / lockup.offsetWidth;
    lockup.style.transform = `translate3d(24px, ${top}px, 0) scale(${fit})`;

    const nameH = lockup.offsetHeight * fit;
    const metaTop = top + nameH + 8;
    const r = still.matches && revealStart < Infinity ? 1 : clamp((performance.now() - revealStart) / (REVEAL_SECONDS * 1000));
    stage.style.setProperty('--meta-top', `${metaTop}px`);
    stage.style.setProperty('--meta', String(range(r, 0.3, 0.8)));

    // The trophy rises behind the lower half of the name; on narrow screens it starts below the details.
    hero.top = vw < 700 ? metaTop + meta.offsetHeight + 16 : top + nameH * 0.5;
    hero.reveal = ease(r);
    hero.burn = clamp(-intro.getBoundingClientRect().top / (vh * 0.65));

    // Titles cut in once they're well into view, and reset once they're back below the screen so they play again.
    for (const el of headings) {
      const y = el.getBoundingClientRect().top;
      if (y < innerHeight * 0.8) el.classList.add('is-in');
      else if (y > innerHeight) el.classList.remove('is-in');
    }
    if (r > 0 && r < 1) queue();
  };

  const queue = () => { frame ||= requestAnimationFrame(update); };
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);
  still.addEventListener('change', queue);
  document.fonts.ready.then(queue);
  update();

  return {
    reveal: () => {
      revealStart = performance.now();
      queue();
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

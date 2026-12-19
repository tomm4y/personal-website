import Lenis from 'lenis';
import 'lenis/dist/lenis.css';

// Smooth, eased scrolling on top of the browser's own scroll, so scroll events and positions still work as usual.
// Off for reduced motion. Change lerp for the feel: lower is smoother and floatier, higher is snappier.
let lenis: Lenis | null = null;

export function initSmoothScroll(): () => void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  lenis = new Lenis({ lerp: 0.1, wheelMultiplier: 1, anchors: false });
  let frame = requestAnimationFrame(function raf(time) {
    lenis?.raf(time);
    frame = requestAnimationFrame(raf);
  });
  return () => {
    cancelAnimationFrame(frame);
    lenis?.destroy();
    lenis = null;
  };
}

// Scrolls to an element or the top, smoothly when Lenis is running.
export function smoothScrollTo(target: HTMLElement | number, smooth: boolean): void {
  if (lenis) {
    lenis.scrollTo(target, { offset: typeof target === 'number' ? 0 : -64, immediate: !smooth, force: true });
  } else if (typeof target === 'number') {
    scrollTo({ top: target, behavior: smooth ? 'smooth' : 'auto' });
  } else {
    target.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
  }
}

// Holds the page still (during the intro) and lets it go again.
export function lockScroll(locked: boolean): void {
  if (locked) lenis?.stop();
  else lenis?.start();
}

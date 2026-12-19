// The band's music video clip plays only while it's on screen (it starts loading just before). With reduced motion
// it stays on its still poster frame.
export function initBand(): () => void {
  const video = document.querySelector<HTMLVideoElement>('.band-video');
  if (!video) return () => {};
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const watch = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting && !still.matches) video.play().catch(() => {});
    else video.pause();
  }, { rootMargin: '200px 0px' });
  watch.observe(video);
  return () => {
    watch.disconnect();
    video.pause();
  };
}

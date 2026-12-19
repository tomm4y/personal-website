// Native scrolling; sections keep clear of the header with scroll-margin-top in the CSS.
function smoothScrollTo(target: HTMLElement | number, smooth: boolean): void {
  const behavior = smooth ? 'smooth' : 'auto';
  if (typeof target === 'number') scrollTo({ top: target, behavior });
  else target.scrollIntoView({ behavior });
}

const ROUTES: Record<string, string> = { '/about': 'about', '/experience': 'experience', '/projects': 'projects', '/contact': 'contact' };

export function initRoutes(): () => void {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const go = (path: string, smooth: boolean) => {
    const ease = smooth && !still.matches;
    const el = ROUTES[path] ? document.getElementById(ROUTES[path]) : null;
    if (el) smoothScrollTo(el, ease);
    else if (path === '/') smoothScrollTo(0, ease);
  };
  // The back-to-top arrow shows on every page but /.
  const toTop = document.querySelector<HTMLElement>('.to-top');
  const sync = () => toTop?.classList.toggle('show', location.pathname !== '/');
  const replace = (path: string) => {
    if (location.pathname !== path) history.replaceState(null, '', path + location.search);
    sync();
  };

  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element).closest?.('a');
    if (!a || a.origin !== location.origin || !(a.pathname in ROUTES || a.pathname === '/')) return;
    e.preventDefault();
    if (a.pathname !== location.pathname) history.pushState(null, '', a.pathname + location.search);
    sync();
    go(a.pathname, true);
  };
  const onPop = () => { sync(); go(location.pathname, true); };
  document.addEventListener('click', onClick);
  addEventListener('popstate', onPop);

  // Old /#about links still work and get tidied up.
  const legacy = `/${location.hash.slice(1)}`;
  if (legacy in ROUTES) history.replaceState(null, '', legacy + location.search);
  sync();
  if (location.pathname in ROUTES) document.fonts.ready.then(() => go(location.pathname, false));

  // Keep the address in step with the section in the middle of the screen.
  const ids = Object.entries(ROUTES);
  const spy = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const path = ids.find(([, id]) => id === entry.target.id)![0];
      if (entry.isIntersecting) replace(path);
      else if (path === ids[0][0] && entry.boundingClientRect.top > 0) replace('/');
    }
  }, { rootMargin: '-45% 0px -54% 0px' });
  ids.forEach(([, id]) => spy.observe(document.getElementById(id)!));

  return () => {
    document.removeEventListener('click', onClick);
    removeEventListener('popstate', onPop);
    spy.disconnect();
  };
}

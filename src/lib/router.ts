import { useCallback, useEffect, useState } from 'react';

export function usePathname(): [string, (to: string, replace?: boolean) => void] {
  const [pathname, setPathname] = useState<string>(() => window.location.pathname || '/');

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((to: string, replace = false) => {
    if (to === window.location.pathname) return;
    if (replace) {
      window.history.replaceState({}, '', to);
    } else {
      window.history.pushState({}, '', to);
    }
    setPathname(to);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return [pathname, navigate];
}

export function matchCitizenComplaintRoute(pathname: string): string | null {
  const match = pathname.match(/^\/citizen\/complaints\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : null;
}

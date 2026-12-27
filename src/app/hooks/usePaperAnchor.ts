import { useCallback, type MouseEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';

// Shared buttons also appear on the home page, other services and in the
// editor. Only public paper pages use the deferred hash alignment here.
export function usePaperSection() {
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();
  const follow = useCallback((hash: string) => {
    navigate({ pathname, search, hash }, { state });
  }, [navigate, pathname, search, state]);
  return /^\/(?:online-schools|consult|reels)\/?$/.test(pathname) ? follow : null;
}

// Render just the fragment in SSR. Canonical slashes and campaign parameters
// are available only in the browser. Preserve both when the visitor clicks.
export function usePaperAnchor() {
  const follow = usePaperSection();
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    follow?.(event.currentTarget.hash);
  };
}

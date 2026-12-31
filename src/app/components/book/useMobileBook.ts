import { useSyncExternalStore } from 'react';

const query = '(max-width: 740px)';

function subscribe(notify: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}

const read = () => window.matchMedia(query).matches;
const initial = () => false;

// Keep the pre-rendered chapter for hydration. Subsequent mounts, including
// deferred cases, can use the actual viewport straight away.
export function useMobileBook() {
  return useSyncExternalStore(subscribe, read, initial);
}

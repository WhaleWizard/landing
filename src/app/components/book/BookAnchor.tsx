import type { ComponentPropsWithoutRef } from 'react';
import { useLinkClickHandler, useLocation } from 'react-router';

// Native hash entries share the default history key. Give each click its own
// router entry so scroll restoration can't undo the jump. Keep the original
// fragment in HTML for deep links before hydration and preserve attribution.
export function BookAnchor({ href, onClick, ...props }: ComponentPropsWithoutRef<'a'> & { href: string }) {
  const { pathname, search } = useLocation();
  const follow = useLinkClickHandler({ pathname, search, hash: href });
  return <a {...props} href={href} onClick={event => {
    onClick?.(event);
    if (!event.defaultPrevented) follow(event);
  }} />;
}

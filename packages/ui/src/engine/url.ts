/**
 * Rewrites the current URL in place without fighting the Next.js App Router.
 *
 * Next patches history.replaceState. A state object carrying its `__NA` marker is passed straight through and
 * the router's own canonical URL is NOT updated, so the next router render writes the old URL back (that is how
 * `?q=` used to reappear). A state without the marker makes Next sync its canonical URL to the new one. So the
 * custom part of history.state is kept, the router markers are dropped (Next re-adds them), and the URL is built
 * from location.href so the query and hash survive.
 */
export function replaceUrl(mutate: (url: URL) => void) {
  try {
    const url = new URL(location.href);
    mutate(url);
    if (url.href === location.href) return;
    const state: Record<string, unknown> = { ...((history.state as Record<string, unknown> | null) ?? {}) };
    delete state.__NA;
    delete state._N;
    history.replaceState(state, "", url.href);
  } catch {}
}

/** Drops the landing hand-off parameter (?q=) from the URL, keeping everything else. */
export function dropPromptParam() {
  replaceUrl((url) => url.searchParams.delete("q"));
}

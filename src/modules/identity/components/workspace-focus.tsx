"use client";

import { useEffect } from "react";

/** Focus only the resolved workspace after an ordinary in-workspace link activation. */
export function WorkspaceFocus({ prefix }: { prefix: "/account" | "/admin" }) {
  useEffect(() => {
    let destination: string | undefined;
    let frame = 0;
    const track = (event: MouseEvent) => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const url = new URL(link.href);
      destination =
        url.origin === location.origin && url.pathname !== location.pathname && !url.hash &&
        (url.pathname === prefix || url.pathname.startsWith(`${prefix}/`))
          ? url.pathname
          : undefined;
    };
    const resolve = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!destination || location.pathname !== destination) return;
        // Cache Components can retain a hidden copy of a workspace after navigation.
        const main = Array.from(document.querySelectorAll<HTMLElement>("main[data-workspace-path]")).find(
          (candidate) => candidate.dataset.workspacePath === destination &&
            candidate.dataset.motionReady === "true" && candidate.getClientRects().length > 0,
        );
        if (!main) return;
        destination = undefined;
        if (!main.contains(document.activeElement)) main.focus({ preventScroll: true });
      });
    };
    const clear = () => { destination = undefined; };
    document.addEventListener("click", track, true);
    window.addEventListener("shopthie:page-hydrated", resolve);
    window.addEventListener("popstate", clear);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("click", track, true);
      window.removeEventListener("shopthie:page-hydrated", resolve);
      window.removeEventListener("popstate", clear);
    };
  }, [prefix]);
  return null;
}

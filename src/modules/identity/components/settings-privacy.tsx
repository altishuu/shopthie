"use client";

import { useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { watchSession } from "../session-events";

// Preserve unsaved edits on a same-user tab switch. A different account, a
// failed verification or a history snapshot must go through a fresh page read.
export function SettingsPrivacy({
  checkAction,
  verifyOnMount = false,
  children,
}: {
  checkAction: () => Promise<boolean>;
  verifyOnMount?: boolean;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const verify = useEffectEvent(checkAction);
  const [left, setLeft] = useState(false);
  useLayoutEffect(() => {
    const target = panel.current;
    if (!target) return;
    let generation = 0;
    const recheck = async () => {
      const current = ++generation;
      target.hidden = true;
      if (document.hidden) return;
      let same = false;
      try {
        same = await verify();
      } catch {
        // The authenticated request, not retained client state, decides access.
      }
      if (generation !== current) return;
      if (same) target.hidden = false;
      else location.reload();
    };
    const leave = () => {
      generation++;
      flushSync(() => setLeft(true));
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload();
    };

    // Back can restore a cached RSC tree without a document pageshow. Work
    // permissions can change without a session change, so renew on activation.
    if (verifyOnMount) {
      target.hidden = true;
      queueMicrotask(() => {
        if (!generation) void recheck();
      });
    }
    const stop = watchSession(recheck);
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", restore);
    return () => {
      generation++;

      stop();
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", restore);
    };
  }, [verifyOnMount]);
  return <div ref={panel}>{!left && children}</div>;
}

export function SettingsHistory() {
  useLayoutEffect(() => {
    // Keep this listener attached across renders. A pathname-dependent effect
    // can detach during the traversal before the browser reaches our listener.
    let pathname = location.pathname;
    const remember = () => {
      pathname = location.pathname;
    };
    const restore = () => {
      // Next can reuse a private RSC payload on Back even with no-store.
      if (
        location.pathname === pathname ||
        !/^\/account(?:\/(?:profile|addresses|security|wishlist))?$/.test(location.pathname)
      )
        return;
      document.documentElement.dataset.settingsRestoring = "true";
      location.reload();
    };
    window.addEventListener("popstate", restore, true);
    window.addEventListener("shopthie:page-hydrated", remember);
    return () => {
      window.removeEventListener("popstate", restore, true);
      window.removeEventListener("shopthie:page-hydrated", remember);
    };
  }, []);
  return null;
}

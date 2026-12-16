"use client";

import { useEffect } from "react";

export function StaffWorkspaceFocus() {
  useEffect(() => {
    const main = document.querySelector<HTMLElement>('main[data-workspace-path="/staff"]');
    if (main && !main.contains(document.activeElement)) main.focus({ preventScroll: true });
  }, []);
  return null;
}

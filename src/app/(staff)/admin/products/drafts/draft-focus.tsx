"use client";

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";

const DraftFocus = createContext<((screen: string, heading: HTMLHeadingElement) => void) | null>(
  null,
);

export function DraftFocusScope({ children }: { children: ReactNode }) {
  const previous = useRef<string | null>(null);
  const commit = useCallback((screen: string, heading: HTMLHeadingElement) => {
    const changed = previous.current !== null && previous.current !== screen;
    previous.current = screen;
    // Initial entry follows the shell's focus behavior. Only a resolved replacement
    // draft screen takes focus, not a loading state or a same-screen refresh.
    if (changed) heading.focus();
  }, []);
  return <DraftFocus value={commit}>{children}</DraftFocus>;
}

export function DraftScreenHeading({
  screen,
  id,
  children,
}: {
  screen: string;
  id?: string;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const commit = useContext(DraftFocus);
  useLayoutEffect(() => {
    if (heading.current) commit?.(screen, heading.current);
  }, [commit, screen]);
  return (
    <h2 id={id} tabIndex={-1} ref={heading}>
      {children}
    </h2>
  );
}

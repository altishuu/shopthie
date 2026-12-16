"use client";

import { LogOut } from "lucide-react";
import { useFormStatus } from "react-dom";

export function SignOutButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-live="polite">
      <LogOut size={16} aria-hidden="true" />
      {pending ? "Signing out…" : "Sign out"}
    </button>
  );
}

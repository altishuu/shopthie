import type { ReactNode } from "react";
import { WorkspaceFocus } from "@/modules/identity/components/workspace-focus";
import { SettingsHistory } from "@/modules/identity/components/settings-privacy";
import "@/app/workspaces.css";
import "./settings.css";

export default function AccountLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SettingsHistory />
      <WorkspaceFocus prefix="/account" />
      {children}
    </>
  );
}

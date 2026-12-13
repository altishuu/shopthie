import type { ReactNode } from "react";
import { WorkspaceFocus } from "@/modules/identity/components/workspace-focus";
import "@/app/workspaces.css";

export default function AccountLayout({ children }: { children: ReactNode }) {
  return <><WorkspaceFocus prefix="/account" />{children}</>;
}

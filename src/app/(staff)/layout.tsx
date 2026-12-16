import type { ReactNode } from "react";
import { WorkspaceFocus } from "@/modules/identity/components/workspace-focus";
import "@/app/workspaces.css";
import "./operations.css";

export default function StaffLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <WorkspaceFocus prefix="/admin" />
      {children}
    </>
  );
}

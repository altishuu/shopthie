import type { ReactNode } from "react";
import { DraftFocusScope } from "./draft-focus";

export default function ProductDraftsLayout({ children }: { children: ReactNode }) {
  return <DraftFocusScope>{children}</DraftFocusScope>;
}

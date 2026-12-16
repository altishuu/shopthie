import type { ReactNode } from "react";
import Link from "next/link";
import { logoutAction } from "@/modules/identity/actions";
import { IdentityShell, WorkspaceNavigation } from "@/modules/identity/components/identity-shell";

function StaffUtilities() {
  return (
    <nav className="workspace-utilities" aria-label="Staff utilities">
      <Link href="/account" prefetch={false}>
        Account
      </Link>
      <Link href="/account/security" prefetch={false}>
        Account security
      </Link>
      <form action={logoutAction}>
        <button className="identity-button" type="submit">
          Sign out
        </button>
      </form>
    </nav>
  );
}

export function StaffWorkspace({ path, children }: { path: "/staff"; children: ReactNode }) {
  return (
    <IdentityShell
      workspace={{
        kind: "staff",
        path,
        utilities: <StaffUtilities />,
        sidebar: (
          <WorkspaceNavigation
            label="Staff navigation"
            links={[{ href: "/staff", label: "Your assignment", current: "page" }]}
          />
        ),
      }}
    >
      {children}
    </IdentityShell>
  );
}

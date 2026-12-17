import type { StaffPageState } from "./types";

const overview = { href: "/admin", label: "Overview" } as const;
const tasks = {
  customers: { href: "/admin/customers", label: "Customers" },
  audit: { href: "/admin/audit", label: "Audit history" },
  staff: { href: "/admin/staff", label: "Staff management" },
  products: { href: "/admin/products", label: "Products" },
  shifts: { href: "/admin/shifts", label: "Shift calendar" },
  orders: { href: "/admin/orders", label: "Order fulfillment" },
} as const;

export const delegatedDraftTask = {
  href: "/admin/products/drafts",
  label: "Product drafts",
} as const;
type Task = (typeof tasks)[keyof typeof tasks] | typeof delegatedDraftTask;
type Readiness =
  { status: "ready"; subject: string } | { status: Exclude<StaffPageState["status"], "ready"> };
type Readers = {
  lookup: () => Promise<Readiness>;
  audit: () => Promise<Readiness>;
  management: () => Promise<Readiness>;
  catalog: () => Promise<boolean>;
  scoped?: () => Promise<Readiness>;
  scheduling?: () => Promise<Readiness>;
  fulfillment?: () => Promise<Readiness>;
};

/** Navigation uses the same readiness reads as the tools, never substitutes for their guards. */
export async function readAdminTasks(staff: StaffPageState, readers: Readers): Promise<Task[]> {
  if (staff.status !== "ready") return [];
  const { subject, role } = staff.entry;
  const sameSubject = async (read: () => Promise<Readiness>) => {
    try {
      const state = await read();
      return state.status === "ready" && state.subject === subject;
    } catch {
      return false;
    }
  };
  const ready = await Promise.all([
    sameSubject(readers.lookup),
    sameSubject(readers.audit),
    role === "owner" && sameSubject(readers.management),
    role === "owner"
      ? readers.catalog().catch(() => false)
      : role === "admin" && readers.scoped && sameSubject(readers.scoped),
    readers.scheduling && sameSubject(readers.scheduling),
    readers.fulfillment ? sameSubject(readers.fulfillment) : false,
  ]);
  return Object.values(tasks).filter((_, index) => ready[index]);
}

export function adminTaskLinks(path: string, available: readonly Task[]) {
  return [overview, ...available].map((task) => ({
    ...task,
    current:
      path === task.href
        ? ("page" as const)
        : (task.href === tasks.products.href ||
              task.href === tasks.staff.href ||
              task.href === tasks.orders.href) &&
            path.startsWith(`${task.href}/`) &&
            !available.some((link) => link.href === path)
          ? ("location" as const)
          : undefined,
  }));
}

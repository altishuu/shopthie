import "server-only";
import { cache } from "react";
import { getStaffPageState } from "@/modules/staff/server";
import { getCustomerLookupPageState } from "@/modules/customer-lookup/server";
import { getAuditViewPageState } from "@/modules/audit-view/server";
import { getStaffManagementPageState } from "@/modules/staff-management/server";
import { catalogMode, liveInventory, readCatalogEditor } from "@/modules/product-catalog/server";
import { getProductDraftAccess } from "@/modules/product-catalog/drafts.server";
import { getWorkPageState } from "@/modules/work/server";
import { delegatedDraftTask, readAdminTasks } from "./workspace-tasks";

// Render-time memoization only. Actions still use their own live authorization reads.
export const readWorkspaceStaff = cache(getStaffPageState);
export const readWorkspaceLookup = cache(getCustomerLookupPageState);
export const readWorkspaceAudit = cache(getAuditViewPageState);
export const readWorkspaceManagement = cache(getStaffManagementPageState);
export const readWorkspaceCatalog = cache(readCatalogEditor);
const readWork = cache(getWorkPageState);
export const readScopedCatalogAccess = cache(async () => {
  const staff = await readWorkspaceStaff();
  if (staff.status !== "ready" || staff.entry.role !== "admin" || catalogMode() !== "managed")
    return null;
  const state = await readWork();
  return state.status === "ready" &&
    state.entry.role === "admin" &&
    state.entry.subject === staff.entry.subject &&
    Object.keys(state.entry.grants).some(
      (scope) => scope !== "scheduling" && scope !== "fulfillment",
    )
    ? state.entry
    : null;
});

export const getAdminWorkspace = cache(async () => {
  const staff = await readWorkspaceStaff();
  const tasks = await readAdminTasks(staff, {
    lookup: readWorkspaceLookup,
    audit: readWorkspaceAudit,
    management: readWorkspaceManagement,
    scheduling: async () => {
      if (staff.status === "ready" && staff.entry.role === "owner")
        return readWorkspaceManagement();
      const state = await readWork();
      return state.status === "ready" &&
        state.entry.role === "admin" &&
        state.entry.grants.scheduling
        ? { status: "ready", subject: state.entry.subject }
        : { status: "denied" };
    },
    fulfillment: async () => {
      if (!liveInventory() || process.env.SHOPTHIE_ORDERS !== "1") return { status: "denied" };
      if (staff.status === "ready" && staff.entry.role === "owner")
        return readWorkspaceManagement();
      const state = await readWork();
      return state.status === "ready" &&
        state.entry.role === "admin" &&
        state.entry.grants.fulfillment
        ? { status: "ready", subject: state.entry.subject }
        : { status: "denied" };
    },
    scoped: async () => {
      const access = await readScopedCatalogAccess();
      return access ? { status: "ready", subject: access.subject } : { status: "denied" };
    },
    catalog: async () =>
      catalogMode() === "managed" && (await readWorkspaceCatalog(staff)) !== null,
  });
  if (
    staff.status === "ready" &&
    staff.entry.role === "admin" &&
    catalogMode() === "managed" &&
    (await getProductDraftAccess()).status === "ready"
  )
    tasks.push(delegatedDraftTask);
  return { staff, tasks };
});

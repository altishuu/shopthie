import "server-only";
import { cache } from "react";
import { getStaffPageState } from "@/modules/staff/server";
import { getCustomerLookupPageState } from "@/modules/customer-lookup/server";
import { getAuditViewPageState } from "@/modules/audit-view/server";
import { getStaffManagementPageState } from "@/modules/staff-management/server";
import { catalogMode, readCatalogEditor } from "@/modules/product-catalog/server";
import { getProductDraftAccess } from "@/modules/product-catalog/drafts.server";
import { delegatedDraftTask, readAdminTasks } from "./workspace-tasks";

// Render-time memoization only. Actions still use their own live authorization reads.
export const readWorkspaceStaff = cache(getStaffPageState);
export const readWorkspaceLookup = cache(getCustomerLookupPageState);
export const readWorkspaceAudit = cache(getAuditViewPageState);
export const readWorkspaceManagement = cache(getStaffManagementPageState);
export const readWorkspaceCatalog = cache(readCatalogEditor);

export const getAdminWorkspace = cache(async () => {
  const staff = await readWorkspaceStaff();
  const tasks = await readAdminTasks(staff, {
    lookup: readWorkspaceLookup,
    audit: readWorkspaceAudit,
    management: readWorkspaceManagement,
    catalog: async () =>
      catalogMode() === "managed" && (await readWorkspaceCatalog(staff)) !== null,
  });
  if (staff.status === "ready" && staff.entry.role === "admin" && catalogMode() === "managed" &&
    (await getProductDraftAccess()).status === "ready") tasks.push(delegatedDraftTask);
  return { staff, tasks };
});

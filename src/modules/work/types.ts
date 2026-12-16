import type { Scope, WorkAccess } from "./policy";

export type WorkPageState =
  | { status: "ready"; entry: WorkAccess }
  | { status: "guest" }
  | { status: "mfa_required" }
  | { status: "denied" | "unavailable"; message: string };

export type WorkTarget = {
  subject: string;
  username: string;
  role: "customer" | "admin";
  revision: number;
  statusRevision: number;
  grants: Partial<Record<Scope, { generation: number; granted: boolean }>>;
};

export type WorkManagementResult = {
  status: "ready" | "not_found" | "success" | "error";
  message: string;
  record: WorkTarget | null;
};

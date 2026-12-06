export type StaffReason = "staff_assignment" | "account_security";

export type StaffTarget = {
  subject: string;
  username: string;
  role: "customer" | "admin";
  revision: number;
};

export type StaffManagementPageState =
  | { status: "ready"; subject: string }
  | { status: "guest" | "mfa_required" }
  | { status: "denied" | "unavailable"; message: string };

export type StaffManagementResult = {
  status: "ready" | "not_found" | "success" | "conflict" | "error";
  message: string;
  record: StaffTarget | null;
};

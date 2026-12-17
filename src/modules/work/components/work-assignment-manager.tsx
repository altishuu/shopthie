"use client";
import { useState, type FormEvent } from "react";
import { adminScopes, type Scope } from "../policy";
import type { WorkManagementResult, WorkTarget } from "../types";

const permissions: Record<Scope, [string, string]> = {
  employment: [
    "Staff workspace",
    "See assigned shifts, clock in and out, and complete tasks. Shopping and saved items stay separate.",
  ],
  copy: ["Product copy", "Edit names and descriptions of existing products."],
  pricing: ["Pricing", "Change display prices in USD."],
  publish: ["Publishing", "Publish complete, saved drafts without editing their contents."],
  inventory: [
    "Inventory",
    "Read exact counts and record adjustments when live inventory is enabled.",
  ],
  procurement: [
    "Suppliers and receiving",
    "Manage private supplier records, sourcing, purchase orders and receipts.",
  ],
  scheduling: ["Scheduling", "Schedule Staff, assign tasks and review or correct attendance."],
  fulfillment: [
    "Order fulfillment",
    "Work only the customer orders assigned to you, record delivery and handle returns.",
  ],
};
export function WorkAssignmentManager({
  subject,
  lookupAction,
  changeAction,
}: {
  subject: string;
  lookupAction: (form: FormData) => Promise<WorkManagementResult>;
  changeAction: (form: FormData) => Promise<WorkManagementResult>;
}) {
  const [target, setTarget] = useState<WorkTarget | null>(null);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [reason, setReason] = useState("");
  function clear() {
    setTarget(null);
    setMessage("");
  }
  async function submit(event: FormEvent<HTMLFormElement>, scope?: Scope) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    data.set("expected_subject", subject);
    if (scope) {
      if (!target || data.get("confirm_change") !== "yes") return;
      const grant = target.grants[scope];
      data.set("target_subject", target.subject);
      data.set("username", target.username);
      data.set("reason", reason);
      data.set("scope", scope);
      data.set("grant", String(!grant?.granted));
      data.set("revision", String(target.revision));
      data.set("status_revision", String(target.statusRevision));
      data.set("generation", String(grant?.generation ?? 0));
    }
    setPending(true);
    clear();
    try {
      const result = await (scope ? changeAction : lookupAction)(data);
      if (!scope && result.status === "ready") setTarget(result.record);
      setMessage(result.message);
    } catch {
      setMessage("Could not confirm the result. Review assignments again before continuing.");
    } finally {
      setPending(false);
    }
  }
  return (
    <section aria-label="Work assignments" aria-busy={pending}>
      <p className="identity-description">
        Assign Staff access to a Customer or individual permissions to an Admin. Neither changes
        their role. Grants require an active account and a verified authenticator.
      </p>
      <form className="identity-form staff-lookup-form" method="post" onSubmit={(e) => submit(e)}>
        <label className="identity-field">
          Exact username
          <input
            name="username"
            required
            pattern="[A-Za-z0-9][A-Za-z0-9_\-]{2,31}"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            disabled={pending}
            onChange={clear}
          />
        </label>
        <label className="identity-field">
          Lookup reason
          <select
            name="reason"
            required
            value={reason}
            disabled={pending}
            onChange={(e) => {
              clear();
              setReason(e.target.value);
            }}
          >
            <option value="">Choose a reason</option>
            <option value="staff_assignment">Staff assignment</option>
            <option value="account_security">Account security</option>
          </select>
        </label>
        <button type="submit" className="identity-button" disabled={pending}>
          Review assignments
        </button>
      </form>
      <p role="status">{pending ? "Checking assignment…" : message}</p>
      {target && (
        <>
          <dl className="identity-details">
            <div>
              <dt>Username</dt>
              <dd>{target.username}</dd>
            </div>
            <div>
              <dt>Account role</dt>
              <dd>{target.role}</dd>
            </div>
          </dl>
          {(target.role === "customer" ? ["employment" as const] : adminScopes).map((scope) => {
            const [name, detail] = permissions[scope];
            const granted = target.grants[scope]?.granted;
            const action = `${granted ? "Revoke" : "Grant"} ${name}`;
            return (
              <form
                className="identity-form"
                method="post"
                key={scope}
                onSubmit={(e) => submit(e, scope)}
              >
                <h2>
                  {name} · {granted ? "Assigned" : "Not assigned"}
                </h2>
                <p className="identity-description">{detail}</p>
                <label className="staff-management-confirm">
                  <input
                    type="checkbox"
                    name="confirm_change"
                    value="yes"
                    required
                    aria-label={`Confirm: ${action}`}
                  />
                  Confirm: {action} for {target.username}
                </label>
                <button className="identity-button" type="submit">
                  {action}
                </button>
              </form>
            );
          })}
        </>
      )}
    </section>
  );
}

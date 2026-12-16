"use client";

import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { decodeStaffTarget, staffSubjectPattern, staffUsernamePattern } from "../policy";
import type { StaffManagementPageState, StaffManagementResult, StaffTarget } from "../types";

const unavailable =
  "Staff management is unavailable. Refresh staff access, then perform a fresh lookup explicitly.";

// Envelopes are untrusted too; never read an accessor or render free-form messages.
function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  try {
    if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype)
      return false;
    const actual = Reflect.ownKeys(value);
    return (
      actual.length === keys.length &&
      actual.every(
        (key) =>
          typeof key === "string" &&
          keys.includes(key) &&
          Object.hasOwn(Object.getOwnPropertyDescriptor(value, key)!, "value"),
      )
    );
  } catch {
    return false;
  }
}
function self(value: unknown): string | null {
  return exact(value, ["status", "subject"]) &&
    value.status === "ready" &&
    typeof value.subject === "string" &&
    value.subject.length === 36 &&
    staffSubjectPattern.test(value.subject)
    ? value.subject
    : null;
}
function lookupRecord(value: unknown, username: string, actor: string): StaffTarget | null {
  if (
    !exact(value, ["status", "message", "record"]) ||
    value.status !== "ready" ||
    typeof value.message !== "string"
  )
    return null;
  const decoded = decodeStaffTarget(value.record);
  return decoded.valid &&
    decoded.record.subject !== actor &&
    decoded.record.username.toLowerCase() === username.toLowerCase()
    ? decoded.record
    : null;
}
function scrub(form: FormData | null) {
  if (form) for (const key of [...form.keys()]) form.delete(key);
}

export function StaffManagementManager({
  initial,
  checkAction,
  lookupAction,
  changeAction,
}: {
  initial: StaffManagementPageState;
  checkAction: () => Promise<StaffManagementPageState>;
  lookupAction: (form: FormData) => Promise<StaffManagementResult>;
  changeAction: (form: FormData) => Promise<StaffManagementResult>;
}) {
  const subject = self(initial);
  const [readySubject, setReadySubject] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [reason, setReason] = useState("");
  const [record, setRecord] = useState<StaffTarget | null>(null);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const mounted = useRef(false);
  const generation = useRef(0);
  const lease = useRef(false);

  const inFlight = useRef(false);
  const requestForm = useRef<FormData | null>(null);
  const refresh = useRef<() => Promise<void>>(async () => {});
  const ready = subject !== null && readySubject === subject;
  // A role write revalidates /admin and sends a new Server Action reference.
  // Read the latest action without erasing the same Owner's just-confirmed result.
  const checkSession = useEffectEvent(checkAction);

  function invalidate() {
    generation.current++;
    lease.current = false;

    inFlight.current = false;
    scrub(requestForm.current);
    requestForm.current = null;
    setReadySubject(null);
    setRecord(null);
    setConfirmed(false);
    setUsername("");
    setReason("");
    setMessage("");
    setPending(false);
  }
  useLayoutEffect(() => {
    mounted.current = true;
    async function revalidate() {
      if (!mounted.current || inFlight.current) return;
      invalidate();
      if (!subject) return;
      const token = generation.current;
      inFlight.current = true;
      setPending(true);
      try {
        const value: unknown = await checkSession();
        if (!mounted.current || token !== generation.current) return;
        if (self(value) === subject) {
          lease.current = true;

          setReadySubject(subject);
        } else setMessage(unavailable);
      } catch {
        if (mounted.current && token === generation.current) setMessage(unavailable);
      } finally {
        if (mounted.current && token === generation.current) {
          inFlight.current = false;
          setPending(false);
        }
      }
    }
    refresh.current = revalidate;
    // A new setup (including StrictMode replay / Activity) renews only self readiness.
    void revalidate();
    const hide = () => {
      flushSync(invalidate);
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", hide);
    window.addEventListener("focus", hide);
    window.addEventListener("storage", hide);
    document.addEventListener("visibilitychange", hide);
    return () => {
      mounted.current = false;
      invalidate();
      refresh.current = async () => {};
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", hide);
      window.removeEventListener("focus", hide);
      window.removeEventListener("storage", hide);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [subject]);

  function edit() {
    generation.current++;
    setRecord(null);
    setConfirmed(false);
    setMessage("");
    // Keep the transport busy guard until it settles, even if its result is now stale.
  }
  async function submit(kind: "lookup" | "change") {
    if (!mounted.current || !lease.current || !ready || inFlight.current || !subject) return;
    if (
      !staffUsernamePattern.test(username) ||
      username.length > 32 ||
      username.includes("\n") ||
      !["staff_assignment", "account_security"].includes(reason)
    )
      return;
    const selected = record;
    if (kind === "change" && (!selected || !confirmed || selected.revision >= 2147483647)) return;
    const desiredRole = selected?.role === "customer" ? "admin" : "customer";
    const form = new FormData();
    form.set("expected_subject", subject);
    form.set("username", kind === "change" ? selected!.username : username);
    form.set("reason", reason);
    if (kind === "change") {
      form.set("target_subject", selected!.subject);
      form.set("desired_role", desiredRole);
      form.set("revision", String(selected!.revision));
      form.set("confirm_change", "yes");
    }
    requestForm.current = form;
    const token = ++generation.current;
    inFlight.current = true;
    setPending(true);
    setRecord(null);
    setConfirmed(false);
    setMessage("");
    try {
      const value: unknown = await (kind === "lookup" ? lookupAction(form) : changeAction(form));
      if (!mounted.current || token !== generation.current) return;
      if (
        exact(value, ["status", "message", "record"]) &&
        value.status === "error" &&
        typeof value.message === "string" &&
        value.record === null
      ) {
        // Error DTOs deliberately do not disclose whether native authority or a
        // target prerequisite failed. Drop the lease conservatively on denial.
        invalidate();
        setMessage(unavailable);
        return;
      }
      if (kind === "lookup") {
        const found = lookupRecord(value, username, subject);
        if (found) {
          setRecord(found);
          setMessage("Target found. Review before changing access.");
        } else
          setMessage(
            exact(value, ["status", "message", "record"]) &&
              value.status === "not_found" &&
              typeof value.message === "string" &&
              value.record === null
              ? "No eligible target match. Perform a fresh lookup explicitly."
              : "No target could be confirmed. Perform a fresh lookup explicitly.",
          );
      } else {
        const decoded =
          exact(value, ["status", "message", "record"]) &&
          value.status === "success" &&
          typeof value.message === "string"
            ? decodeStaffTarget(value.record)
            : null;
        const changed = decoded?.valid ? decoded.record : null;
        setMessage(
          changed &&
            selected &&
            changed.subject === selected.subject &&
            changed.username === selected.username &&
            changed.role === desiredRole &&
            changed.revision === selected.revision + 1
            ? "Role change confirmed. Perform a fresh lookup before another change."
            : "Role change could not be confirmed. Perform a fresh lookup explicitly; do not retry blindly.",
        );
      }
    } catch {
      if (mounted.current && token === generation.current) setMessage(unavailable);
    } finally {
      scrub(form);
      if (requestForm.current === form) {
        requestForm.current = null;
        inFlight.current = false;
        if (mounted.current) setPending(false);
      }
    }
  }
  return (
    <section className="staff-management-manager" aria-label="Staff management" aria-busy={pending}>
      <p className="identity-description">
        Verify your authenticator within 5 minutes of each action. Lookups and role changes are
        audited separately from customer support.
      </p>
      <details className="operations-note" open>
        <summary>Eligibility and security limits</summary>
        <p>
          Assigning Admin access requires an active, confirmed account with a verified
          authenticator. Removing access does not.
        </p>
        <p>
          A role change does not change account status, enroll MFA, revoke provider sessions or stop
          work already authorized. These events are not exposed in the customer audit viewer.
        </p>
      </details>
      {ready && (
        <form
          className="identity-form staff-lookup-form"
          method="post"
          onSubmit={(event) => {
            event.preventDefault();
            void submit("lookup");
          }}
        >
          <div className="identity-field">
            <label htmlFor="staff-username">Exact username</label>
            <input
              id="staff-username"
              name="username"
              value={username}
              required
              minLength={3}
              aria-invalid={username !== "" && !staffUsernamePattern.test(username)}
              aria-describedby="staff-hint"
              pattern="[A-Za-z0-9][A-Za-z0-9_\-]{2,31}"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => {
                edit();
                setUsername(event.target.value);
              }}
            />
            <p id="staff-hint" className="identity-form-status">
              Use 3–32 letters, numbers, underscores or hyphens. Start with a letter or number.
            </p>
          </div>
          <div className="identity-field">
            <label htmlFor="staff-reason">Lookup reason</label>
            <select
              id="staff-reason"
              name="reason"
              required
              value={reason}
              onChange={(event) => {
                edit();
                setReason(event.target.value);
              }}
            >
              <option value="">Choose a reason</option>
              <option value="staff_assignment">Staff assignment</option>
              <option value="account_security">Account security</option>
            </select>
          </div>
          <button className="identity-button" type="submit" disabled={pending}>
            Look up staff target
          </button>
        </form>
      )}
      {ready && record && (
        <>
          <h2>Review role change</h2>
          <dl className="identity-details" data-staff-target>
            <div>
              <dt>Username</dt>
              <dd>{record.username}</dd>
            </div>
            <div>
              <dt>Account ID</dt>
              <dd>{record.subject}</dd>
            </div>
            <div>
              <dt>Role at lookup</dt>
              <dd>{record.role}</dd>
            </div>
            <div>
              <dt>New role</dt>
              <dd>{record.role === "customer" ? "admin" : "customer"}</dd>
            </div>
            <div>
              <dt>Role revision</dt>
              <dd>{record.revision}</dd>
            </div>
          </dl>
          <form
            className="identity-form"
            method="post"
            onSubmit={(event) => {
              event.preventDefault();
              void submit("change");
            }}
          >
            <label className="staff-management-confirm">
              <input
                type="checkbox"
                name="confirm_change"
                value="yes"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
                disabled={pending || record.revision >= 2147483647}
              />
              <span>
                Confirm this role change for {record.username}: {record.role} to{" "}
                {record.role === "customer" ? "admin" : "customer"}.
              </span>
            </label>
            <button
              className="identity-button"
              type="submit"
              disabled={pending || !confirmed || record.revision >= 2147483647}
            >
              {record.role === "customer" ? "Assign Admin access" : "Remove Admin access"}
            </button>
            {record.revision >= 2147483647 && (
              <p className="identity-description">
                This role revision cannot be changed. No role change will be submitted.
              </p>
            )}
          </form>
        </>
      )}
      <p className="identity-form-status" role="status" aria-live="polite">
        {message ||
          (pending
            ? "Checking your current access…"
            : !ready
              ? unavailable
              : "Look up an exact username explicitly.")}
      </p>
      <button
        type="button"
        className="identity-button operations-secondary"
        disabled={pending}
        onClick={() => {
          void refresh.current();
        }}
      >
        Refresh staff access
      </button>
    </section>
  );
}

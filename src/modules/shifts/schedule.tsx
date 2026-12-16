import "server-only";
import { SettingsPrivacy } from "@/modules/identity/components/settings-privacy";
import { staffSubjectPattern } from "@/modules/staff-management/policy";
import { getStaffManagementPageState } from "@/modules/staff-management/server";
import { getWorkPageState } from "@/modules/work/server";
import { createIdentityClient } from "@/platform/supabase/server";
import { decodeWeek, parseCommand, validDay } from "./calendar";
import { ShiftCalendar, type Outcome } from "./shift-calendar";
import "./shifts.css";

type Actor = { role: "customer" | "admin" | "owner"; subject: string };
async function authorize({ role, subject }: Actor) {
  try {
    if (role === "owner") {
      const state = await getStaffManagementPageState();
      if (state.status !== "ready" || state.subject !== subject) return null;
      const result = await (await createIdentityClient()).auth.getClaims();
      const claims = result.data?.claims;
      if (
        result.error ||
        claims?.sub !== subject ||
        typeof claims.session_id !== "string" ||
        !staffSubjectPattern.test(claims.session_id)
      )
        return null;
      return { p_session: claims.session_id, p_generation: 0 };
    }
    const state = await getWorkPageState();
    if (state.status !== "ready" || state.entry.role !== role || state.entry.subject !== subject)
      return null;
    const generation = state.entry.grants[role === "customer" ? "employment" : "scheduling"];
    return generation ? { p_session: state.entry.session, p_generation: generation } : null;
  } catch {
    return null;
  }
}
type Proof = NonNullable<Awaited<ReturnType<typeof authorize>>>;
async function current(actor: Actor, proof: Proof) {
  const fresh = await authorize(actor);
  return fresh?.p_session === proof.p_session && fresh.p_generation === proof.p_generation;
}
async function load(proof: Proof, day: string, manage: boolean) {
  try {
    const { data, error } = await (
      await createIdentityClient()
    ).rpc("shopthie_shift_week", { ...proof, p_day: day });
    return error ? null : decodeWeek(data, manage);
  } catch {
    return null;
  }
}
export async function Schedule({ actor, employment }: { actor: Actor; employment?: Proof }) {
  const manage = actor.role !== "customer";
  const proof = employment ?? (await authorize(actor));
  if (!proof)
    return (
      <p role="alert">
        Shift calendar is not available to this account. Owners need a recent authenticator check.
      </p>
    );
  const day = new Date().toISOString().slice(0, 10);
  const week = await load(proof, day, manage);
  if (!week) return <p role="alert">Unable to read shifts. Reload to check access.</p>;
  const bound = proof;
  async function checkAction() {
    "use server";
    return current(actor, bound);
  }
  async function weekAction(start: string) {
    "use server";
    if (!validDay(start) || !(await current(actor, bound))) return null;
    return load(bound, start, manage);
  }
  async function changeAction(form: FormData): Promise<Outcome> {
    "use server";
    try {
      if (!(await current(actor, bound))) return "denied";
      const command = parseCommand(form, manage);
      if (!command) return "invalid";
      const { data, error } = await (
        await createIdentityClient(true)
      ).rpc("shopthie_shift_change", { ...bound, p_command: command });
      if (error)
        return error.code === "42501" ? "denied" : error.code === "55P03" ? "busy" : "unknown";
      switch (data) {
        case "saved":
        case "stale":
        case "invalid":
        case "duplicate":
        case "overlap":
        case "attendance_overlap":
        case "closed":
          return data;
        default:
          return "unknown";
      }
    } catch {
      return "unknown";
    }
  }
  const key = `${actor.subject}:${bound.p_session}:${bound.p_generation}`;
  const calendar = (
    <ShiftCalendar
      key={key}
      initialDay={day}
      initialWeek={week}
      manage={manage}
      weekAction={weekAction}
      changeAction={changeAction}
    />
  );
  // The employee workspace already renews this exact lease on activation.
  return manage ? (
    <SettingsPrivacy key={key} verifyOnMount checkAction={checkAction}>
      {calendar}
    </SettingsPrivacy>
  ) : (
    calendar
  );
}

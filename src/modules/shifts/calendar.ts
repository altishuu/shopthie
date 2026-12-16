import { staffSubjectPattern, staffUsernamePattern } from "../staff-management/policy.ts";
import { record, revision } from "../work/policy.ts";

export const zones = [
  "UTC",
  "Asia/Manila",
  "Asia/Kolkata",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Europe/London",
  "Europe/Paris",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
];
const formats = new Map(
  zones.map((timeZone) => [
    timeZone,
    new Intl.DateTimeFormat("sv-SE", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }),
  ]),
);
export function localMinute(date: Date, zone: string) {
  return formats.get(zone)!.format(date).replace(" ", "T");
}
export function validDay(day: unknown): day is string {
  return (
    typeof day === "string" &&
    /^20\d\d-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  );
}
export function addDays(day: string, n: number) {
  return new Date(Date.parse(day) + 86400000 * n).toISOString().slice(0, 10);
}
// Probe the offsets on both sides of a transition, then round-trip the wall
// time. A missing or repeated minute must be entered explicitly in UTC.
export function instant(wall: string, zone: string) {
  if (!formats.has(zone) || !/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(wall)) return null;
  const epoch = Date.parse(wall + "Z");
  if (!Number.isFinite(epoch)) return null;
  const matches = new Set<string>();
  for (const probe of [epoch - 86400000, epoch + 86400000]) {
    const offset = Date.parse(localMinute(new Date(probe), zone) + "Z") - probe;
    const candidate = new Date(epoch - offset);
    if (
      localMinute(candidate, zone) === wall &&
      candidate.getUTCFullYear() >= 2000 &&
      candidate.getUTCFullYear() < 2100
    )
      matches.add(candidate.toISOString().slice(0, 16) + "Z");
  }
  return matches.size === 1 ? [...matches][0] : null;
}
export type Person = { employee: string; username: string; generation: number };
export type Shift = {
  id: string;
  revision: number;
  start: string;
  end: string;
  cancelled: boolean;
  clock_in: string | null;
  clock_out: string | null;
  tasks: { title: string; done: string | null }[];
} & Partial<Person>;
export type Week = { people: Person[]; shifts: Shift[] };
const personKeys = ["employee", "username", "generation"];
function person(row: Record<string, unknown>) {
  return (
    typeof row.employee === "string" &&
    staffSubjectPattern.test(row.employee) &&
    typeof row.username === "string" &&
    staffUsernamePattern.test(row.username) &&
    revision(row.generation) &&
    row.generation > 0
  );
}
const stamp = (value: unknown) =>
  typeof value === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(value) &&
  Number.isFinite(Date.parse(value));
const titleValid = (value: unknown) =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  [...value].length <= 120 &&
  !/\p{Cc}/u.test(value);
export function decodeWeek(data: unknown, manage: boolean): Week | null {
  if (
    !record(data, ["people", "shifts"]) ||
    !Array.isArray(data.people) ||
    !Array.isArray(data.shifts) ||
    (!manage && data.people.length)
  )
    return null;
  if (!data.people.every((p) => record(p, personKeys) && person(p))) return null;
  const keys = [
    "id",
    "revision",
    "start",
    "end",
    "cancelled",
    "clock_in",
    "clock_out",
    "tasks",
    ...(manage ? personKeys : []),
  ];
  const seen = new Set<string>();
  for (const s of data.shifts) {
    if (
      !record(s, keys) ||
      (manage && !person(s)) ||
      typeof s.id !== "string" ||
      !staffSubjectPattern.test(s.id) ||
      seen.has(s.id) ||
      !revision(s.revision) ||
      !s.revision ||
      !stamp(s.start) ||
      !stamp(s.end) ||
      typeof s.cancelled !== "boolean" ||
      (s.clock_in !== null && !stamp(s.clock_in)) ||
      (s.clock_out !== null && !stamp(s.clock_out)) ||
      !Array.isArray(s.tasks) ||
      s.tasks.length > 32 ||
      !s.tasks.every(
        (t) =>
          record(t, ["title", "done"]) && titleValid(t.title) && (t.done === null || stamp(t.done)),
      )
    )
      return null;
    seen.add(s.id);
  }
  return { people: data.people, shifts: data.shifts };
}
export function parseCommand(form: FormData, manage: boolean) {
  if (!(form instanceof FormData)) return null;
  const values = new Map<string, string>();
  for (const [key, value] of form) {
    if (values.has(key) || typeof value !== "string") return null;
    values.set(key, value);
  }
  const take = (key: string) => {
    const v = values.get(key) ?? "";
    values.delete(key);
    return v;
  };
  const number = (key: string) => {
    const v = take(key);
    return /^(0|[1-9]\d{0,9})$/.test(v) ? Number(v) : NaN;
  };
  const op = take("op");
  if (
    !(
      manage ? ["create", "edit", "assign", "correct", "cancel"] : ["in", "out", "complete"]
    ).includes(op)
  )
    return null;
  const command: Record<string, string | number> = { op };
  if (op === "create") {
    const employee = take("employee"),
      username = take("username"),
      generation = number("generation");
    const request = take("request");
    if (!staffSubjectPattern.test(request) || !person({ employee, username, generation }))
      return null;
    Object.assign(command, { employee, username, generation, request });
  } else {
    const id = take("id"),
      version = number("revision");
    if (!staffSubjectPattern.test(id) || !revision(version) || !version) return null;
    Object.assign(command, { id, revision: version });
    if (op === "correct") {
      const employee = take("employee"),
        username = take("username"),
        generation = number("generation");
      if (!person({ employee, username, generation })) return null;
      Object.assign(command, { employee, username, generation });
    }
  }
  if (["create", "edit", "correct"].includes(op)) {
    const zone = take("zone"),
      start = instant(take("start"), zone),
      end = instant(take("end"), zone);
    if (!start || !end || start >= end) return null;
    Object.assign(command, { start, end });
  }
  if (op === "correct") {
    const reason = take("reason");
    if (!["wrong_time", "missed_punch"].includes(reason)) return null;
    command.reason = reason;
  }
  if ((op === "cancel" || op === "correct") && take("confirm") !== "yes") return null;
  if (op === "assign") {
    const title = take("title");
    if (!titleValid(title)) return null;
    command.title = title;
  }
  if (op === "complete") {
    const task = number("task");
    if (!revision(task) || task >= 32) return null;
    command.task = task;
  }
  return values.size ? null : command;
}

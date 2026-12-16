"use client";
import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { addDays, localMinute, validDay, zones, type Shift, type Week } from "./calendar";

const subscribe = () => () => {};
const messages = {
  invalid: "Check the fields and time zone. For a missing or repeated local time, use UTC.",
  closed:
    "This action is not available. Clock in during your shift and complete tasks before clocking out.",
  overlap: "This person already has a shift at that time.",
  attendance_overlap: "Attendance overlaps another punch. Check for an open shift.",
  duplicate: "That task is already assigned.",
  stale: "The shift or assignment changed. Refresh the week before trying again.",
  busy: "Another change is in progress. Refresh the week and try again.",
  denied: "Access changed. Reload to verify your session.",
  unknown: "Could not confirm the result. Reload and check the calendar before trying again.",
};
export type Outcome = "saved" | keyof typeof messages;
const success = {
  create: "Shift scheduled.",
  edit: "Shift updated.",
  assign: "Task assigned.",
  cancel: "Shift cancelled.",
  correct: "Attendance corrected and audited.",
  in: "Clock-in recorded.",
  out: "Clock-out recorded.",
  complete: "Task completed.",
};
type Operation = keyof typeof success;
type Submit = (event: FormEvent<HTMLFormElement>, op: Operation, shift?: Shift) => void;
function Interval({ label, start, end }: { label: string; start?: string; end?: string }) {
  return (
    <>
      <label>
        {label} start
        <input required type="datetime-local" name="start" defaultValue={start} />
      </label>
      <label>
        {label} end
        <input required type="datetime-local" name="end" defaultValue={end} />
      </label>
    </>
  );
}
function ManagerControls({
  shift,
  zone,
  submit,
  active,
  person,
  reset,
}: {
  shift: Shift;
  zone: string;
  submit: Submit;
  active: boolean;
  person?: { employee: string; username: string; generation: number };
  reset: { times: number; correction: number };
}) {
  const identity = person
    ? `${person.employee}:${person.generation}:${person.username}`
    : `${shift.employee ?? ""}:${shift.generation ?? ""}:${shift.username ?? ""}`;
  const cancelIntent = `cancel:${shift.id}:${shift.revision}:${identity}`;
  const correctionIntent = `correct:${shift.id}:${shift.revision}:${identity}`;
  const [confirmedCancel, setConfirmedCancel] = useState("");
  const [confirmedCorrection, setConfirmedCorrection] = useState("");
  const local = (value: string) => localMinute(new Date(value), zone);
  return (
    <>
      {active && !shift.clock_out && (
        <form onSubmit={(e) => submit(e, "assign", shift)}>
          <label>
            Task title
            <input name="title" required placeholder="Up to 120 characters" />
          </label>
          <button>Assign task</button>
        </form>
      )}
      {!shift.clock_in && (
        <details>
          <summary>{active ? "Edit or cancel shift" : "Cancel inactive shift"}</summary>
          {active && (
            <form
              key={`times:${shift.id}:${reset.times}`}
              onSubmit={(e) => submit(e, "edit", shift)}
            >
              <Interval label="Revised" start={local(shift.start)} end={local(shift.end)} />
              <button>Save times</button>
            </form>
          )}
          <form onSubmit={(e) => submit(e, "cancel", shift)}>
            <label className="shift-check">
              <input
                type="checkbox"
                name="confirm"
                value="yes"
                required
                checked={confirmedCancel === cancelIntent}
                onChange={(event) => setConfirmedCancel(event.target.checked ? cancelIntent : "")}
              />
              Confirm cancellation
            </label>
            <button>Cancel shift</button>
          </form>
        </details>
      )}
      <details>
        <summary>Correct attendance</summary>
        <p>
          Enter both actual times in {zone}. Start within the shift and finish no later than now.
          This replaces attendance, including an open punch, and records an audit entry.
        </p>
        <form
          key={`correction:${shift.id}:${reset.correction}`}
          onSubmit={(e) => submit(e, "correct", shift)}
        >
          <Interval
            label="Actual"
            start={shift.clock_in ? local(shift.clock_in) : undefined}
            end={shift.clock_out ? local(shift.clock_out) : undefined}
          />
          <label>
            Reason
            <select name="reason" defaultValue="" required>
              <option value="">Select reason</option>
              <option value="missed_punch">Missed punch</option>
              <option value="wrong_time">Wrong time</option>
            </select>
          </label>
          <label className="shift-check">
            <input
              name="confirm"
              type="checkbox"
              value="yes"
              required
              checked={confirmedCorrection === correctionIntent}
              onChange={(event) =>
                setConfirmedCorrection(event.target.checked ? correctionIntent : "")
              }
            />
            Confirm correction
          </label>
          <button>Save correction</button>
        </form>
      </details>
    </>
  );
}
function ShiftCard({
  shift,
  manage,
  zone,
  submit,
  week,
  reset,
}: {
  shift: Shift;
  manage: boolean;
  zone: string;
  submit: Submit;
  week: Week;
  reset: { times: number; correction: number };
}) {
  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "shortOffset",
  });
  const format = (value: string) => date.format(new Date(value));
  const person = week.people.find(
    (p) => p.employee === shift.employee && p.generation === shift.generation,
  );
  const open = !!shift.clock_in && !shift.clock_out;
  return (
    <article>
      <header>
        <h3>
          {manage
            ? `${person?.username ?? shift.username}${person ? "" : " (inactive assignment)"}`
            : "Your shift"}
        </h3>
        <strong>
          {shift.cancelled
            ? "Cancelled"
            : open
              ? "Clocked in"
              : shift.clock_out
                ? "Clocked out"
                : "Scheduled"}
        </strong>
      </header>
      <p>
        <time dateTime={shift.start}>{format(shift.start)}</time> –{" "}
        <time dateTime={shift.end}>{format(shift.end)}</time>
      </p>
      {shift.clock_in && (
        <p>
          In: {format(shift.clock_in)}
          {shift.clock_out && <> · Out: {format(shift.clock_out)}</>}
        </p>
      )}
      {!manage && !shift.cancelled && !shift.clock_out && (
        <form onSubmit={(e) => submit(e, open ? "out" : "in", shift)}>
          <button>{open ? "Clock out" : "Clock in"}</button>
        </form>
      )}
      {shift.tasks.length > 0 && (
        <ul>
          {shift.tasks.map(({ title, done }, i) => (
            <li key={i}>
              <span>{title}</span>
              {done ? (
                <span>Completed at {format(done)}</span>
              ) : !manage && open ? (
                <form onSubmit={(e) => submit(e, "complete", shift)}>
                  <input type="hidden" name="task" value={i} />
                  <button aria-label={`Complete ${title}`}>Complete</button>
                </form>
              ) : (
                <span>Not completed</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {manage && !shift.cancelled && (
        <ManagerControls
          active={!!person}
          shift={shift}
          zone={zone}
          submit={submit}
          person={person}
          reset={reset}
        />
      )}
    </article>
  );
}
export function ShiftCalendar({
  initialDay,
  initialWeek,
  manage,
  weekAction,
  changeAction,
}: {
  initialDay: string;
  initialWeek: Week;
  manage: boolean;
  weekAction: (start: string) => Promise<Week | null>;
  changeAction: (form: FormData) => Promise<Outcome>;
}) {
  const [day, setDay] = useState(initialDay),
    [zone, setZone] = useState("UTC"),
    [week, setWeek] = useState<Week | null>(initialWeek);
  const [message, setMessage] = useState("");
  const [editorReset, setEditorReset] = useState<
    Record<string, { times: number; correction: number }>
  >({});
  const [selection, setSelection] = useState({ day: initialDay, zone: "UTC" });
  const unapplied = selection.day !== day || selection.zone !== zone;
  // Before hydration a native GET would put private form data in browser history.
  const hydrated = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const [pending, setPending] = useState(false);
  const notice = useRef<HTMLParagraphElement>(null);
  function report(text: string) {
    setMessage(text);
    notice.current?.focus();
  }
  async function view(start: string, nextZone: string, confirmation = "") {
    if (!validDay(start) || !zones.includes(nextZone)) {
      report("Select a date from 2000 to 2099.");
      return;
    }
    setPending(true);
    setMessage("");
    try {
      const fresh = await weekAction(start);
      if (!fresh) throw new Error();
      setDay(start);
      setZone(nextZone);
      setSelection({ day: start, zone: nextZone });
      setWeek(fresh);
      report(confirmation || "Week refreshed.");
    } catch {
      setWeek(null);
      report(`${confirmation} Unable to read shifts. Reload to check access.`);
    } finally {
      setPending(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>, op: Operation, shift?: Shift) {
    event.preventDefault();
    if (pending || !week || unapplied) return;
    const form = event.currentTarget;
    const input = new FormData(form);
    input.set("op", op);
    if (shift) {
      input.set("id", shift.id);
      input.set("revision", String(shift.revision));
      if (op === "correct") {
        const person = week.people.find(
          (candidate) =>
            candidate.employee === shift.employee && candidate.generation === shift.generation,
        );
        const employee = person?.employee ?? shift.employee;
        const username = person?.username ?? shift.username;
        const generation = person?.generation ?? shift.generation;
        if (!employee || !username || !generation) return;
        input.set("employee", employee);
        input.set("username", username);
        input.set("generation", String(generation));
      }
    }
    if (op === "create") {
      const person = week.people.find((p) => p.employee === input.get("employee"));
      if (!person) return;
      input.set("generation", String(person.generation));
      input.set("username", person.username);
      input.set("request", crypto.randomUUID());
    }
    if (input.has("start")) input.set("zone", zone);
    setPending(true);
    setMessage("");
    try {
      const result = await changeAction(input);
      if (result !== "saved") {
        if (result === "denied" || result === "unknown") setWeek(null);
        report(messages[result]);
        return;
      }
      form.reset();
      const date = String(input.get("start")).slice(0, 10);
      const jump = (op === "edit" || op === "create") && (date < day || date >= addDays(day, 7));
      await view(jump ? date : day, zone, success[op]);
      if (shift && (op === "edit" || op === "correct"))
        setEditorReset((previous) => ({
          ...previous,
          [shift.id]: {
            times: (previous[shift.id]?.times ?? 0) + (op === "edit" ? 1 : 0),
            correction: (previous[shift.id]?.correction ?? 0) + (op === "correct" ? 1 : 0),
          },
        }));
    } catch {
      setWeek(null);
      report(messages.unknown);
    } finally {
      setPending(false);
    }
  }
  const until = addDays(day, 7);
  const groups = new Map<string, Shift[]>();
  for (const s of week?.shifts ?? []) {
    const start = localMinute(new Date(s.start), zone).slice(0, 10),
      end = localMinute(new Date(Date.parse(s.end) - 1), zone).slice(0, 10);
    const group =
      start < until && end >= day
        ? start < day
          ? day
          : start
        : s.clock_in && !s.clock_out
          ? "Open outside this week"
          : null;
    if (group) groups.set(group, [...(groups.get(group) ?? []), s]);
  }
  return (
    <section className="shift-calendar" aria-label="Weekly shifts" aria-busy={pending}>
      <h2>{manage ? "Team schedule" : "My shifts"}</h2>
      <p>
        {manage
          ? "Use the next date for overnight shifts. Shifts can last up to 24 hours."
          : "Clock in during your shift. Finish tasks before clocking out. Times are recorded by the server."}
      </p>
      <p role="status" tabIndex={-1} ref={notice}>
        {pending ? "Checking calendar…" : message}
      </p>
      {week && (
        <fieldset disabled={!hydrated || pending}>
          <legend>
            {day} – {addDays(day, 6)} · {zone}
          </legend>
          <form
            autoComplete="off"
            key={`${day}:${zone}`}
            onSubmit={(e) => {
              e.preventDefault();
              const values = new FormData(e.currentTarget);
              void view(String(values.get("day")), String(values.get("zone")));
            }}
          >
            <label>
              Week starting
              <input
                type="date"
                value={selection.day}
                onChange={(event) => setSelection({ ...selection, day: event.target.value })}
                name="day"
                min="2000-01-01"
                max="2099-12-31"
                required
              />
            </label>
            <label>
              Time zone
              <select
                name="zone"
                value={selection.zone}
                onChange={(event) => setSelection({ ...selection, zone: event.target.value })}
              >
                {zones.map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </select>
            </label>
            <button>Show week</button>
          </form>
          {unapplied && (
            <p>Choose Show week to apply the new date or time zone before making changes.</p>
          )}
          <fieldset disabled={unapplied} aria-label="Schedule controls">
            <div className="shift-navigation">
              <button type="button" onClick={() => view(addDays(day, -7), zone)}>
                Previous week
              </button>
              <button type="button" onClick={() => view(day, zone)}>
                Refresh week
              </button>
              <button type="button" onClick={() => view(until, zone)}>
                Next week
              </button>
            </div>
            <p>
              Changing the week or time zone discards unsaved edits. All times below use {zone}.
            </p>
            <div key={`${day}:${zone}:records`}>
              {manage &&
                (week.people.length ? (
                  <form key={JSON.stringify(week.people)} onSubmit={(e) => submit(e, "create")}>
                    <label>
                      Staff member
                      <select required name="employee" defaultValue="">
                        <option value="">Choose a person</option>
                        {week.people.map((p) => (
                          <option value={p.employee} key={p.employee}>
                            {p.username}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Interval label="Shift" />
                    <button>Schedule shift</button>
                  </form>
                ) : (
                  <p>
                    No eligible staff. An Owner can grant Staff workspace access in Work
                    assignments.
                  </p>
                ))}
              {groups.size === 0 ? (
                <p>No shifts this week.</p>
              ) : (
                [...groups].map(([date, items]) => (
                  <div key={date}>
                    <h2>
                      {validDay(date)
                        ? new Date(date).toLocaleDateString("en-GB", {
                            timeZone: "UTC",
                            weekday: "long",
                            day: "numeric",
                            month: "short",
                          })
                        : date}
                    </h2>
                    {items.map((s) => (
                      <ShiftCard
                        key={s.id}
                        shift={s}
                        week={week}
                        manage={manage}
                        zone={zone}
                        submit={submit}
                        reset={editorReset[s.id] ?? { times: 0, correction: 0 }}
                      />
                    ))}
                  </div>
                ))
              )}
            </div>
          </fieldset>
        </fieldset>
      )}
    </section>
  );
}

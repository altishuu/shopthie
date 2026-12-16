import test from "node:test";
import assert from "node:assert/strict";
import {
  instant,
  localMinute,
  parseCommand,
  decodeWeek,
  zones,
} from "../../src/modules/shifts/calendar.ts";

test("unique wall times round-trip; reject DST gaps and folds, including overnight and fractional zones (seed 170602)", () => {
  assert.equal(instant("2027-03-14T02:15", "America/New_York"), null);
  assert.equal(instant("2027-11-07T01:15", "America/New_York"), null);
  assert.equal(instant("2027-03-14T03:15", "America/New_York"), "2027-03-14T07:15Z");
  assert.equal(instant("2027-02-29T00:00", "UTC"), null);
  assert.equal(instant("2027-05-01T00:30", "Asia/Manila"), "2027-04-30T16:30Z");
  let seed = 170602;
  for (const zone of zones)
    for (let i = 0; i < 40; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const date = new Date(Date.UTC(2027, 0, 1, 0, seed % 520000));
      const result = instant(localMinute(date, zone), zone);
      if (result === null) {
        assert.ok(
          [-3600000, 3600000].some(
            (delta) =>
              localMinute(new Date(date.getTime() + delta), zone) === localMinute(date, zone),
          ),
        );
        continue;
      }
      assert.equal(Date.parse(result), date.getTime());
    }
});
const id = "00000000-0000-4000-8000-000000000001";
test("staff cannot submit timestamps, extra fields or manager commands; projection rejects unrequested private data", () => {
  const form = new FormData();
  form.set("op", "in");
  form.set("id", id);
  form.set("revision", "1");
  assert.deepEqual(parseCommand(form, false), { op: "in", id, revision: 1 });
  assert.equal(parseCommand(form, true), null);
  for (const field of [
    "op",
    "id",
    "revision",
    "clock_in",
    "employee",
    "generation",
    "title",
    "__proto__",
  ]) {
    const original = form.get(field);
    form.append(field, "ignored");
    assert.equal(parseCommand(form, false), null);
    form.delete(field);
    if (original) form.set(field, String(original));
  }
  form.set("op", "cancel");
  form.set("confirm", "yes");
  assert.equal(parseCommand(form, false), null);
  assert.deepEqual(parseCommand(form, true), { op: "cancel", id, revision: 1 });
  const person = { employee: id, username: "Staff_Member", generation: 3 };
  const week = { people: [person], shifts: [] };
  assert.equal(decodeWeek(week, false), null);
  assert.deepEqual(decodeWeek(week, true), week);
  assert.equal(decodeWeek({ ...week, claims: true }, true), null);
});

test("attendance corrections carry the displayed employee identity as fresh operator intent", () => {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    op: "correct",
    id,
    revision: "1",
    employee: id,
    username: "Staff_Member",
    generation: "3",
    zone: "UTC",
    start: "2031-01-01T10:00",
    end: "2031-01-01T11:00",
    reason: "wrong_time",
    confirm: "yes",
  }))
    form.set(key, value);
  assert.deepEqual(parseCommand(form, true), {
    op: "correct",
    id,
    revision: 1,
    employee: id,
    username: "Staff_Member",
    generation: 3,
    start: "2031-01-01T10:00Z",
    end: "2031-01-01T11:00Z",
    reason: "wrong_time",
  });
  form.delete("username");
  assert.equal(parseCommand(form, true), null);
});

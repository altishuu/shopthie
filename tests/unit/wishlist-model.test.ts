import assert from "node:assert/strict";
import { test } from "node:test";
import { importLimit, readIntent, readSnapshot } from "../../src/modules/wishlist/model.ts";

const session = "00000000-0000-4000-8000-000000000092";

test("an import is bounded before deduplication and never rewrites product identifiers", () => {
  assert.deepEqual(readIntent(session, 2, "import", ["literal-id", "literal-id"]), {
    session,
    revision: 2,
    op: "import",
    ids: ["literal-id"],
  });
  assert.equal(readIntent(session, 2, "import", Array(importLimit + 1).fill("duplicate")), null);
  assert.equal(readIntent(session, 2, "remove", ["one", "two"]), null);
  assert.equal(readIntent(session, 2, "import", [1]), null);
  assert.equal(readIntent(`${session}\n`, 2, "add", ["one"]), null);
  assert.equal(readIntent(session, 2147483648, "add", ["one"]), null);
});

test("the account snapshot decoder returns only the session binding, revision and distinct IDs", () => {
  const response = { session, revision: 0, ids: [], unsafe: "not part of the result" };
  assert.deepEqual(readSnapshot(response), { session, revision: 0, ids: [] });
  assert.equal(readSnapshot({ ...response, revision: -1 }), null);
  assert.equal(readSnapshot({ ...response, ids: ["one", "one"] }), null);
  assert.equal(readSnapshot({ ...response, ids: [null] }), null);
});

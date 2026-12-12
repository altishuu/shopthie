import assert from "node:assert/strict";
import { test } from "node:test";
import { runRestoreDrill } from "../../scripts/catalog-restore-drill.mjs";

test("synthetic catalog restore drill verifies checksum and atomic replacement", async () => {
  const result = await runRestoreDrill();
  assert.deepEqual(
    {
      status: result.status,
      scope: result.scope,
      restoredProducts: result.restoredProducts,
      checksumVerified: result.checksumVerified,
      credentialOrUserDataObserved: result.credentialOrUserDataObserved,
    },
    {
      status: "passed",
      scope: "temporary-directory synthetic catalog only",
      restoredProducts: 2,
      checksumVerified: true,
      credentialOrUserDataObserved: false,
    },
  );
});

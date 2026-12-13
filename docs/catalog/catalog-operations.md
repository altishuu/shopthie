# Local catalog outage and recovery checklist

This runbook is for the Shopthie local/fixture catalog only. It does not authorize hosted monitoring, production queries or writes, real-data backups, deployment, or changing the `product_catalog` capability. The restore drill below creates and deletes synthetic files in a temporary directory; it never reads `.env*`, the Supabase URL, cookies, tokens, or user records.

## Before diagnosing

- [ ] Confirm the checkout and branch: `git status --short --branch` and `git log -1 --oneline`.
- [ ] Record the exact non-secret mode: `printf '%s\n' "${SHOPTHIE_CATALOG_MODE:-fixture}"`. Do not print the environment or any `NEXT_PUBLIC_*` values.
- [ ] Confirm the intended local mode is `fixture` (or the separately approved `managed` fixture-provider test). Never switch a deployed or shared environment as an outage workaround.
- [ ] Capture only timestamp, route, HTTP status, and a short symptom. Do not capture request headers, cookies, Authorization values, database rows, emails, names, addresses, or complete error payloads.

## Triage in order

1. **Classify the failure.** Check one public catalog listing and one product detail in the local browser. Distinguish a generic catalog retry notice from a 404 for a hidden/missing product and from a staff authorization failure. Do not infer an outage from an empty search result alone.
2. **Check the local process.** Use `ps -o pid=,stat=,etime=,cmd= -C node` and inspect the terminal that started the app. Do not dump process environments or command lines containing credentials.
3. **Check the narrow route response.** For a local server only, request the affected route with `curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/shop`. If the server is on another explicitly chosen local port, substitute that port. Do not use a hosted URL.
4. **Check the fixture boundary.** For catalog browser tests, verify that the loopback fixture is ready and that its process is still running. Use the existing catalog command; do not call provider APIs directly or add a real key to make the test pass.
5. **Check code/config drift.** Compare `SHOPTHIE_CATALOG_MODE`, the exact commit, migrations present in the checkout, and the fixture-provider status. Do not install, rewrite, or roll back a migration during triage.
6. **Stop on data or auth uncertainty.** If a response could contain private data, a credential may have been exposed, or the current actor/Owner state is unclear, stop, preserve only redacted status information, and escalate to the project operator. Do not retry mutations.

## Recovery decision tree

- **Fixture process/app is down:** stop the local process, restart the same approved command, then run the focused unit and catalog browser checks. Do not change catalog data.
- **Fixture provider is unavailable:** restart the local synthetic provider through the existing Playwright config or rerun the test. A provider outage must not be “recovered” with a hosted endpoint.
- **Managed snapshot is missing/invalid:** keep the app in its generic retry state. Do not invent fallback products, prices, totals, or a local copy of real data. Restore only from an approved, synthetic fixture and verify parity before any read test.
- **A migration or capability mismatch is suspected:** stop. Do not apply a migration or enable `product_catalog` as an outage fix; create a separate approved schema/configuration task.
- **A hidden product returns display data, or an unauthorized staff action succeeds:** stop all further actions and escalate as a security regression. Do not “repair” it by editing rows or granting access.
- **Recovery is verified:** record the exact local commit, command outputs as pass/fail counts, mode, and limitations. Remove temporary drill artifacts and redact any copied logs before sharing.

## Safe synthetic restore drill

Run from the repository root:

```sh
node scripts/catalog-restore-drill.mjs
```

Expected output is a JSON summary with `status: "passed"`, `restoredProducts: 2`, `checksumVerified: true`, and `credentialOrUserDataObserved: false`. The drill:

1. creates a temporary directory under the OS temp directory;
2. writes two clearly synthetic products and a SHA-256 manifest;
3. injects an empty synthetic live catalog as the outage;
4. verifies the manifest and schema, stages the restore, and atomically replaces the live file;
5. reads the result back, checks exact equality, then deletes the temporary directory.

The drill has no network, database, environment-variable, authentication, or application-store access. A passed drill proves only this local file-replacement procedure against its synthetic fixture; it is not evidence of hosted backup durability, native provider recovery, or real-data recoverability.

## Exit criteria

- [ ] The symptom is reproduced or explicitly marked unconfirmed.
- [ ] Diagnostics stayed loopback/local and contain no secrets or user data.
- [ ] The app shows a retry/error state rather than fabricated catalog values during an unavailable snapshot.
- [ ] `node --test tests/unit/catalog-restore-drill.test.ts` passes.
- [ ] Existing catalog tests pass: `node --test tests/unit/product-catalog.test.ts tests/backend/database-product-catalog.test.ts`.
- [ ] Any remaining failure has an owner, exact commit, redacted evidence, and a separate follow-up card; no production or hosted change was made.

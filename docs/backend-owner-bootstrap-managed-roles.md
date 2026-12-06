# Managed-role compatibility — local implementation handoff

**Status: implemented, reviewed, installed and read back with Owner unset. Essential checks and independent review PASS. No real activation or frontend deployment.**

Subsequent user authorization covered schema-only installation. Installed migration is `20261109164121_owner_bootstrap.sql`, renamed locally without content changes. Independent readback matched all13 function bodies/expected ACLs/configuration and an undesignated singleton with zero intents/Owners/staff/audits, eight current pins and unchanged accounts/MFA/freeze. Full65 SQL and48 local session checks passed again after alignment. Current installation evidence: `backend-owner-bootstrap-installation-current.json`; earlier stop-gate text below records the historical local-only boundary.

## Delivered

The candidate now supports the observed provider-role baseline without classifying its readers as Shopthie bootstrap operators. Existing platform read/replication/administration is explicitly outside the application confidentiality/audit/anti-tampering guarantee. No new privilege is granted to a provider role.

- New private `owner_bootstrap_platform_readers(role_name name primary key, role_oid oid not null unique)`, owned by the marker owner with RLS and no client grants. The trusted installer captures either no provider baseline or all eight role/group identity pins; runtime never recaptures them.
- Validates the complete pair, identity continuity, LOGIN/INHERIT/BYPASSRLS and non-superuser/non-CREATEROLE/non-CREATEDB attributes, distinct replication flags, and exact outgoing membership graph with admin/inherit/set options. Partial pairs, renamed/recreated identities, missing groups, changed options and unsupported grants reject.
- Only the validated pair's existing read-all membership/effective SELECT is excepted. Marker-owner/superuser operator caller checks, SECURITY INVOKER, protected writes/column writes/TRUNCATE/TRIGGER/REFERENCES, private-schema CREATE, owner/superuser/write-all assumption, function ACL and replication-setting checks remain restrictive. Incoming app/unknown/NOINHERIT paths inherit read-all and reject.
- The validator acquires SHARE NOWAIT on the new baseline relation before its first read. Existing proof/session/factor/UTC timestamp/expiry checks, mandatory audits, immutable consumption/tombstone, marker renewal and ALWAYS guards are retained. Public RPCs, DTOs and application/UI/motion source are unchanged.

Capture is a trusted installer decision, not a provider-origin attestation from names. Provider administrative extension/event-trigger and replication interference remain outside the guarantee. A fixture with read-all/BYPASSRLS does not reproduce those powers or prove they are harmless.

## Executed evidence

| Check | Result |
| --- | --- |
| Complete candidate SQL suite, worker execution | 65 passed, 0 failed/skipped; all56 earlier assertions retained; full run once after focused GREEN |
| New managed-role focused subset | 9 passed, overlaps65 |
| Exact-source independent PostgreSQL sessions, parent execution | 48 passed, complete=true/serverStopped=true |
| Runner lifecycle regressions | 5 passed |
| Typecheck without incremental output; production build | Parent passed |
| Focused ESLint/Prettier; diff whitespace | Passed |
| Read-only hosted prerequisite check | Role attributes and exact outgoing graph match; bootstrap/baseline absent; zero Owners/staff/audits; marker1 and four ALWAYS guards |
| Independent security/logic review | PASS `deleg_2b5bd448`, no findings; independently reran9 focused cases and48 local session checks with verified shutdown (overlapping, not additive) |

Tests-first evidence includes real expected rejection of the provider-shaped installation before the patch, a missing NOLOGIN-drift rejection before strict attribute validation and a missing revoked-monitor rejection before exact graph validation. The local session fixture additionally proves provider callers cannot activate even with valid fictional proof, cannot write protected state, and do not pass the operator identity check if execution is temporarily granted within a rolled-back test transaction. Drift rejects without consumption; baseline contention fails NOWAIT; ordinary operation resumes after rollback.

The runtime was authenticated PostgreSQL18.6 with1464 regular files verified against both signed packages before execution; private Unix socket0700, TCP disabled, and shutdown verified. Hosted17.11 catalog checks are not hosted execution. Auth rows/claims and the local activated Owner were synthetic, not real JWT/OTP/GoTrue acceptance.

Evidence records: `backend-owner-bootstrap-managed-roles-results.json`, `backend-owner-bootstrap-managed-roles-native-results.json` and `backend-owner-bootstrap-managed-roles-code-review.json`; contract: `backend-owner-bootstrap-managed-roles-contract.md`. The earlier incompatibility review remains historical pre-patch evidence, not a verdict on the current source.

## Stop gate

The local implementation/review slice completed before the later installation approval. The corrected source was then installed once, independently read back and aligned to hosted history. The old ambiguous attempt was not replayed. No real account/MFA/session/Owner action, commit/push or frontend deployment occurred. Selecting/activating any real Owner remains separately gated. The user has now selected a distinct Area14 staff-management slice, preserving Owner freeze; recovery/replacement remains excluded.

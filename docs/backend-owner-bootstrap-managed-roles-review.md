# First-Owner installation — managed-role compatibility review

**Historical pre-patch verdict: the candidate at this review was incompatible with the observed hosted baseline.** The user subsequently authorized a local-only adaptation; see `backend-owner-bootstrap-managed-roles.md` and its results for current source status. This review is retained as design evidence, not relabeled as current implementation approval. Hosted installation remains separately gated.

## Scope

User selected **“Review managed-role compatibility; make no live role or account changes”**. This review used catalog-only SQL, the candidate inspected in place and primary provider/PostgreSQL documentation. No `SET ROLE`, protected-record reads, live grants/revokes, account/role/MFA/session mutations, Owner designation/activation or further apply attempt was performed. No application source was copied. The earlier single configured-handler attempt had no confirmed success; its detailed failure response was not retained, so this review does not attribute an observed RPC error to a particular guard. Independent migration/catalog readback confirms no installation or partial bootstrap objects.

## Hosted findings

On `shopthie` / `sjqpfsjgfzmcsshkdrmc`, PostgreSQL17.11:

| Capability | `supabase_read_only_user` | `supabase_etl_admin` |
| --- | --- | --- |
| LOGIN / INHERIT / BYPASSRLS | true / true / true | true / true / true |
| Superuser / CREATEROLE / CREATEDB | false / false / false | false / false / false |
| REPLICATION | false | true |
| Inherited `pg_read_all_data` | yes | yes |
| Private-schema CREATE / marker-owner membership | false / false | false / false |
| Protected table/column writes, TRUNCATE, TRIGGER, REFERENCES | no | no |
| Existing freeze-function EXECUTE | no | no |
| SET/ALTER SYSTEM `session_replication_role` | no / no | no / no |
| Database CREATE privilege (not CREATEDB attribute) | false | true |

Catalog membership checks found no assumption path from `anon`, `authenticated`, `service_role`, `authenticator`, `supabase_auth_admin` or `supabase_storage_admin` into either role. Both provider roles inherit `pg_monitor`; ETL also inherits `supabase_privileged_role`, matching the current `supautils.privileged_role` setting. Existing event triggers are owned by `supabase_admin`; ownership alone does not certify their bodies or prove later control-plane tampering impossible. No replication pipeline was created, enabled or inspected for customer data.

The application authority/audit/configuration tables and inspected native Auth tables have RLS enabled; the freeze marker does not. **This does not contain these roles:** PostgreSQL gives `pg_read_all_data` implicit object SELECT and schema USAGE, and the two hosted member roles separately have BYPASSRLS.[2][3]

Supabase's published initialization source declares these roles with broad read access and BYPASSRLS; ETL additionally has replication and database-CREATE capabilities.[4]

Current provider documentation describes ETL as a replication principal with read-all, RLS-bypass and event-trigger capabilities.[1]

Thus ETL must not be characterized as a harmless application read-only role. These are documented platform capabilities, not evidence of an attack; no protected records were fetched to demonstrate them.

## Why the unchanged candidate cannot install

`owner_bootstrap_assert_environment()` in `supabase/migrations/20261106020000_owner_bootstrap.sql` trusts the freeze-marker owner and superusers, then rejects other roles with membership paths into `pg_read_all_data`/`pg_write_all_data`. Its protected-table ACL checks separately reject effective SELECT for nontrusted roles. Both hosted principals meet the rejecting predicates. Merely fixing the native timestamp type did not make the synthetic role baseline provider-shaped.

Changing the operator-caller check is **not** the remedy. Provider read/replication capability must never make either role eligible to designate or activate a Shopthie Owner. A database platform role is not an application Owner/Admin assignment.

RLS, FORCE RLS, a different private schema or table-level REVOKE cannot restore the existing “only marker owner/superusers may read” assumption while these inherited global reads and BYPASSRLS remain. This follows from the documented privilege model.[2][3] Do not alter managed roles to manufacture a passing installation. If protecting data from provider administration itself is a requirement, that is a different architecture/security requirement, not a small migration repair.

## Recommended candidate approach — needs separate approval

Accept an explicit managed-service boundary: application authority, MFA, consent and audit guarantees protect against application callers; privileged provider database administration/replication is outside that guarantee. This acknowledges existing capabilities, not a new application grant. It does not claim private reads by platform principals pass through the application's audit RPCs. ETL administrative/replication interference is also excluded, not falsely proved harmless by its lack of direct table-DML grants.

If the user accepts that boundary, implement and independently review a **local-only, capability-specific** compatibility patch:

1. Separate **permitted existing platform reads** from **trusted application bootstrap operators**. Keep operator callers restricted to marker owner/superusers; do not reuse a broader global “trusted” predicate.
2. Verify an explicitly approved platform-role baseline, including identity/recreation drift, role attributes, inherited capabilities and application-assumption paths. A name-only exemption or exemption for every BYPASSRLS/read-all role is unacceptable. Fail closed on unsupported drift.
3. Permit only the documented existing platform-read paths. Keep private-schema CREATE, protected writes/ownership, bootstrap-function EXECUTE, owner-role assumption and replication-setting bypass rejected. Do not grant new rights or weaken checks for application roles, unknown readers or writers.
4. Preserve every native proof/expiry/factor/session binding, lock, mandatory audit, immutable consumption/tombstone, marker/snapshot barrier and ALWAYS guard check. Review provider-event-trigger/control-plane exclusions explicitly rather than claiming the guard constrains platform administrators.
5. Reproduce this exact provider-shaped role baseline synthetically first. Positive installation must still start closed with zero Owners; platform roles must fail direct operator entry. Negative cases must cover unknown broad readers, unexpected writes/CREATE/EXECUTE, application membership, role recreation/drift and metadata tampering. Then run the affected SQL/independent-session checks once and obtain bounded independent review. Synthetic claims remain separate from native JWT/OTP acceptance.
6. Persist passing review before requesting a **new installation approval for the changed trust boundary**. Install/read back only after that approval. Real designation/activation and frontend deployment remain separate gates.

Alternative: retain the current strict boundary and leave installation blocked. There is no demonstrated as-is installation path satisfying both that boundary and the unchanged hosted role configuration. This review has not implemented or security-certified the proposed adaptation.

## Verified stop state

Nine prior migrations remain installed. Bootstrap control/intents/state function are absent and `owner_setup` has no module row. Owner/staff/audit counts remain zero, the application account remains unchanged, there is one pending and no verified factor, and the existing freeze has one marker plus four ALWAYS guards. The latest complete local candidate suite remains 56/56 from the timestamp correction; no suite/build was rerun for this documentation-only review.

Evidence: `backend-owner-bootstrap-installation.json`; catalog-only queries and results in the session record. Earlier full and timestamp-only source reviews retain their scopes; neither certified this newly observed managed-role baseline.

## Sources

[1] https://supabase.com/docs/guides/database/postgres/roles
[2] https://www.postgresql.org/docs/17/predefined-roles.html
[3] https://www.postgresql.org/docs/17/ddl-rowsecurity.html
[4] https://raw.githubusercontent.com/supabase/postgres/develop/migrations/db/init-scripts/00000000000000-initial-schema.sql

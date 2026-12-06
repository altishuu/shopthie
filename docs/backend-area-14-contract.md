# Area14 — Owner-only Admin staff management

## Authorization and boundary

User granted test-phase development latitude and explicitly selected **“Owner-only Admin staff management, preserving the Owner freeze”**. Deliver one bounded capability: exact-username lookup and audited Customer↔Admin assignment at `/admin/staff`. Enable only existing `staff` (profiles/access/audit dependencies); leave `support` disabled. Normal local implementation, essential tests, independent review and reviewed schema-only installation are within this selected test-phase slice; do not repeatedly request routine implementation permission. Ask for a real account/credential/product decision when genuinely needed.

No real identity selection, Owner activation/promotion/removal/transfer, live Admin creation/promotion just for QA, Auth identities/status/factors/sessions changes, recovery, payments, paid services, public signup, commits/pushes or frontend deployment. Preserve the four ALWAYS Owner freeze guards, marker, reviewed bootstrap function bodies and user work/index. No source snapshots/copies/archives/manifests. Inspect in place. Managed provider database administration/privileged reads/replication remain outside application guarantees, not newly granted capabilities.

Area13 is installed as `20261109164121_owner_bootstrap.sql`; Owner remains unset. Native17.11 catalog confirms existing app_user_roles(user_id uuid,role_id text,assigned_at timestamptz), profiles username text with existing ASCII/case-fold uniqueness, staff disabled, staff.manage granted only Owner, no extra audit constraints beyond primary key. Current pending factor/account are not test fixtures and must stay unchanged.

## Exact database interface

New candidate `supabase/migrations/20261109165944_staff_management.sql`; prior installed migrations immutable.

Public SECURITY INVOKER wrappers (authenticated EXECUTE only), private SECURITY DEFINER counterparts, all empty search paths:

- `public.shopthie_staff_management_ready() returns boolean` / private `staff_management_ready()`.
- `public.shopthie_staff_target_lookup(p_username text,p_reason text) returns jsonb` / private `staff_target_lookup(text,text)`.
- `public.shopthie_staff_role_change(p_target uuid,p_username text,p_role text,p_revision integer,p_reason text) returns jsonb` / private `staff_role_change(uuid,text,text,integer,text)`.

Other proof/revision/audit helpers have no client EXECUTE. Revoke default/PUBLIC/unexpected execution, with effective all-role checks preserving the accepted provider-read baseline. Never add broad raw application grants or service-role bootstrap bypasses.

Target DTO **exactly** `{subject:string,username:string,role:'customer'|'admin',revision:number}`. Lookup returns DTO or JSON null; missing/self/Owner all return the same null. No list, prefix search, contact/status/factor/session/assurance details. Username grammar `^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$`; reject whitespace (no trimming). Lookup uses existing lower(username COLLATE C) uniqueness and returns preserved display case. Mutation binds target UUID and **exact display username returned by lookup**, not case-folded reassignment, under account-parent locking. Allowed reason enum `staff_assignment|account_security`. Desired role only opposite current Customer/Admin; never Owner/self/no-op.

### Authority and native evidence

Every RPC, including readiness, requires current auth.uid(), current active **Owner** membership, staff.manage/module/dependencies and native confirmed/nondeleted/nonbanned actor. Require genuine current AAL2 session bound to current verified TOTP, exact native session_id/factor/user, valid integer unexpired exp and recent integer TOTP AMR strictly within5minutes, no future timestamps, session validity and explicit UTC interpretation of auth.sessions.refreshed_at (timestamp without time zone). Staff-specific proof helpers: no dependency on optional owner_setup and no reuse of bootstrap's Customer-only proof path. Retain malformed-array, missing/future proof and factor/session mismatch rejection.

Grant additionally requires target active/confirmed/not-deleted/not-currently-banned and an existing verified native TOTP; lock selected user/factor and revalidate. No target recent session is required and no target enrollment is performed. Revoke may remove existing Admin access despite inactive/missing-MFA target; never change target account status or require grant eligibility to revoke. Native target absence denies.

### CAS, locks and rollback

Add `app_user_roles.role_revision integer not null default0 check >=0`. Guard INSERT/nonzero initial revision, immutable user_id and caller revision tampering; increment once on a genuine role change, reject integer overflow, preserve revision on unchanged role and set assigned_at on transition. Supported public writer uses UPDATE only. This detects ABA through supported role UPDATE transitions; trusted physical membership deletion/recreation is outside that guarantee, not claimed safe.

All audited lookup/mutations require Read Committed; readiness returns false outside it. Discover target without child tuple locking, then prelock actor/target account parents in UUID order before membership DML, with NOWAIT and bounded lock_timeout. Re-read current username/role/revision/authority after locking. Lock native users deterministically before sessions/factors; NOWAIT on required rows/explicit owned relations, revalidate proof/eligibility under locks and after audit. Do not add provider table-wide locks/DDL. Mandatory audit failure or post-audit binding/authority/role/revision/proof mismatch rolls everything back. Expected immutable facts must not be replaced by mutated UPDATE RETURNING values.

Error codes/messages: `42501/staff_management_denied`; `22023/staff_management_invalid_input`; `22023/staff_management_unchanged`; `P0001/staff_management_conflict`. Conflict returns no current record. No silent mutation retry.

Role changes govern fresh current-database application checks; they do not revoke provider sessions/JWTs or promise universal immediate revocation for already-authorized in-flight snapshots. Verify fresh former-Admin denial and measure/report a representative old-snapshot private-read case rather than claiming universal revocation. Do not redesign unrelated privileged RPCs or the Owner freeze to conceal that boundary.

### Audit

Same-transaction `staff.target.lookup` with outcome found/not_found and `staff.role.change` with outcome admin/customer. Store only actor UUID, matched target UUID (null for no-match), fixed reason/event/outcome and generated ID/time; never submitted username or contact/proof identifiers. INSERT RETURNING plus exact stored-row verification; suppression/rewrites/deletion/exception deny disclosure/mutation. Existing restricted audit viewer allowlist remains untouched: clearly document these events are recorded but not exposed by that viewer yet.

## Exact application interface

New `src/modules/staff-management/{types,policy,service,adapter,server,actions}.ts`, `components/staff-management-manager.tsx`, optional scoped stylesheet `src/app/staff-management.css`, route `src/app/(staff)/admin/staff/page.tsx`.

Types: `StaffReason`, `StaffTarget` as above; `StaffManagementPageState` ready `{status:'ready',subject}` or guest/mfa_required or denied/unavailable with generic message; `StaffManagementResult` **exact** `{status:'ready'|'not_found'|'success'|'conflict'|'error',message:string,record:StaffTarget|null}`. Decode strict exact keys/plain data properties, no accessors/prototype/symbol-bearing/expanded PII objects. Canonical UUIDs; revisions0..2147483647, mutation cannot increment maximum.

Services: `readStaffManagementPage(port)`, `lookupStaffTarget(port,form)`, `changeStaffRole(port,form)`. Transport: identity(), ready(), lookup({username,reason}), change({targetSubject,username,desiredRole,revision,reason}), optional enabledModules; RPC result `{data:unknown,error:unknown|null}`. Modules default profiles+staff. Early gate trusted active Owner, module validation, staff.enter and specialized native readiness; never invent a target role. Native lookup returns actual target facts for audited authorize('staff.manage') checks. **Change directly calls target-aware atomic native RPC after self eligibility/readiness; do not automatically issue another audited lookup just to fabricate early target facts.** Native mutation owns locked target authorization; validate exact subject/display username/desired role/revision+1 on return. Failure/conflict/uncertain/foreign/malformed result gives null record, generic messaging and explicit fresh lookup, not optimistic success.

Server/action exports: `getStaffManagementPageState()`, `checkStaffManagementSessionAction()`, `lookupStaffTargetAction(FormData)`, `changeStaffRoleAction(FormData)`. Request-local official clients and current identity, cookie writes through actions only, no global sessions or privileged administrative client.

Forms: lookup exactly expected_subject,username,reason; change adds target_subject,desired_role,revision,confirm_change=yes. Reject missing/duplicates/unknown/file values except framework $ACTION_ keys. expected_subject asserts server-derived actor only. No client actor/factor/time/status/Owner selector.

Component export `StaffManagementManager` props `{initial,checkAction,lookupAction,changeAction}`. Unchecked explicit confirmation, only opposite-role action, fixed eligibility/recording limitations. Fresh self-check/action denial (including observed Owner MFA expiry), account/subject change, pagehide, unmount/Activity/StrictMode cleanup clear target/inputs/confirmation/pending/error and invalidate late work. The boolean readiness DTO has no client proof deadline; native RPCs enforce actual proof expiry on each operation, not a fabricated client timer. Fresh same-subject self check may restore usability only; never auto-repeat audited lookups or mutations. Editing query/reason invalidates selected target; conflict/failure requires explicit lookup. Installed React lifecycle and desktop/mobile controls tests; no global motion changes or extra animation loop.

SSR route protects guest/MFA/denied states with existing shells/Suspense, no-store/private and no index/prefetch. Parent adds Owner-only gated navigation at /admin. Parent minimally exposes explicit Owner self-TOTP verification at AAL2 in existing SecurityManager; no new enrollment/removal or automatic challenge. Customer/Admin controls stay unchanged.

## Ownership and essential evidence

SQL worker: new migration + `tests/backend/database-staff-management.test.ts` and `tests/backend/staff-management-concurrency.py` (and dedicated new test helpers if needed). App worker: new module head files and policy/service/adapter/server tests only. UI worker: component/page/stylesheet + `tests/unit/backend-staff-management-ui.test.ts` only. Parent: shared permissions/tests, SecurityManager/MFA UI test, admin navigation, docs/integration. Do not edit another owner's files.

Strict vertical RED→GREEN with real command evidence. Embedded and signed independent-session fixtures must use actual ten installed migrations in place. **Correction to design note:** a pre-freeze Owner seed would make Area13 reject installation. Install the full ten-migration chain with zero Owners, then use the actual Area13 synthetic designation/consent/activation to create the fictional Owner before installing Area14; separately prove Area14 installs with zero Owners and future synthetic bootstrap still works. Never copy migration SQL or use hosted synthetic claims.

Essential SQL cases: Owner-only/current proof and target eligibility, allowed revocation without target MFA, exact name/UUID binding/rename, no Owner/self/no-op, reason/role/revision validation, ABA/stale/concurrent CAS, trigger tampering/overflow, mandatory audit/post-audit rollback, module disabled, native evidence/locks/races, all RPC/role grants/parity and unchanged bootstrap/Owner freeze. Native harness may import guarded infrastructure/Area13 fixture in place, not copy it or run a prototype. Verify signatures/runtime before execution, private socket/TCP off, bounded waits and confirmed shutdown. Fresh revoked-Admin access denial plus bounded old-snapshot observation; synthetic claims/SDK/React tests are not native JWT/OTP acceptance. One final bounded full Area14 SQL run and one exact-source native run per validation stage; no duplicate broad unchanged matrices. Parent build/typecheck/lint, focused affected unit/lifecycle/browser checks and one independent review before hosted schema-only write/readback.

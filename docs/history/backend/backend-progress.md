# Backend implementation progress

Implementation is authorized area-by-area. Email-sender setup, Stripe/payments, public signup activation and the unresolved teen policy remain deferred.

## Area 1 / B1 — complete; local checks and hosted schema readback verified

Implemented:

- Typed module registry: required identity/access/audit, explicit optional dependencies and unknown-module rejection.
- Central Owner/Admin/Customer grants; active membership, MFA, ownership, target restrictions, disabled modules, support-read audit obligations and scoped Admin audit checks. Missing/malformed assurance fails closed, matching SQL.
- Safe optional public configuration and blank `.env.example`: modern publishable keys only, no secret echoing and no public-signup enable override.
- Transactional migration `supabase/migrations/20261028145618_authority_foundation.sql`: private authority tables, default-deny RLS, minimal function grants, fixed Customer provisioning, current membership/module/MFA checks and self-only actor-context RPC.
- Always-rejecting registration-hook function. Installing it is NOT provider-hook attachment; no live signup protection is claimed until provider configuration is applied and tested.
- `test:backend` and dev-only PGlite for actual isolated embedded PostgreSQL execution.

Parent verification on the integrated source:

- `npm run test:backend`: **25 passed**, no failures/skips.
- `npm test`: **98 passed**, no failures/skips. This suite overlaps the TypeScript subset of the backend command; counts are not additive.
- Production build, lint (no warnings), TypeScript, formatting and whitespace checks pass.
- Earlier same-area Home/Shop/Pixel preview HTTP checks returned 200; no storefront components or routes were changed.

Focused read-only security review passed (`deleg_3c38b858`): no concrete security or logic defects found within the bounded B1 scope. The reviewer did not run tests or verify hosted/provider behavior. Parent executed the checks above; see `backend-area-1-review.json`.

### What those checks do NOT prove

PGlite executes real PostgreSQL SQL/roles/RLS. The minimal Supabase auth schema and injected claims are explicitly TEST fixtures, not GoTrue integration, JWT verification, real MFA enrollment or live email delivery. See `backend-database-foundation.md` for exact contracts and limitations.

Authority/audit storage and capability checks are not customer-data CRUD, real audited support views or staff-management mutations. Owner bootstrap/transfer/last-owner safeguards are later work, not silently completed by this migration.

## Hosted state and next prerequisite

The user authorized pausing `neomessage`; project `zpyplkyoodizqvpjoegg` was read back as INACTIVE. A dedicated `shopthie` project (`sjqpfsjgfzmcsshkdrmc`) was created in Personal/Singapore on the quoted $0/month Free plan and read back ACTIVE_HEALTHY. A real SELECT 1 succeeded. The reviewed authority migration was applied and its roles, module defaults, RLS, grants, trigger and history entry were read back. See `backend-supabase-setup.md`. No other existing project, billing plan, email sender, payment integration, commit, push or frontend deployment was changed.

The user saved native Auth settings in their dashboard. The real project `/settings` API independently confirmed public signup/anonymous users OFF and email/confirmation ON. Area 2 identity/session integration is now implemented and verified with a real controlled Supabase user; see `backend-area-2.md` and `backend-area-2-results.json`. The modern public key is in the ignored local environment only; no service key or management token was retrieved. Provider hook attachment remains pending, not claimed as protection.

No Docker/PostgreSQL/Supabase CLI was installed locally; the tests do not claim a full local Supabase stack.

## Area 2 — identity/session slice complete; earlier stopping point

Real controlled-account login displayed the verified test identity with the current database Customer role. A full reload retained the session. A simultaneous cookie-free request did not inherit that session or receive private identity data, and its response was no-store. HttpOnly/SameSite=Lax cookies were invisible to page JavaScript. Logout removed the app auth cookie; a subsequent protected-route request returned to login. The browser was left signed out.

Current acceptance: 110 unit tests, 37 backend checks (overlapping unit subset plus 16 embedded PostgreSQL checks), 16 desktop/mobile browser checks, build/static gates, a focused independent source-review PASS, and the separately recorded live-provider checks. No extra app-wide frontend QA cycle was added.

At its handoff the user-directed Area 2 stop was honored. The subsequent explicit authorization below reopened only one next profiles area; it did not authorize the entire B2 roadmap in `backend-blueprint.md`.

## Area 3 — customer profiles complete; stopped

After the Area 2 handoff, the user explicitly authorized one next bounded area and stopping afterward. The selected scope is customer-owned username/optional-phone profiles only, with no age collection. See `backend-profile-contract.md` and `backend-area-3.md`.

Implemented and accepted: self-only profile UI/services/RPCs, unique username, optional unverified phone/clearing, strict inputs/DTOs, current authority guards, revision conflicts and stale-editor identity assertions. Integrated acceptance: **119 unit tests, 60 overlapping backend checks including 30 real embedded SQL tests, 18 targeted desktop/mobile browser checks**, build/static gates and focused independent review PASS. Hosted migration `20261028181746_profiles` applied/read back; only optional profiles enabled. Real controlled-account save/reload/edit/phone-clear/conflict/draft/isolation/logout checks and desktop/mobile layout inspection passed. One synthetic profile remains, phone cleared; browser signed out. See `backend-area-3-results.json` for evidence and limits.

**Stopped after Area 3 as requested. No subsequent area is implicitly authorized.**

## Area 4 — saved addresses and geography complete; stopped

The user explicitly authorized the next bounded area after the Area 3 stop. Scope is the self-owned address book plus its geography reference—not MFA, staff, public signup or commerce. See `backend-address-contract.md` and `backend-area-4.md`.

Accepted: own address CRUD/default handling, cap 10, global revision/stale-editor protection, country/subdivision reference and manual fallback. **136 unit tests, 94 overlapping backend checks including 47 embedded SQL tests, 20 targeted desktop/mobile browser checks**, production build/static gates and focused source review PASS. Hosted `20261029031614_addresses` history/schema/permissions/reference fingerprint read back. Real controlled-account create/reload/edit/default/clear/delete/conflict/draft/isolation/logout and narrow mobile save passed. Synthetic addresses removed; retained book revision 6; browser signed out. See `backend-area-4-results.json`.

Separately authorized Vercel production public Supabase variables were saved and individually verified, without redeployment or uploading uncommitted code. See `backend-vercel-setup.md`. **At the Area 4 handoff, work stopped after addresses. The user subsequently authorized Area 5 below.**

## Area 5 — customer authenticator MFA implementation handed off; native activation verification deferred

The user explicitly authorized the next bounded area. Implemented self TOTP enrollment/challenge, pending cancellation and current-code removal under existing identity guards, plus private account-security UI and MFA-required login routing. No new SQL schema or provider configuration required. **167 unit tests, 125 overlapping backend checks including 47 embedded SQL tests, 22 targeted desktop/mobile browser checks**, production build and static gates passed. Official SDK cookie/session transitions are tested with explicitly synthetic provider fixtures, not claimed as native OTP/JWT acceptance.

Native read-only checks: real saved-vault login, account/security navigation, required backup acknowledgment, no unchecked setup mutation, cookie-free no-store isolation and narrow-mobile reachability passed. Hosted readback still has **zero verified and zero pending factors**. No native MFA activation/removal has been performed. The user explicitly chose to keep the controlled login unchanged and hand off with live MFA verification pending; do not initiate enrollment to close this area. Focused independent source review PASS, no blocking findings (`backend-area-5-review.json`). **Bounded implementation handed off; stopped after Area 5. Native activation/removal remains explicitly uncertified.** See `backend-area-5.md`, `backend-area-5-results.json` and `backend-mfa-contract.md`.

At the Area 5 handoff no staff work had started. The user subsequently authorized Area 6 below; signup, SMTP, commits, pushes and deployment remain untouched.

## Area 6 — staff authenticator readiness and protected entry handed off; native privileged verification deferred

The user explicitly authorized this next bounded area. Active Owner/Admin can set up/challenge their own TOTP; shared application and native SQL authority both require AAL2 plus a current verified TOTP. `/admin` exposes only self role/readiness, not customer data, role management or an operational dashboard. `staff.enter` is identity-only; staff/support tools remain disabled.

Initial independent review found a cancellation/verification race and acceptance of empty factor_type in mixed evidence. Both corrected with observed RED→GREEN regressions; the safe scope deliberately excludes **all staff unenrollment, including pending cancellation/restart**, rather than relying on another non-atomic check. Customer Area 5 behavior unchanged. Independent targeted re-review `deleg_bfd708a7` PASS, no remaining findings.

**185 unit tests, 148 overlapping backend checks including 52 embedded SQL tests, 24 targeted desktop/mobile browser checks**, build/types/lint/format/whitespace passed. After native history alignment, all 52 SQL checks passed again. Native Customer denial/no staff link/no private role output, cookie-free no-store isolation, mobile reachability and logout passed. These do not prove native staff OTP/JWT behavior.

Hosted migration **`20261029113028_staff_entry`** applied once and read back: self-only zero-argument RPC, invoker/definer boundary, empty search paths, authenticated-only execution, no raw private-table access, Owner/Admin-only identity capability, live TOTP condition installed. Zero staff memberships, zero verified and **one pre-existing pending factor** remain unchanged. Browser left signed out; no real MFA enrollment/removal, role promotion, Owner bootstrap, source commit/push or frontend deployment. See `backend-area-6.md`, `backend-area-6-results.json`, `backend-area-6-review.json` and `backend-staff-entry-database.md`.

**At the Area 6 handoff work stopped. The user subsequently authorized Area 7 below. Native Customer activation/removal and privileged staff MFA acceptance remain deferred, not inferred from fixtures.**

## Area 7 — audited exact Customer lookup handed off; privileged native acceptance deferred

The user explicitly authorized the next bounded area. Active Owner/Admin with AAL2 and current verified TOTP can submit an exact username and fixed reason to `/admin/customers`. Only Customer ID/username/status or no-match can return; staff targets excluded. Read and minimal audit insert are one native operation; audit failure returns no DTO. No email/phone/address, listing/export, account status mutation, staff management, private support or audit-list UI.

Only dedicated `customer_lookup` module enabled (profiles/access/audit dependencies); existing Owner/Admin capability grants preserved and `customer.lookup` remapped to it. Broader staff/support modules remain disabled. Native readiness gates the form/link; no private client caches, automatic lookups or stale-result retention. Independent read-only source review `deleg_3a9c53f3` PASS with no blocking findings; optional permanent enum-fixture suggestion recorded, not a release blocker.

**203 unit tests, 181 overlapping backend checks including 67 SQL checks, 26 targeted desktop/mobile browser checks**, build/types/lint/format/whitespace passed. Historical foundation fixture expectations remain pre-lookup; added full-current registry/SQL parity instead of weakening checks. All 67 SQL checks passed again after hosted history alignment.

Hosted **`20261029121812_customer_lookup`** applied once and read back: four exact RPC/helper signatures, invoker/definer boundaries, fixed empty search paths, stable readiness/volatile audited lookup, authenticated-only execute, Owner/Admin grants, no raw private table client DML, dedicated module only. Native unidentified-role calls fail without injected claims or audit rows. Real unchanged-Customer denial/no form/no DTO, cookie-free no-store, 320px reachability and logout/zero cookies passed. Privileged source/SQL/UI fixture results are not native staff acceptance.

Post-apply native counts unchanged: zero staff memberships, zero verified, one pre-existing pending factor and zero audits. No account role/MFA changes or Owner bootstrap. Browser left signed out. No staging/commit/push, paid service, signup/email activation, frontend deployment or later area. See `backend-area-7.md`, `backend-area-7-results.json`, `backend-area-7-review.json` and `backend-customer-lookup-database.md`.

**At Area7 handoff work stopped; the user subsequently authorized Area8 below. Privileged native lookup/MFA acceptance remains deferred.**

## Area 8 — Customer application access handed off; native privileged writes/concurrency deferred

The user authorized this next bounded area and resume after interruptions. Verified active Owner/Admin may explicitly review and suspend/reactivate a current Customer's **application access** only: required reason/confirmation, native-loaded target facts, revision CAS and transactional audit. Never self/staff targets, role/MFA/provider ban/session changes. Current active-account guards deny suspended accounts' protected application data; public browsing remains public.

Only isolated customer_status module enabled, dependencies lookup/access/audit and preserved Owner/Admin grants; broader staff/support off. Integer status_revision auto-bumps on real transitions and rejects tampering/overflow. Lookup/target serialization uses ordered parent locks, writer participation and post-audit actor/Customer rechecks. Trusted admin writers MUST prelock parents before child DML; arbitrary child-first writers can deadlock. True multi-session acceptance remains deferred, not inferred from single-connection cascade/hook tests.

React Activity/browser/account changes discard old records and late responses. A development StrictMode replay bug found in initial review was reproduced/fixed using current same-subject status capability before enabling an empty panel. No automatic target queries/mutations/retries. Independent correction re-review `deleg_515bf0a4` PASS; no remaining blocking findings.

**223 unit tests, 214 overlapping backend checks including 80 SQL tests, 26 targeted desktop/mobile browser checks**, corrected production build and static gates passed. All 80 SQL tests passed after native filename alignment. Actual unchanged-Customer denial/no controls, 320px reachability, no-store isolation, logout/zero cookies passed. Privileged UI/SDK/SQL fixtures are not native JWT/OTP/write acceptance.

Hosted **`20261029165555_customer_status`** applied once after review, then signatures/ACLs/paths/volatility, revision/trigger metadata, module/dependency/grants and lookup lock/recheck read back. Raw anon/authenticated private-table DML denied. Unidentified native read/change correctly denied without claims or writes. Native postcounts unchanged: zero staff memberships, zero verified, one pre-existing pending factor, zero suspended accounts/audits and all revisions0. No actual account status/role/MFA changes or Owner bootstrap for testing; browser signed out. See `backend-area-8.md`, `backend-area-8-results.json`, `backend-area-8-review.json`, `backend-customer-status-database.md`.

**At Area8 handoff work stopped; the user subsequently authorized Area9 below. Native privileged writes/MFA and true multi-session concurrency remain unverified.** No staging/commit/push/frontend deployment, paid services or signup/email activation.

## Area9 — restricted operational history handed off; native privileged staff/MFA/concurrency deferred

Authorized as the next bounded area; only existing audit.read remapped to optional audit_view with access/audit dependencies and preserved Owner/Admin grants. Current active confirmed verified-TOTP+AAL2 staff only: Admin actual own actor, Owner supported-all. Read-only `/admin/audit`, explicit fixed20 pages/eligible21st lookahead, exact six-microsecond exclusive timestamp+UUID cursor. Only implemented lookup/status operations, fixed labels/opaque IDs/UTC; no profile/contact data, export, editing, retention or complete-security-log claim. Required recording stays on even when viewer off; broad staff/support remain off.

Actor-only SHARE lock with fresh final authority/role recheck; no reader writes. Runtime exact projection/scope/order/cursor validation and actual installed React development StrictMode/prod+dev Activity/browser lifecycle regressions passed: old rows/cursors/pending/late responses discarded, only self capability renews automatically, never event queries/retries.320px controls/IDs usable. No production-volume or true multi-session claim; existing audit primary-key index unchanged.

Parent integrated **245 unit tests,251 overlapping backend checks including95 SQL tests,22 affected desktop/mobile browser checks**, build/type/lint/format/whitespace passed. Independent **deleg_b1ca74bd PASS36** focused checks, no blocking findings. Earlier deleg_62bd00ad rate-limited without verdict; not approval. Earlier worker404 was stale preview, resolved by build/browser pass.

Hosted **20261030012105_audit_view** applied once after review and user-requested approval re-prompt; first prompt timed out without execution. Exact history/4 signatures/ACLs/paths/volatility/modules/dependencies/grants/raw denial/reader checks/index/count readback verified; local filename aligned without SQL changes, all95 SQL checks rerun/pass. Actual unchanged Customer saw safe denial with0controls/events/runtime errors;320px no overflow,49px logout, signout0app auth cookies. Native no-subject readinessfalse/read denied without injected claims/writes. Final staff0/verified0/pending1/changed accounts0/audits0; no real role/status/MFA changes or Owner bootstrap.

See backend-area-9.md and its results/review, backend-audit-view-contract.md and database companion. **Stopped after Area9. Native positive privileged staff/MFA and true multi-session acceptance remain deferred; no next area implicitly authorized.** No staging/commit/push/frontend deployment, paid service, public signup/email activation or source-copy workaround.

## Area 10 — audited profile support installed

Selected Customer optional unverified phone can be disclosed only through explicit profile-help request by current verified Owner/Admin, with mandatory transactional audit and strict selected-subject/username binding. No email/address, export, editing or staff-role controls. Dedicated profile_support module and staff-only permission; broader support/staff remain off, required audit on. Audit history exposes event categories and opaque IDs, not phone or username.

Independent review deleg_4950ac9a passed 106 focused checks. Integrated 270 units, 302 overlapping backend and 22 browser checks passed with build/static gates. Hosted migration **20261104120706_profile_support** applied once on November 4, 2026, after the user authorized continuation; function ACLs, paths, grants, modules and unchanged account counts read back. Local filename aligned, 121 SQL tests passed. No-subject readiness false/read denied in a rolled-back probe. Positive native staff/MFA and independent-session concurrency remain deferred; no real account status/role/MFA mutation for acceptance. Current frontend not deployed. See backend-area-10.md.

## Area 11 — temporary Owner freeze installed

The user approved the restrictive interim Owner freeze and explicitly selected hosted application after correction review. **20261104143127_owner_freeze** installed once on November 4, 2026. No Owner creation/promotion/removal/demotion or Owner application-account suspension/deletion; zero existing Owners remain zero, with no bootstrap or staff-management API. Ordinary fresh Customer transactions remain supported. Old pre-cutover Repeatable Read/Serializable guarded writes intentionally fail closed and require rollback/fresh transaction.

Independent final correction review **deleg_6006267f PASS**, after historical ACL/visibility and ownership/replication findings were fixed with observed RED→GREEN. **270 unit tests, 312 overlapping backend checks, 10 included Owner-freeze embedded regressions, 48 real local PostgreSQL independent-session checks** passed. The initial broad parallel command timed out; bounded-concurrency rerun completed312/312. Local signed PostgreSQL18.6 uses synthetic Auth; hosted PostgreSQL17.11 catalog independently verified, not native positive Owner/MFA/provider-deletion acceptance. No frontend/motion changes.

Native readback confirms one private marker row, four ENABLE ALWAYS guards, postgres ownership, security-definer helpers with empty search paths, no nontrusted marker mutation or guard execution, unchanged modules and staff0/Owners0/verified0/pending1/changed accounts0/audits0. Local migration filename aligned without SQL changes; all131 SQL checks passed after alignment, production build/static gates passed, and five guest HTTP route checks passed with no-store streamed staff login redirects. Trusted schema/guard operators remain outside the guarantee. See backend-area-11.md/results/review and backend-owner-freeze-database.md. **Stopped after Area 11; no next area implicitly authorized.**

## Area 12 — design/local testing handed off; PARTIAL feasibility, bounded review passed

The user selected **design and test only**, a dedicated Owner identity designated later, exactly one initial Owner, and both lost-authenticator recovery and Owner-account replacement. No live identity, role/status/MFA/session changes, hosted migration, production UI/API or deployment is authorized. The installed Area11 freeze remains unchanged. See `backend-owner-bootstrap-contract.md`, `backend-owner-bootstrap-design.md` and `backend-area-12-results.json`.

Parent rerun of `spikes/012-owner-bootstrap/runner.py`: **43 local assertions passed**, signed PostgreSQL18.6/private socket/non-superuser guard owner, nine installed migrations read in place, server stopped. Existing MFA policy/service checks **15 passed**. The narrow renewed-marker bootstrap/replacement protocol passed; unsafe no-renewal/DELETE-reinsert comparisons failed the intended invariant. Important limitation: a synthetic already-open Repeatable Read transaction retained private-read access after factor deletion, although fresh calls denied. Counts include these measured limitations, not43 security guarantees. Native proof/consent, in-flight containment and production operator/audit/provider integration remain blocked. Previous review `deleg_a179b5ce` was rate-limited without a verdict. its cleanup findings were corrected; five RED→GREEN lifecycle regressions now pass, including truthful interruption reporting, and the corrected43-check fixture rerun again completed with verified server shutdown. Exact signed dependencies were restored after the historical scratch cache expired; no system installation or hosted connection was performed. Review `deleg_694ac2f7` found an interruption-reporting defect; it was reproduced and fixed without production changes. Final bounded correction review `deleg_20663be6` passed for local evidence/lifecycle correctness, with no remaining findings in that scope. **Stopped after Area12 design/testing; no follow-on area or activation is implicitly authorized.** No production activation or completed native recovery acceptance is claimed.

## Area 13 — reviewed and installed; Owner unset (historical implementation checkpoints below)

The user authorized first-Owner setup implementation and local verification, not live activation. Protected `/account/owner-setup` uses current self-MFA, explicit consent, minimal opaque intent/expiry and lifecycle-safe UI; no application endpoint grants Owner. Candidate `20261106020000_owner_bootstrap.sql` implements closed-by-default designation, native-backed proof/session/factor checks, mandatory audit, private trusted-operator one-time activation, durable tombstone, restored restrictive freeze and marker renewal. No real identity selected or promoted, no hosted migration or deployment.

Parent verified **289 unit tests, 131 historical SQL tests, 55 corrected candidate SQL tests, five runner lifecycle tests**, build/static gates and actual desktop/mobile guest redirect/no-store checks. Positive UI/SDK/SQL data is synthetic, not native JWT/OTP acceptance. Initial independent review found NULL function configuration rejection was incomplete; corrected with tests-first metadata checks. Effective private-schema CREATE also now rejects unsupported namespace baselines. Final independent correction review **deleg_9b1c5470 PASS**, no outstanding findings:28 focused correction tests,31 corrected-source independent-session checks and5 lifecycle tests passed, with complete=true/serverStopped=true and verified executable provenance. PostgreSQL18.6 local fixtures do not certify hosted17.11 JWT/OTP/GoTrue behavior; original failed review remains in review history. See `backend-area-13.md`, results/review and database contract. User-staged Area12 index/work preserved. **Stopped after implementation handoff.** Installation, actual dedicated Owner designation/activation and native participation require separate authorization; no next area is implicitly authorized.

### Area 13 installation follow-up — compatibility review complete, installation still blocked

The user approved **migration installation only; leave Owner unset**, paused and resumed that scope. Native timestamp preflight required a reviewed SQL/fixture correction:56 candidate SQL tests passed; `deleg_6c3c6dbc` passed2 focused cases and31 exact-source local independent-session checks. The later single configured-handler apply attempt returned no confirmed success; independent readback confirms nine prior migrations, no bootstrap objects/module, zero Owners/staff/audits and unchanged account/factor/freeze counts. The original RPC error detail was not retained; no claim is made that a specific remote error was captured.

Catalog-only review, separately authorized as **no live role/account changes**, found `supabase_read_only_user` and `supabase_etl_admin` inherit global reads and have BYPASSRLS; ETL has additional platform replication/DDL capabilities. The current candidate's strict role/table-ACL predicates reject this supported provider baseline. No grants were changed and no name-based exemption was added. `backend-owner-bootstrap-managed-roles-review.md` proposes a capability-specific managed-service trust boundary while preserving marker-owner/superuser-only bootstrap operators; this proposal is not implemented or installation-approved. Stop gate: user decision on that boundary/local adaptation, followed by testing/review and new installation approval as applicable. See `backend-owner-bootstrap-installation.json` for current evidence. No next area or real Owner activation is authorized.

### Current local compatibility adaptation — complete, tested and independently reviewed

The latest user **continue** authorized local implementation under the documented provider-administration exclusion, not another hosted write. The candidate now captures eight private role/group identity pins (or zero when neither provider role exists), revalidates attributes/exact grant graph and permits only the validated pair's existing reads; operator identity and all non-read controls stay restrictive. SHARE NOWAIT protects the baseline relation before use. Worker full65-case SQL run passed with all56 earlier cases retained; parent exact-source PostgreSQL18.6 fixture passed48 session checks with verified shutdown, five lifecycle regressions and current typecheck/build. The read-only hosted graph/attribute preflight matches the expected baseline; bootstrap/baseline remain absent with zero Owners/staff/audits and unchanged freeze. Independent review `deleg_2b5bd448` passed with no findings, independently rerunning9 focused tests and48 exact-source session checks with verified shutdown (overlapping counts, not additive); source-bound review is persisted. No installation retry, real role/account/MFA/session changes, Git mutation or deployment. See `backend-owner-bootstrap-managed-roles.md` and results; current installation needs fresh approval after passing review.

### Areas 13–14: hosted schema installed; native acceptance pending

**Current Area 14 readback:** Supabase reports `ACTIVE_HEALTHY`; `20261109165000` and `20261109165944` are recorded and all 14 installed function bodies defined by those two files match the local SQL. Staff management is enabled for Owners only, support remains disabled, `role_revision` and the role guards are installed, and the three staff RPCs grant execution to `authenticated` but not `anon` or `service_role`. There are zero Owners and zero Admins. The focused local bootstrap/staff SQL suites passed 79/79. The rejected attempts below are historical. Real first-Owner setup and native approval/role-change acceptance remain separate from schema installation.

The user granted test-phase implementation latitude and asked to proceed. The reviewed corrected source was installed once as native version `20261109164121`, independently read back and renamed locally without byte changes; tests/harness references were aligned. All13 installed function bodies match, ACLs/search paths/timeouts are expected, control is undesignated with empty approval history/intents, provider pins8, Owners/staff/audits0, one unchanged application account and existing pending factor, marker1/fourALWAYS guards. Parent completed full65 SQL and48 local session checks again after alignment, with verified shutdown. No real Owner/account/MFA/session action, commit/push or deployment. See `backend-owner-bootstrap-installation-current.json`; prior pending/blocked notes are historical, not current install status.

The user explicitly selected **Owner-only Admin staff management, preserving the Owner freeze** for Area14. The application and candidate migration are implemented locally. All 437 backend checks passed, including the focused browser fixtures. The exact SQL passed 13 checks on a private PostgreSQL 18.7 fixture with independent sessions and synthetic Auth; shutdown confirmed. Fresh former-Admin calls were denied, but an already-open Repeatable Read transaction retained its previous audit-view snapshot. Typecheck, lint, formatting and production build passed. Supabase reported `INACTIVE` at the last check and the Area14 migration was not applied. No real staff changes, commit, push or deployment. See `backend-area-14-results.json`.

The initial independent review found two issues: the migration rejected the expected non-inheriting gateway role switch and could surface unexpected audit errors. Both regressions failed on the original candidate and passed after correction: 12 embedded SQL tests and 14 independent PostgreSQL checks passed, with shutdown confirmed. Independent re-review `deleg_f9fb443d` passed both corrections locally. Before installation, confirm the hosted `authenticator` role, direct `authenticated` grant options (SET true, INHERIT false, ADMIN false), effective RPC privileges, and absence of unexpected membership paths. Hosted catalog preflight remains blocked while Supabase is inactive.

## Remaining roadmap — not accepted / not implemented

- Remaining B2 acceptance: native customer MFA enrollment/challenge/removal with secure user participation; implementation candidate exists but this acceptance is not yet claimed. Profiles and addresses remain accepted within their bounded contracts; public launch remains gated.
- Remaining B3: native privileged read/write/MFA acceptance, approved first-Owner installation/activation, staff pending-setup cleanup/recovery, Owner transfer/recovery and any replacement of the temporary freeze with flexible last-active-Owner protection, staff management and broader audited private support-data tools. Local first-Owner code, minimal self-entry, exact audited lookup, Customer application-status controls, restricted operational history and bounded profile-support phone reads exist; broader privileged tools do not. Local independent-session evidence does not certify native provider behavior.
- B4: email delivery, age/teen safeguards, privacy/retention and public-account readiness.

Public signup and recovery remain gated. No SMTP sender, provider-hook attachment, payments, real account role promotion, broader staff-management/private-support tools, commits, pushes or production frontend deployment were added. Local first-Owner setup is described above; it has not been activated on hosted data. The core public storefront and local cart/wishlist behavior remain intact; navigation includes a stable Account link.

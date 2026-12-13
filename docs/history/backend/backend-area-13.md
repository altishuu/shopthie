# Area 13 — first-Owner setup implementation

**Status: installed and independently read back; Owner unset.65 SQL tests,48 local session checks and independent review PASS. No real activation or frontend deployment.**

The later test-phase authorization approved finishing installation. Hosted version is `20261109164121`; local SQL was renamed to `supabase/migrations/20261109164121_owner_bootstrap.sql` with reviewed content unchanged. All13 installed function bodies match the reviewed source; control is undesignated, intents0, provider pins8, Owners/staff/audits0, account/factor counts unchanged and marker1/fourALWAYS guards preserved. Full65 SQL cases and48 local session checks passed after alignment. See `backend-owner-bootstrap-installation-current.json`. User selected Owner-only Admin staff management as Area14; real account/Owner/MFA changes remain out of scope for development QA.

The initial continuation authorized the local-only adaptation under the explicit provider-administration boundary, before the later installation approval above. The installed source pins/validates the full provider baseline, permits only existing read-all/SELECT paths and preserves separate operator identity and every non-read guard. Production build/typecheck pass; see `backend-owner-bootstrap-managed-roles.md`. No real Owner action was performed.

Historical installation follow-up: the native timestamp correction passed56 candidate SQL tests and bounded review `deleg_6c3c6dbc` (2 focused/31 local session checks). One configured-handler install attempt returned no confirmed success; independent readback confirmed no migration or partial objects. The following catalog-only compatibility review found provider principals outside the old boundary and proposed a managed-service adaptation. That review authorized no patch/retry at that time; the later user continuation authorized the local patch described above, not hosted installation. See `backend-owner-bootstrap-installation.json` and the historical `backend-owner-bootstrap-managed-roles-review.md`.

## Delivered

- `/account/owner-setup`: protected self-only setup, optional challenge of an already enrolled authenticator, explicit unchecked consent and opaque intent/UTC expiry. Consent does **not** activate Owner access. No automatic consent, activation or mutation retry.
- Request-local server actions use current official self-MFA context. Forms cannot select another actor, factor, session, proof time or desired role. Strict shared wire decoding preserves canonical six-fractional-digit timestamps; malformed/foreign/uncertain results disclose no intent or provider diagnostics.
- Lifecycle cleanup clears transient inputs, confirmation, intent and pending responses. Installed React production/development StrictMode and Activity tests cover restoration and late work; scoped 320px/desktop controls remain usable. Shared motion architecture is unchanged.
- Candidate `20261106020000_owner_bootstrap.sql`: closed by default, no designated identity, narrowly enabled `owner_setup` and Customer-only audited self-request permission. Trusted database operator designation and separate exact-bound one-time activation; no application API grants ownership.
- Native-backed SQL proof uses current UID, current AAL2 session, current verified TOTP, recent integer AMR and bounded token/session/proof expiry. Mandatory audits and native row locks, durable consumed tombstone, exact restored freeze guards and marker storage renewal. Ordinary fresh Customer operations remain supported.

## Verification

| Check | Verified result |
| --- | --- |
| Application unit suite | 289 passed, 0 failed |
| Historical SQL fixtures | 131 passed, 0 failed; explicitly pinned to earlier areas |
| Corrected candidate SQL suite | 65 passed, 0 failed after managed-role compatibility adaptation; all56 previous cases retained |
| Runner lifecycle | 5 passed |
| Current corrected-source independent sessions | 48 passed, complete=true/serverStopped=true; exact ten-migration chain/provider-shaped role fixture |
| Historical independent correction review | PASS for pre-managed-role source;28 focused tests overlap the earlier55-case checkpoint |
| Current managed-role independent review | PASS `deleg_2b5bd448`, no findings;9 focused/48 local session checks independently rerun, not additive; not installation approval |
| Static gates | Project lint/typecheck and affected formatting passed after correction |
| Production application build | Passed; includes new protected route; application source unchanged by later SQL-only correction |
| Built guest routing | Desktop/mobile redirect to login, private no-store, no private controls, no overflow/runtime errors |
| Positive UI/action tests | Fictional DTO/SDK fixtures; not native JWT/TOTP acceptance |

Initial independent review found NULL function configuration could bypass a required metadata rejection. Tests-first correction makes required matches NULL-safe and retains exact guard/wrapper configuration checks. A bounded harmless fixture also demonstrated why private-schema ownership alone is insufficient; effective untrusted CREATE now rejects at installation/runtime, including PUBLIC and inherited roles. Rejections preserve membership, intent/control, audits, marker and trigger state. Final independent correction re-review `deleg_9b1c5470` passed with no outstanding findings. Original failed review is retained under priorReviews in `backend-area-13-review.json`, not silently relabeled as approval.

The correction worker's final report was unavailable after its edits had landed. Parent inspected those files and independently ran the entire corrected55-test SQL suite, project lint/typecheck and affected formatting successfully; no worker completion claim substitutes for execution or final review.

## Boundaries and next gate

No hosted migration is installed. No real designation/promotion, account/status/MFA/session change, provider Auth DDL, signup/email configuration, payment, source commit/push or frontend deployment was performed. The user's work/index is preserved. Existing hosted freeze remains the baseline; this work does not activate its local bootstrap candidate.

Local independent sessions use authenticated executable packages, PostgreSQL18.6 and synthetic provider-shaped Auth/session data/claims under a non-superuser BYPASSRLS app owner. Hosted catalog17.11 and native JWT/OTP/GoTrue behavior are separate evidence; positive native acceptance remains deferred. Recovery, Owner replacement, staff management and universal immediate lost-factor revocation are not implemented here.

Original implementation reviews are retained as historical evidence. The user subsequently approved migration-only installation, then catalog-only compatibility review, then the local-only adaptation. Current local implementation/testing and independent review are complete with no findings; no hosted retry occurred. New installation approval is required for the changed boundary after passing review. Selecting/activating a dedicated real Owner remains separately gated. Installation alone selects nobody and grants no Owner role; earlier reviews are not certification of current managed-role source or native activation.

See `backend-owner-bootstrap-implementation-contract.md`, `backend-owner-bootstrap-database.md`, `backend-area-13-results.json` and `backend-area-13-browser-results.json`.

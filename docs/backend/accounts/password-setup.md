# Shopthie password setup operations

The `/password-setup` page accepts an email address, the short email OTP, and a new password. The browser submits explicitly to the same-origin `/api/password-setup` endpoint. There is no public email-send or reset endpoint here; public signup remains disabled. The endpoint accepts only same-origin form POSTs and only `invite` or `recovery` verification types. It validates the form before invoking Supabase, uses the installed Supabase JS client's email `verifyOtp` followed by `updateUser`, and keeps its Auth client nonpersistent and separate from the app's cookie session. It then locally signs out the temporary setup session where possible. Failure responses are generic; never add logging or telemetry for submitted fields or provider error bodies.

## Supabase dashboard template setup (production operator action)

Do not change production configuration/accounts as part of code delivery. When explicitly preparing deployment, in Supabase Dashboard > Authentication > Email Templates, customize both **Invite user** and **Reset password** templates to show the one-time code with the template variable `{{ .Token }}` and direct users to the static page `https://<your-approved-shopthie-origin>/password-setup` (no token, token hash, or other secret in its URL). Preserve the appropriate invite/recovery wording. Configure the approved Site URL / redirect allow-list consistently; these messages deliberately use no secret-bearing redirect URL.

Supabase Auth's email OTP verification supports the `invite` and `recovery` types used by the installed SDK. Keep the template's OTP value intact and ensure the message actually renders it. This flow does not support signup or email-change OTP types. Validate template behavior in a non-production Supabase project before rollout; dashboard settings and deliverability are not verified by this repository test.

## User and stale-code sequence

1. Open the static setup page from the invitation or recovery email, manually type the same account email and the code shown in that email, choose the matching message type, and set/confirm a password.
2. If the code expired, was already used, or does not match, the form gives a generic failure. Use the normal trusted operator/admin workflow to issue a fresh invitation or use Supabase's standard recovery email workflow, then return to the static page with the new code. This page cannot send another email.
3. After success the temporary setup session is locally discarded. Go to `/login` and sign in with the new password. Existing MFA enrollment and sign-in challenges remain in force; complete the existing MFA step when prompted.

No deployment, dashboard edit, account mutation, or email delivery is performed by this feature.

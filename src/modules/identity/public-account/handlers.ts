import "server-only";
import { disabledEmailDelivery, type EmailDelivery } from "./email-delivery.ts";

export type RegistrationPolicy = "closed" | "invite-only" | "open";
export type PublicAccountAction = "signup" | "recovery";
export type ChallengeVerifier = {
  verify: (input: { token: string; action: PublicAccountAction }) => Promise<boolean>;
};

const confirmationDestination = "/auth/confirm-signup";
const recoveryDestination = "/auth/recover-account";
type CustomerEnrollment = Readonly<{
  email: string;
  username: string;
  password: string;
  role: "customer";
  b8UsernameImmutable: true;
  confirmation: "required";
  destination: typeof confirmationDestination;
}>;

type RecoveryAccount = { subject: string; role: unknown; status: unknown; confirmed: unknown };
type RecoveryProof = { subject: string; purpose: unknown; used: unknown; expired: unknown };
type RecoveryAuthority = {
  findAccount: (email: string) => Promise<RecoveryAccount | null>;
  issueLink: (input: {
    subject: string;
    destination: typeof recoveryDestination;
  }) => Promise<string | null>;
  verifyLink: (token: string) => Promise<RecoveryProof | null>;
  findAccountBySubject: (subject: string) => Promise<RecoveryAccount | null>;
  // The Auth adapter must atomically recheck proof, subject and current Customer authority,
  // then consume the proof and update credentials. Do not split this into client calls.
  redeemLink: (input: { token: string; subject: string; password: string }) => Promise<boolean>;
};

export type PublicAccountPorts = {
  origin: string;
  challenge: ChallengeVerifier;
  invitation: { verify: (input: { email: string; proof: string }) => Promise<boolean> };
  auth: {
    // Auth owns credentials, uniqueness, immutable identity and first sign-in after confirmation.
    issueConfirmation: (input: CustomerEnrollment) => Promise<string | null>;
    recovery: RecoveryAuthority;
  };
  email?: EmailDelivery;
};

type Policy = { registration: RegistrationPolicy; recovery: boolean };
const signupFields = ["email", "username", "password", "adultAttestation", "turnstileToken"];
const emailPattern = /^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+\.[^\s@\p{Cc}]+$/u;

function reply(status: number, result: string, message?: string) {
  return Response.json(
    { status: result, message },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

async function readFields(request: Request, origin: string, allowed: string[]) {
  if (
    request.method !== "POST" ||
    request.headers.get("origin") !== origin ||
    new URL(request.url).origin !== origin ||
    request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !==
      "application/x-www-form-urlencoded" ||
    !request.body ||
    request.bodyUsed ||
    request.body.locked
  )
    return null;

  const reader = request.body.getReader();
  try {
    let bytes = 0;
    let text = "";
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 16_384) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    const decode = (value: string) => decodeURIComponent(value.replace(/\+/g, " "));
    const values = new Map<string, string>();
    for (const pair of (text + decoder.decode()).split("&")) {
      const separator = pair.indexOf("=");
      if (separator === -1) return null;
      const key = decode(pair.slice(0, separator));
      if (!allowed.includes(key) || values.has(key)) return null;
      values.set(key, decode(pair.slice(separator + 1)));
    }
    return values;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function validEmail(email: string | undefined): email is string {
  return (
    typeof email === "string" &&
    email.length <= 254 &&
    email === email.trim() &&
    emailPattern.test(email)
  );
}

function validPassword(password: string | undefined): password is string {
  return typeof password === "string" && password.length >= 12 && password.length <= 128;
}

function eligibleCustomer(account: RecoveryAccount | null): account is RecoveryAccount {
  return Boolean(
    account &&
    typeof account.subject === "string" &&
    account.subject &&
    account.role === "customer" &&
    account.status === "active" &&
    account.confirmed === true,
  );
}

function normalizeUsername(value: string) {
  const trimmed = value.trim();
  return /^[A-Za-z0-9][A-Za-z0-9_-]{2,29}$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

async function allowed(check: () => Promise<boolean>) {
  try {
    return (await check()) === true;
  } catch {
    return false;
  }
}

function fixedDestination(link: string, origin: string, path: string) {
  const url = new URL(link);
  return url.origin === origin && url.pathname === path && !url.username && !url.password;
}

export function createPublicAccountHandlers(
  { registration, recovery }: Policy,
  ports?: PublicAccountPorts,
) {
  const emailDelivery = ports?.email ?? disabledEmailDelivery;
  return {
    async signup(request: Request) {
      if (!ports || (registration !== "invite-only" && registration !== "open"))
        return reply(503, "unavailable");
      const inviteOnly = registration === "invite-only";
      const fields = await readFields(
        request,
        ports.origin,
        inviteOnly ? [...signupFields, "invitation"] : signupFields,
      );
      const email = fields?.get("email");
      const username = normalizeUsername(fields?.get("username") ?? "");
      const password = fields?.get("password");
      const proof = fields?.get("invitation");
      const token = fields?.get("turnstileToken");
      if (
        !validEmail(email) ||
        !username ||
        !validPassword(password) ||
        fields?.get("adultAttestation") !== "yes" ||
        !token ||
        token.length > 2048
      )
        return reply(400, "rejected");
      if (
        inviteOnly &&
        (!proof ||
          proof.length > 2048 ||
          !(await allowed(() => ports.invitation.verify({ email, proof }))))
      )
        return reply(400, "rejected");
      if (!(await allowed(() => ports.challenge.verify({ token, action: "signup" }))))
        return reply(400, "rejected");
      if (!(await allowed(() => emailDelivery.isAvailable()))) return reply(503, "unavailable");

      try {
        const link = await ports.auth.issueConfirmation(
          Object.freeze({
            email,
            username,
            password,
            role: "customer",
            b8UsernameImmutable: true,
            confirmation: "required",
            destination: confirmationDestination,
          }),
        );
        if (link && fixedDestination(link, ports.origin, confirmationDestination))
          await emailDelivery.send({ to: email, purpose: "confirmation", link });
      } catch {
        // Do not disclose site/provider failures, collisions or recipient details.
      }
      return reply(202, "accepted");
    },
    async recover(request: Request) {
      if (recovery !== true || !ports) return reply(503, "unavailable");
      const fields = await readFields(request, ports.origin, ["email", "turnstileToken"]);
      const email = fields?.get("email");
      const token = fields?.get("turnstileToken");
      if (
        !validEmail(email) ||
        !token ||
        token.length > 2048 ||
        !(await allowed(() => ports.challenge.verify({ token, action: "recovery" })))
      )
        return reply(400, "rejected");

      if (await allowed(() => emailDelivery.isAvailable())) {
        try {
          const authority = ports.auth.recovery;
          const account = await authority.findAccount(email);
          if (eligibleCustomer(account)) {
            const link = await authority.issueLink({
              subject: account.subject,
              destination: recoveryDestination,
            });
            if (link && fixedDestination(link, ports.origin, recoveryDestination))
              await emailDelivery.send({ to: email, purpose: "recovery", link });
          }
        } catch {
          // Same response for provider errors, failed delivery and unknown recipients.
        }
      }
      return reply(
        202,
        "accepted",
        "If the account can receive recovery email, instructions will arrive shortly.",
      );
    },
    // No shipped route uses this callback; the provider exchange/UI need separate approval.
    async completeRecovery(request: Request) {
      if (recovery !== true || !ports) return reply(503, "unavailable");
      const fields = await readFields(request, ports.origin, ["token", "password", "confirmation"]);
      const token = fields?.get("token");
      const password = fields?.get("password");
      if (
        !token ||
        token.length > 2048 ||
        !validPassword(password) ||
        password !== fields?.get("confirmation")
      )
        return reply(400, "rejected");

      const redeemed = await allowed(async () => {
        const authority = ports.auth.recovery;
        const proof = await authority.verifyLink(token);
        if (
          !proof ||
          proof.purpose !== "recovery" ||
          proof.used !== false ||
          proof.expired !== false ||
          typeof proof.subject !== "string" ||
          !proof.subject
        )
          return false;
        const account = await authority.findAccountBySubject(proof.subject);
        return (
          eligibleCustomer(account) &&
          account.subject === proof.subject &&
          (await authority.redeemLink({ token, subject: proof.subject, password }))
        );
      });
      return redeemed ? reply(200, "completed") : reply(400, "rejected");
    },
  };
}

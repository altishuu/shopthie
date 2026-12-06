"use client";

import { useState } from "react";

export function PasswordSetupForm() {
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setPending(true);
    setMessage("");
    try {
      const body = new URLSearchParams();
      for (const [key, value] of new FormData(form).entries()) {
        if (typeof value === "string") body.append(key, value);
      }
      const response = await fetch("/api/password-setup", {
        method: "POST",
        body,
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        credentials: "same-origin",
        redirect: "error",
      });
      const result: { message?: string } = await response.json();
      setMessage(
        result.message ?? "Password setup failed. Check the email and code, then try again.",
      );
      if (response.ok) form.reset();
    } catch {
      setMessage("Password setup failed. Check the email and code, then try again.");
    } finally {
      setPending(false);
    }
  }
  return (
    <form className="identity-form" method="post" action="/api/password-setup" onSubmit={submit}>
      <label>
        Email
        <input name="email" type="email" autoComplete="email" required maxLength={254} />
      </label>
      <label>
        Email code
        <input
          name="token"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          minLength={6}
          maxLength={8}
          pattern="[0-9]{6,8}"
        />
      </label>
      <label>
        Message type
        <select name="type" required defaultValue="invite">
          <option value="invite">Invitation</option>
          <option value="recovery">Recovery</option>
        </select>
      </label>
      <label>
        New password
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={128}
        />
      </label>
      <label>
        Confirm password
        <input
          name="confirmation"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={128}
        />
      </label>
      <button className="identity-button" type="submit" disabled={pending}>
        {pending ? "Setting password…" : "Set password"}
      </button>
      <p role="status" aria-live="polite">
        {message}
      </p>
    </form>
  );
}

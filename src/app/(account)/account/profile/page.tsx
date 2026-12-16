import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import {
  IdentityShell,
  PrivateSettings,
  SettingsUnavailable,
} from "@/modules/identity/components/identity-shell";
import { ProfileForm } from "@/modules/profiles/components/profile-form";
import { getOwnProfile } from "@/modules/profiles/server";
import "@/app/profiles.css";

export const metadata: Metadata = {
  title: "Your profile",
  robots: { index: false, follow: false },
};

async function ProfileContent() {
  const state = await getOwnProfile();
  if (state.status === "guest") redirect("/login");
  return (
    <IdentityShell workspace={{ kind: "account", path: "/account/profile" }}>
      <p className="eyebrow">Settings / Personal details</p>
      <h1 id="identity-heading">Your profile.</h1>
      {state.status === "ready" ? (
        <PrivateSettings subject={state.subject}>
          <div className="settings-card">
            <p className="identity-description">
              {state.profile
                ? "Update your private account details."
                : "Choose a username to set up your profile."}{" "}
              For this controlled demo, use synthetic test details only.
            </p>
            <ProfileForm key={state.subject} profile={state.profile} subject={state.subject} />
            <p className="profile-help profile-privacy">
              Age information is not collected while privacy decisions are pending. Your role, email
              verification and account status cannot be changed here.
            </p>
          </div>
        </PrivateSettings>
      ) : (
        <SettingsUnavailable section="profile" message={state.message} />
      )}
      <Link className="identity-text-link" href="/account" prefetch={false}>
        Back to account
      </Link>
      <RouteMotionReady />
    </IdentityShell>
  );
}

export default function ProfilePage() {
  return (
    <Suspense
      fallback={
        <main id="main" className="workspace-pending" role="status">
          Checking access…
        </main>
      }
    >
      <ProfileContent />
    </Suspense>
  );
}

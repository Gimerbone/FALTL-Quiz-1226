"use client";

import { useState } from "react";
import { useAuth } from "@/components/auth-provider";

// Temporary sign-in panel to confirm Google Login and Firestore are wired up.
export default function AuthStatus() {
  const { user, loading, signInWithGoogle, signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <p className="text-zinc-500">Checking sign-in…</p>;
  }

  const buttonClass =
    "rounded-full bg-foreground px-5 py-2.5 font-medium text-background transition-opacity hover:opacity-80 disabled:opacity-50";

  return (
    <div className="flex w-full max-w-sm flex-col items-center gap-4 text-center">
      {user ? (
        <>
          <div>
            <p className="text-lg font-semibold">{user.displayName}</p>
            <p className="text-sm text-zinc-500">{user.email}</p>
          </div>
          <button className={buttonClass} disabled={busy} onClick={() => run(signOut)}>
            Sign out
          </button>
        </>
      ) : (
        <button className={buttonClass} disabled={busy} onClick={() => run(signInWithGoogle)}>
          {busy ? "Signing in…" : "Sign in with Google"}
        </button>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}

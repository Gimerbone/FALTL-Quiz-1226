"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { api } from "@/lib/api-client";

export type Session = { uid: string; teamId?: string; admin?: boolean };

/**
 * After Google sign-in, asks the server which team (or organizer role) this
 * account belongs to, and refreshes the ID token so the new claims apply.
 */
export function useSession() {
  const { user } = useAuth();
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<{ uid: string; message: string } | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      // Returning teams: the cached token already names the team, so skip the
      // server round trip. (reload() always asks the server.)
      const cached = await user.getIdTokenResult();
      if (version === 0 && typeof cached.claims.teamId === "string") {
        if (!cancelled) {
          setSession({ uid: user.uid, teamId: cached.claims.teamId, admin: cached.claims.admin === true });
        }
        return;
      }
      const res = await api<{ teamId?: string; admin?: boolean; refresh: boolean }>("/api/session", {
        method: "POST",
      });
      if (res.refresh) await user.getIdToken(true);
      if (!cancelled) setSession({ uid: user.uid, teamId: res.teamId, admin: res.admin });
    })().catch((err: Error) => {
      if (!cancelled) setError({ uid: user.uid, message: err.message });
    });
    return () => {
      cancelled = true;
    };
  }, [user, version]);

  // Ignore results that belong to a previous account.
  return {
    session: user && session?.uid === user.uid ? session : null,
    error: user && error?.uid === user.uid ? error.message : null,
    /** Re-reads the session, e.g. after registering a team. */
    reload: () => setVersion((v) => v + 1),
  };
}

"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import TeamRegistration from "@/components/team-registration";
import { useSession } from "@/components/use-session";
import { Button } from "@/components/ui/button";

// Google blocks sign-in inside in-app browsers (WhatsApp, Instagram, LINE, ...).
const IN_APP_BROWSER = /FBAN|FBAV|Instagram|Line\/|WhatsApp|MicroMessenger|; wv\)|TikTok/i;

function useIsInAppBrowser() {
  return useSyncExternalStore(
    () => () => {},
    () => IN_APP_BROWSER.test(navigator.userAgent),
    () => false,
  );
}

export default function TeamLogin() {
  const { user, loading, signInWithGoogle, signOut } = useAuth();
  const { session, error: sessionError } = useSession();
  const router = useRouter();
  const inAppBrowser = useIsInAppBrowser();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [registerAsAdmin, setRegisterAsAdmin] = useState(false);

  // Registered teams go straight to the quiz; organizers to their panel.
  useEffect(() => {
    if (session?.teamId) router.replace("/kuis");
    else if (session?.admin && !registerAsAdmin) router.replace("/admin");
  }, [session, registerAsAdmin, router]);

  async function login() {
    setBusy(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (loading || (user && !session && !sessionError)) {
    return <p className="text-muted-foreground">Memuat…</p>;
  }

  // Signed in without a team: register one (organizers can register a test team).
  if (user && session && !session.teamId && (!session.admin || registerAsAdmin)) {
    return <TeamRegistration onRegistered={() => router.replace("/kuis")} />;
  }
  if (user && session?.admin && !session.teamId) {
    return (
      <div className="flex w-full max-w-sm flex-col gap-2">
        <Button size="lg" onClick={() => router.replace("/admin")}>
          Ke panel panitia
        </Button>
        <Button size="lg" variant="outline" onClick={() => setRegisterAsAdmin(true)}>
          Daftarkan tim uji coba
        </Button>
      </div>
    );
  }

  const message = sessionError ?? error;
  return (
    <div className="flex w-full max-w-sm flex-col items-center gap-4">
      {inAppBrowser && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          Login Google tidak dapat dilakukan di browser aplikasi ini. Salin tautan lalu buka di
          Chrome atau Safari.
        </p>
      )}
      {user ? (
        <Button variant="outline" size="lg" className="w-full" onClick={() => signOut()}>
          Keluar dan gunakan akun lain
        </Button>
      ) : (
        <Button size="lg" className="w-full" disabled={busy} onClick={login}>
          {busy ? "Membuka Google…" : "Masuk dengan Google"}
        </Button>
      )}
      {message && <p className="w-full rounded-lg bg-red-50 p-3 text-sm text-red-700">{message}</p>}
      <p className="text-center text-xs text-muted-foreground">
        Masuk dengan akun Google ketua atau perwakilan tim, lalu daftarkan tim Anda. Cukup masuk
        sekali; formulir soal tidak meminta login lagi. Satu tim mengerjakan dari satu perangkat.
      </p>
    </div>
  );
}

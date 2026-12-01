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

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="size-5" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.7 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 7l7.3 5.7c4.3-4 7-9.8 7-17.2z" />
      <path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.3-5.7c-2 1.4-4.7 2.3-8.6 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-card p-6 shadow-[0_1px_0_rgb(23_38_28/0.04)] sm:p-7">
      <h2 className="text-lg font-bold text-gambut">{title}</h2>
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </div>
  );
}

function Notice({ tone, children }: { tone: "error" | "warning"; children: React.ReactNode }) {
  return (
    <p
      role={tone === "error" ? "alert" : undefined}
      className={
        tone === "error"
          ? "rounded-lg bg-urgent/8 px-3.5 py-3 text-sm text-urgent"
          : "rounded-lg bg-amber-100/70 px-3.5 py-3 text-sm text-amber-900"
      }
    >
      {children}
    </p>
  );
}

export default function TeamLogin() {
  const { user, loading, signInWithGoogle, signOut } = useAuth();
  const { session, error: sessionError, reload } = useSession();
  const router = useRouter();
  const inAppBrowser = useIsInAppBrowser();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [registerAsAdmin, setRegisterAsAdmin] = useState(false);

  // Load the quiz page's code early; most visitors go there next.
  useEffect(() => {
    router.prefetch("/kuis");
  }, [router]);

  // Registered teams go straight to the quiz.
  useEffect(() => {
    if (session?.teamId) router.replace("/kuis");
  }, [session, router]);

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

  const signOutButton = (
    <Button variant="ghost" className="h-10 self-start px-2 text-muted-foreground" onClick={() => signOut()}>
      Keluar dan gunakan akun lain
    </Button>
  );

  if (loading || (user && !session && !sessionError) || session?.teamId) {
    return (
      <Panel title="Masuk">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {session?.teamId ? "Membuka halaman kuis…" : "Memeriksa akun…"}
        </p>
      </Panel>
    );
  }

  if (user && sessionError) {
    return (
      <Panel title="Masuk">
        <Notice tone="error">{sessionError}</Notice>
        <Button size="lg" className="h-11" onClick={reload}>
          Coba lagi
        </Button>
        {signOutButton}
      </Panel>
    );
  }

  if (user && session?.admin && !registerAsAdmin) {
    return (
      <Panel title="Masuk sebagai panitia">
        <p className="text-sm text-muted-foreground">{user.email}</p>
        <Button size="lg" className="h-11" onClick={() => router.push("/admin")}>
          Buka panel panitia
        </Button>
        <Button size="lg" variant="outline" className="h-11" onClick={() => setRegisterAsAdmin(true)}>
          Daftarkan tim uji coba
        </Button>
        {signOutButton}
      </Panel>
    );
  }

  if (user && session) {
    return (
      <Panel title="Daftarkan tim">
        <TeamRegistration email={user.email ?? ""} onRegistered={() => router.replace("/kuis")} />
        {signOutButton}
      </Panel>
    );
  }

  return (
    <Panel title="Masuk">
      <p className="text-sm leading-relaxed text-muted-foreground">
        Gunakan akun Google ketua atau perwakilan tim. Tim yang belum terdaftar mengisi data tim
        setelah masuk.
      </p>
      {inAppBrowser && (
        <Notice tone="warning">
          Google tidak mengizinkan login dari browser di dalam aplikasi ini. Salin tautan halaman,
          lalu buka di Chrome atau Safari.
        </Notice>
      )}
      <Button
        size="lg"
        variant="outline"
        className="h-12 gap-3 border-gambut/20 bg-white text-base font-semibold text-gambut hover:bg-lumut/60"
        disabled={busy}
        onClick={login}
      >
        <GoogleMark />
        {busy ? "Membuka Google…" : "Masuk dengan Google"}
      </Button>
      {error && <Notice tone="error">{error}</Notice>}
      <p className="text-xs leading-relaxed text-muted-foreground">
        Cukup masuk sekali. Formulir soal tidak meminta login lagi.
      </p>
    </Panel>
  );
}

"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";

const input =
  "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2.5 text-zinc-900 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20";
const button =
  "w-full rounded-lg bg-emerald-700 px-4 py-2.5 font-medium text-white transition hover:bg-emerald-800 disabled:opacity-50";

export default function TeamLogin() {
  const { user, loading, signInWithEmail, signOut } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Route signed-in users by role.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    user.getIdTokenResult().then((result) => {
      if (cancelled) return;
      if (typeof result.claims.teamId === "string") router.replace("/kuis");
      else if (result.claims.admin === true) router.replace("/admin");
      else setError("Akun ini bukan akun tim. Gunakan akun yang diberikan panitia.");
    });
    return () => {
      cancelled = true;
    };
  }, [user, router]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signInWithEmail(email, password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (loading || (user && !error)) {
    return <p className="text-zinc-500">Memuat…</p>;
  }

  return (
    <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-4">
      <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-700">
        Email tim
        <input
          className={input}
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium text-zinc-700">
        Kata sandi
        <input
          className={input}
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <button className={button} disabled={busy} type="submit">
        {busy ? "Masuk…" : "Masuk"}
      </button>
      {error && (
        <div className="flex flex-col gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">
          <p>{error}</p>
          {user && (
            <button type="button" className="self-start underline" onClick={() => signOut()}>
              Keluar
            </button>
          )}
        </div>
      )}
      <p className="text-center text-xs text-zinc-500">
        Akun dibagikan panitia kepada ketua tim. Satu tim mengerjakan dari satu perangkat.
      </p>
    </form>
  );
}

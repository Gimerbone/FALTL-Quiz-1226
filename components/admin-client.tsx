"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { api, formatWibDate } from "@/lib/api-client";
import { useSession } from "@/components/use-session";

type StageRow = {
  attemptId: string;
  status: string;
  startedAt: number | null;
  deadlineAt: number | null;
  submittedAt: number | null;
  responseCount: number;
  flags: string[];
  autoStarted: boolean;
  editUrl: string | null;
};
type TeamRow = {
  teamId: string;
  name: string;
  institution: string;
  schoolAddress: string;
  email: string;
  stages: Partial<Record<"1" | "2", StageRow>>;
};

const STATUS: Record<string, string> = {
  creating: "Menyiapkan",
  in_progress: "Mengerjakan",
  submitted: "Terkirim",
  expired: "Habis waktu",
};
const STATUS_STYLE: Record<string, string> = {
  in_progress: "bg-amber-100 text-amber-800",
  submitted: "bg-emerald-100 text-emerald-800",
  expired: "bg-zinc-200 text-zinc-700",
  creating: "bg-sky-100 text-sky-800",
};

function StageCell({ row }: { row?: StageRow }) {
  if (!row) return <span className="text-zinc-400">Belum mulai</span>;
  return (
    <div className="flex flex-col gap-0.5 text-xs">
      <span className={`self-start rounded px-1.5 py-0.5 font-medium ${STATUS_STYLE[row.status] ?? ""}`}>
        {STATUS[row.status] ?? row.status}
        {row.autoStarted && " (otomatis)"}
      </span>
      <span className="text-zinc-500">Mulai: {formatWibDate(row.startedAt)}</span>
      {row.submittedAt && <span className="text-zinc-500">Kirim: {formatWibDate(row.submittedAt)}</span>}
      {row.flags.length > 0 && <span className="font-medium text-red-700">{row.flags.join(", ")}</span>}
      {row.editUrl && (
        <a className="text-emerald-700 underline" href={row.editUrl} target="_blank" rel="noreferrer">
          Salinan formulir
        </a>
      )}
    </div>
  );
}

export default function AdminClient() {
  const { user, loading, signInWithGoogle, signOut } = useAuth();
  const [teams, setTeams] = useState<TeamRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Links the Google account to the organizer role (ADMIN_EMAILS only).
  const { session, error: sessionError } = useSession();
  const ready = Boolean(session?.admin);

  const load = useCallback(async () => {
    try {
      const res = await api<{ teams: TeamRow[] }>("/api/admin/attempts");
      setTeams(res.teams);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    // Each load reads every team and attempt, so poll slowly and only while
    // the tab is visible (Firestore's free tier allows 50k reads a day).
    const first = setTimeout(load, 0);
    const id = setInterval(() => {
      if (!document.hidden) load();
    }, 60_000);
    const onVisible = () => {
      if (!document.hidden) load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [ready, load]);

  if (loading) return <p className="p-6 text-zinc-500">Memuat…</p>;

  if (!user) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
        <h1 className="text-2xl font-semibold">Panel Panitia</h1>
        <button
          className="rounded-lg bg-zinc-900 px-5 py-2.5 font-medium text-white"
          onClick={() => signInWithGoogle().catch((e) => setError(e.message))}
        >
          Masuk dengan Google
        </button>
        {error && <p className="text-sm text-red-700">{error}</p>}
      </main>
    );
  }

  const count = (stage: "1" | "2", status: string) =>
    teams?.filter((t) => t.stages[stage]?.status === status).length ?? 0;

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Panel Panitia</h1>
          <p className="text-sm text-zinc-500">{user.email}</p>
        </div>
        <div className="flex gap-2">
          <button className="rounded-lg border px-3 py-1.5 text-sm" onClick={load}>
            Muat ulang
          </button>
          <button className="rounded-lg border px-3 py-1.5 text-sm" onClick={() => signOut()}>
            Keluar
          </button>
        </div>
      </header>
      {(sessionError || (session && !session.admin)) && (
        <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
          {sessionError ?? "Akun ini bukan akun panitia."}
        </p>
      )}
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {teams && (
        <>
          <p className="text-sm text-zinc-600">
            {teams.length} tim · Tahap 1: {count("1", "in_progress")} mengerjakan,{" "}
            {count("1", "submitted")} terkirim, {count("1", "expired")} habis waktu · Tahap 2:{" "}
            {count("2", "in_progress")} mengerjakan, {count("2", "submitted")} terkirim,{" "}
            {count("2", "expired")} habis waktu
          </p>
          <div className="overflow-x-auto rounded-xl border border-zinc-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-zinc-50 text-xs uppercase text-zinc-500">
                <tr>
                  <th className="px-3 py-2">Tim</th>
                  <th className="px-3 py-2">Tahap 1</th>
                  <th className="px-3 py-2">Tahap 2</th>
                </tr>
              </thead>
              <tbody>
                {teams.map((team) => (
                  <tr key={team.teamId} className="border-t border-zinc-100 align-top">
                    <td className="px-3 py-2">
                      <p className="font-medium">{team.name}</p>
                      <p className="text-xs text-zinc-500">{team.institution}</p>
                      {team.schoolAddress && (
                        <p className="text-xs text-zinc-400">{team.schoolAddress}</p>
                      )}
                      <p className="text-xs text-zinc-400">{team.email}</p>
                    </td>
                    <td className="px-3 py-2">
                      <StageCell row={team.stages["1"]} />
                    </td>
                    <td className="px-3 py-2">
                      <StageCell row={team.stages["2"]} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  );
}

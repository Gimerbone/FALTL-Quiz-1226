"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import {
  ApiError,
  api,
  formatDuration,
  formatWibDate,
  serverTime,
  syncFrom,
  type ClockSync,
} from "@/lib/api-client";
import { QUIZ, type Stage } from "@/lib/config";
import type { QuizState, StageView } from "@/lib/server/engine";

type State = QuizState & { team: { id: string; name: string; institution: string } };
type StatusResponse = { status: StageView["status"]; deadlineAt: number | null; serverNow: number };

const POLL_ACTIVE_MS = 5_000;
const POLL_IDLE_MS = 15_000;

const primary =
  "rounded-lg bg-emerald-700 px-5 py-2.5 font-medium text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50";
const secondary =
  "rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-50";

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export default function QuizClient() {
  const { user, loading, signOut } = useAuth();
  const router = useRouter();
  const [state, setState] = useState<State | null>(null);
  const [sync, setSync] = useState<ClockSync | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState<Stage | null>(null);
  const [confirming, setConfirming] = useState<Stage | null>(null);
  const [checking, setChecking] = useState(false);
  const lastStatus = useRef<string | null>(null);

  useEffect(() => {
    if (!loading && !user) router.replace("/");
  }, [loading, user, router]);

  const load = useCallback(async () => {
    try {
      const next = await api<State>(`/api/quizzes/${QUIZ.id}/state`);
      setState(next);
      setSync(syncFrom(next.serverNow));
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.code === "FORBIDDEN") router.replace("/");
      setError(errorText(err));
    }
  }, [router]);

  useEffect(() => {
    if (!user) return;
    const id = setTimeout(load, 0);
    return () => clearTimeout(id);
  }, [user, load]);

  // Server-time clock, ticking from the last sync.
  useEffect(() => {
    if (!sync) return;
    const tick = () => setNow(serverTime(sync));
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 250);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [sync]);

  const active = state?.stages.find((s) => s.status === "in_progress" || s.status === "creating");
  const timeUp = Boolean(active?.deadlineAt && now !== null && now >= active.deadlineAt);

  const checkStatus = useCallback(
    async (force: boolean) => {
      if (!active?.attemptId) return;
      try {
        const res = await api<StatusResponse>(
          `/api/attempts/${active.attemptId}/status${force ? "?force=1" : ""}`,
        );
        setSync(syncFrom(res.serverNow));
        if (res.status !== active.status) await load();
      } catch (err) {
        setError(errorText(err));
      }
    },
    [active, load],
  );

  // Poll: status while a stage runs, the full state otherwise (catches auto-start).
  useEffect(() => {
    if (!state) return;
    const running = active?.status === "in_progress";
    const id = setInterval(
      () => (running ? checkStatus(timeUp) : load()),
      running ? POLL_ACTIVE_MS : POLL_IDLE_MS,
    );
    return () => clearInterval(id);
  }, [state, active?.status, timeUp, checkStatus, load]);

  // When the countdown hits zero, ask the server right away.
  useEffect(() => {
    const key = `${active?.attemptId}:${timeUp}`;
    if (timeUp && lastStatus.current !== key) {
      lastStatus.current = key;
      checkStatus(true);
    }
  }, [timeUp, active?.attemptId, checkStatus]);

  async function start(stage: Stage) {
    setConfirming(null);
    setStarting(stage);
    setError(null);
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          await api(`/api/quizzes/${QUIZ.id}/stages/${stage}/start`, { method: "POST" });
          break;
        } catch (err) {
          // Retry while another request is creating the form or Google is busy.
          if (err instanceof ApiError && err.retryable && attempt < 8) {
            await new Promise((r) => setTimeout(r, 1500 + attempt * 1000));
            continue;
          }
          throw err;
        }
      }
      await load();
    } catch (err) {
      setError(errorText(err));
      await load();
    } finally {
      setStarting(null);
    }
  }

  async function manualCheck() {
    setChecking(true);
    await checkStatus(true);
    setChecking(false);
  }

  if (loading || !user || !state || now === null) {
    return (
      <main className="flex flex-1 items-center justify-center p-6">
        <p className="text-zinc-500">{error ?? "Memuat…"}</p>
      </main>
    );
  }

  const header = (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-white px-4 py-3">
      <div>
        <p className="text-sm font-semibold text-zinc-900">{state.quiz.title}</p>
        <p className="text-xs text-zinc-500">
          {state.team.name}
          {state.team.institution && ` · ${state.team.institution}`}
        </p>
      </div>
      {!active && (
        <button className={secondary} onClick={() => signOut()}>
          Keluar
        </button>
      )}
    </header>
  );

  // ------------------------------------------------------------ running
  if (active?.status === "in_progress" && active.formUrl && active.deadlineAt) {
    const remaining = active.deadlineAt - now;
    const urgent = remaining <= 5 * 60_000;
    return (
      <div className="flex h-dvh flex-col bg-zinc-100">
        {header}
        <div
          className={`flex flex-wrap items-center justify-between gap-3 px-4 py-2 text-sm ${
            urgent ? "bg-red-600 text-white" : "bg-emerald-700 text-white"
          }`}
        >
          <span className="font-medium">{state.quiz.stages[active.stage].label}</span>
          <span className="font-mono text-2xl font-semibold tabular-nums" aria-live="off">
            {formatDuration(remaining)}
          </span>
          <span className="text-xs opacity-90">
            {urgent
              ? "Segera tekan Kirim! Jawaban yang belum dikirim tidak tersimpan."
              : `Batas waktu ${formatWibDate(active.deadlineAt)}`}
          </span>
        </div>
        <div className="relative flex-1">
          <iframe
            key={active.attemptId}
            src={active.formUrl}
            title={state.quiz.stages[active.stage].label}
            className="h-full w-full border-0 bg-white"
          />
          {timeUp && (
            <div className="absolute inset-0 flex items-center justify-center bg-zinc-900/80 p-6">
              <div className="max-w-sm rounded-xl bg-white p-6 text-center shadow-xl">
                <p className="text-xl font-semibold text-zinc-900">Waktu habis</p>
                <p className="mt-2 text-sm text-zinc-600">
                  Formulir ditutup. Menunggu konfirmasi dari server…
                </p>
              </div>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-white px-4 py-2 text-xs text-zinc-500">
          <span>Sudah menekan Kirim? Status akan diperbarui otomatis dalam beberapa detik.</span>
          <button className={secondary} disabled={checking} onClick={manualCheck}>
            {checking ? "Memeriksa…" : "Periksa status sekarang"}
          </button>
        </div>
        {error && <p className="bg-red-50 px-4 py-2 text-sm text-red-700">{error}</p>}
      </div>
    );
  }

  // ------------------------------------------------------------ overview
  const [stage1, stage2] = state.stages;
  const notOpen = now < state.quiz.opensAt;
  const closed = now >= state.quiz.closesAt;
  const stage1Ended = stage1.status === "submitted" || stage1.status === "expired";

  function stageAction(view: StageView) {
    const stage = view.stage;
    if (view.status === "submitted") {
      return (
        <p className="text-sm text-emerald-700">
          Jawaban terkirim{view.submittedAt ? ` pada ${formatWibDate(view.submittedAt)}` : ""}.
          Jawaban tidak dapat diubah lagi.
        </p>
      );
    }
    if (view.status === "expired") {
      return (
        <p className="text-sm text-zinc-600">
          Waktu habis. Tidak ada jawaban yang terkirim untuk tahap ini.
        </p>
      );
    }
    if (view.status === "creating" || starting === stage) {
      return <p className="text-sm text-zinc-600">Menyiapkan formulir…</p>;
    }
    if (notOpen) {
      return <p className="text-sm text-zinc-600">Kuis dibuka {formatWibDate(state!.quiz.opensAt)}.</p>;
    }
    if (closed) {
      return <p className="text-sm text-zinc-600">Kuis telah ditutup.</p>;
    }
    if (stage === 2 && !stage1Ended) {
      return <p className="text-sm text-zinc-500">Dapat dimulai setelah Tahap 1 selesai.</p>;
    }
    return (
      <div className="flex flex-col gap-2">
        <button className={primary} disabled={starting !== null} onClick={() => setConfirming(stage)}>
          {stage === 1 ? "Mulai Tahap 1" : "Lanjut ke Tahap 2"}
        </button>
        {stage === 2 && state!.stage2AutoStartAt && (
          <p className="text-sm text-amber-700">
            Tahap 2 dimulai otomatis dalam{" "}
            <span className="font-mono font-semibold">
              {formatDuration(state!.stage2AutoStartAt - now!)}
            </span>
            .
          </p>
        )}
      </div>
    );
  }

  const confirmingMinutes =
    confirming &&
    Math.floor(
      Math.min(state.quiz.stages[confirming].durationSec * 1000, state.quiz.closesAt - now) / 60_000,
    );

  return (
    <div className="flex min-h-dvh flex-col bg-zinc-50">
      {header}
      <main className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4 sm:p-6">
        {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <div className="rounded-xl border border-zinc-200 bg-white p-4 text-sm text-zinc-600">
          <p>
            Waktu pengerjaan: {formatWibDate(state.quiz.opensAt)} – {formatWibDate(state.quiz.closesAt)}.
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Tahap 1: 25 soal pilihan ganda, 25 menit. Tahap 2: 2 soal esai, 60 menit.</li>
            <li>Setelah lanjut ke Tahap 2, jawaban Tahap 1 tidak dapat diubah.</li>
            <li>Setiap tim hanya dapat mengisi satu kali; jawaban yang terkirim tidak dapat diubah.</li>
            <li>Tekan Kirim sebelum waktu habis — jawaban yang belum dikirim tidak tersimpan.</li>
          </ul>
        </div>
        {[stage1, stage2].map((view) => (
          <section key={view.stage} className="rounded-xl border border-zinc-200 bg-white p-5">
            <h2 className="mb-3 font-semibold text-zinc-900">{state.quiz.stages[view.stage].label}</h2>
            {stageAction(view)}
          </section>
        ))}
        {stage1Ended && (stage2.status === "submitted" || stage2.status === "expired") && (
          <p className="rounded-xl bg-emerald-50 p-4 text-center text-emerald-800">
            Terima kasih! Seluruh tahap telah selesai.
          </p>
        )}
      </main>

      {confirming && (
        <div className="fixed inset-0 z-10 flex items-center justify-center bg-zinc-900/60 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-semibold text-zinc-900">
              Mulai {state.quiz.stages[confirming].label}?
            </h3>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-zinc-600">
              <li>
                Waktu <strong>{confirmingMinutes} menit</strong> langsung berjalan setelah Anda menekan
                Mulai.
              </li>
              <li>Waktu tidak dapat dijeda dan tetap berjalan meskipun aplikasi ditutup.</li>
              {confirming === 2 && <li>Jawaban Tahap 1 sudah final dan tidak dapat diubah.</li>}
              {confirmingMinutes !== null &&
                confirmingMinutes < state.quiz.stages[confirming].durationSec / 60 && (
                  <li className="text-red-700">
                    Waktu kompetisi hampir berakhir, sehingga waktu Anda lebih singkat dari biasanya.
                  </li>
                )}
            </ul>
            <div className="mt-6 flex justify-end gap-2">
              <button className={secondary} onClick={() => setConfirming(null)}>
                Batal
              </button>
              <button className={primary} onClick={() => start(confirming)}>
                Mulai sekarang
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

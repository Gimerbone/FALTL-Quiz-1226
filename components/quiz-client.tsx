"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import {
  ApiError,
  api,
  formatDuration,
  formatWibDate,
  formatWibDeadline,
  serverTime,
  syncFrom,
  type ClockSync,
} from "@/lib/api-client";
import { QUIZ, type Stage } from "@/lib/config";
import { auth } from "@/lib/firebase";
import type { QuizState, StageView } from "@/lib/server/engine";
import StageTimeline from "@/components/stage-timeline";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type State = QuizState & { team: { id: string; name: string; institution: string } };
type StatusResponse = { status: StageView["status"]; deadlineAt: number | null; serverNow: number };

const POLL_ACTIVE_MS = 5_000;
const POLL_IDLE_MS = 15_000;

const STAGE_DETAIL: Record<Stage, string> = { 1: "25 soal pilihan ganda", 2: "2 soal esai" };
const STAGE_BAR: Record<Stage, string> = { 1: "bg-hutan", 2: "bg-sungai" };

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
      if (err instanceof ApiError && err.code === "NO_TEAM") {
        // The token still names a team that no longer exists: clear the claim.
        await api("/api/session", { method: "POST" }).catch(() => undefined);
        await auth.currentUser?.getIdToken(true).catch(() => undefined);
        router.replace("/");
        return;
      }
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
  // Once both stages are over there is nothing left to catch, so stop. An idle
  // poll from a hidden tab is skipped; it catches up when the tab is shown.
  const finished = Boolean(
    state?.stages.every((s) => s.status === "submitted" || s.status === "expired"),
  );
  useEffect(() => {
    if (!state || finished) return;
    const running = active?.status === "in_progress";
    const id = setInterval(
      () => {
        if (running) checkStatus(timeUp);
        else if (!document.hidden) load();
      },
      running ? POLL_ACTIVE_MS : POLL_IDLE_MS,
    );
    const onVisible = () => {
      if (!document.hidden && !running) load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [state, finished, active?.status, timeUp, checkStatus, load]);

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
      <main className="flex flex-1 items-center justify-center bg-kertas p-6">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {error ?? "Memuat data tim…"}
        </p>
      </main>
    );
  }

  // ------------------------------------------------------------ running
  if (active?.status === "in_progress" && active.formUrl && active.deadlineAt) {
    const remaining = active.deadlineAt - now;
    const urgent = remaining <= 5 * 60_000;
    return (
      <div className="flex h-dvh flex-col bg-kertas">
        <div
          className={cn(
            "shrink-0 text-white transition-colors",
            urgent ? "bg-urgent" : STAGE_BAR[active.stage],
          )}
        >
          <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-3 py-2 sm:px-5 sm:py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">Tahap {active.stage}</p>
              <p className="hidden truncate text-xs text-white/80 sm:block">
                {STAGE_DETAIL[active.stage]}, {state.team.name}
              </p>
            </div>
            <p
              role="timer"
              aria-label="Sisa waktu"
              className="text-3xl leading-none font-extrabold tabular-nums sm:text-4xl"
            >
              {formatDuration(remaining)}
            </p>
            <div className="flex flex-1 justify-end">
              <Button
                variant="outline"
                className="h-10 border-white/40 bg-white/10 px-3 text-white hover:bg-white/20 hover:text-white"
                disabled={checking}
                onClick={manualCheck}
              >
                {checking ? "Memeriksa…" : (
                  <>
                    <span className="sm:hidden">Periksa</span>
                    <span className="hidden sm:inline">Periksa status kiriman</span>
                  </>
                )}
              </Button>
            </div>
          </div>
          {urgent && (
            <p className="bg-black/15 px-3 py-1.5 text-center text-xs font-semibold sm:text-sm">
              Segera tekan Kirim. Jawaban yang belum dikirim tidak tersimpan.
            </p>
          )}
        </div>

        <div className="relative min-h-0 flex-1">
          <iframe
            key={active.attemptId}
            src={active.formUrl}
            title={`Formulir Tahap ${active.stage}`}
            className="absolute inset-0 h-full w-full border-0 bg-white"
          />
          {timeUp && (
            <div className="absolute inset-0 flex items-center justify-center bg-gambut/85 p-5">
              <div className="w-full max-w-sm rounded-xl bg-card p-6 text-center">
                <p className="text-xl font-extrabold text-gambut">Waktu habis</p>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  Formulir sudah ditutup. Menunggu konfirmasi dari server…
                </p>
              </div>
            </div>
          )}
        </div>
        {error && (
          <p role="alert" className="shrink-0 bg-urgent/10 px-4 py-2 text-sm text-urgent">
            {error}
          </p>
        )}
      </div>
    );
  }

  // ------------------------------------------------------------ overview
  const [stage1, stage2] = state.stages;
  const notOpen = now < state.quiz.opensAt;
  const closed = now >= state.quiz.closesAt;
  const ended = (v: StageView) => v.status === "submitted" || v.status === "expired";
  const allDone = ended(stage1) && ended(stage2);

  function outcome(view: StageView) {
    if (view.status === "submitted") {
      return `Terkirim ${view.submittedAt ? formatWibDate(view.submittedAt) : ""}`.trim();
    }
    if (view.status === "expired") return "Waktu habis tanpa jawaban terkirim.";
    if (view.status === "creating" || starting === view.stage) return "Menyiapkan formulir…";
    return "Belum dimulai.";
  }

  /** The one thing the team can do now. */
  function nextStep() {
    if (allDone) {
      return {
        title: "Seluruh tahap selesai",
        body: "Terima kasih telah mengikuti babak penyisihan. Pengumuman hasil disampaikan oleh panitia.",
      };
    }
    if (stage1.status === "creating" || stage2.status === "creating" || starting !== null) {
      return { title: "Menyiapkan formulir", body: "Formulir tim Anda sedang dibuat. Halaman akan terbuka sebentar lagi." };
    }
    if (notOpen) {
      return {
        title: "Kuis belum dibuka",
        body: `Kuis dibuka ${formatWibDate(state!.quiz.opensAt)}. Halaman ini aktif otomatis saat waktunya tiba.`,
        countdown: state!.quiz.opensAt - now!,
      };
    }
    if (closed) return { title: "Kuis sudah ditutup", body: "Waktu pengerjaan babak penyisihan telah berakhir." };
    if (stage1.status === "not_started") {
      return {
        title: "Tahap 1 siap dimulai",
        body: "Siapkan tim di satu perangkat. Waktu langsung berjalan setelah Anda menekan Mulai.",
        action: { stage: 1 as Stage, label: "Mulai Tahap 1" },
      };
    }
    return {
      title: stage1.status === "submitted" ? "Tahap 1 terkirim" : "Waktu Tahap 1 habis",
      body: "Lanjutkan ke Tahap 2 saat tim siap. Jawaban Tahap 1 sudah final.",
      action: { stage: 2 as Stage, label: "Lanjut ke Tahap 2" },
      countdown: state!.stage2AutoStartAt ? state!.stage2AutoStartAt - now! : undefined,
      countdownLabel: "Tahap 2 dimulai otomatis dalam",
    };
  }
  const step = nextStep();

  const confirmingMinutes =
    confirming &&
    Math.floor(
      Math.min(state.quiz.stages[confirming].durationSec * 1000, state.quiz.closesAt - now) / 60_000,
    );

  return (
    <div className="flex min-h-dvh flex-col bg-kertas">
      <header className="border-b border-border bg-white/70">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-4 px-5 py-3.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-extrabold text-gambut">Environmental Quiz V</p>
            <p className="truncate text-xs text-muted-foreground">
              {state.team.name}
              {state.team.institution && `, ${state.team.institution}`}
            </p>
          </div>
          <Button variant="ghost" className="h-10 shrink-0 text-muted-foreground" onClick={() => signOut()}>
            Keluar
          </Button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-5 py-8 sm:py-12">
        {error && (
          <p role="alert" className="rounded-lg bg-urgent/8 px-4 py-3 text-sm text-urgent">
            {error}
          </p>
        )}

        <section className="rounded-xl border border-border bg-card p-6 sm:p-8" aria-live="polite">
          <h1 className="text-2xl font-extrabold tracking-tight text-gambut sm:text-3xl">{step.title}</h1>
          <p className="mt-2 max-w-prose text-sm leading-relaxed text-muted-foreground sm:text-base">
            {step.body}
          </p>
          {step.countdown !== undefined && step.countdown > 0 && (
            <p className="mt-5 text-sm text-gambut">
              {step.countdownLabel ?? "Dibuka dalam"}{" "}
              <span className="block text-4xl font-extrabold tabular-nums sm:inline sm:text-2xl">
                {formatDuration(step.countdown)}
              </span>
            </p>
          )}
          {step.action && (
            <Button
              size="lg"
              className="mt-6 h-12 w-full px-6 text-base sm:w-auto"
              disabled={starting !== null}
              onClick={() => setConfirming(step.action!.stage)}
            >
              {step.action.label}
            </Button>
          )}
        </section>

        <StageTimeline
          stage1Sec={state.quiz.stages[1].durationSec}
          stage2Sec={state.quiz.stages[2].durationSec}
          breakSec={state.quiz.stage2StartCapSec}
          status={{ 1: stage1.status, 2: stage2.status }}
        />

        <dl className="divide-y divide-border border-y border-border text-sm">
          {[stage1, stage2].map((view) => (
            <div key={view.stage} className="flex flex-col gap-0.5 py-3.5 sm:flex-row sm:justify-between sm:gap-6">
              <dt className="font-semibold text-gambut">
                Tahap {view.stage}, {STAGE_DETAIL[view.stage]}
              </dt>
              <dd className="text-muted-foreground sm:text-right">{outcome(view)}</dd>
            </div>
          ))}
        </dl>

        <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
          Waktu pengerjaan {formatWibDate(state.quiz.opensAt)} sampai{" "}
          {formatWibDeadline(state.quiz.closesAt)}. Waktu tiap tahap tidak dapat dijeda dan tetap
          berjalan meskipun aplikasi ditutup.
        </p>
      </main>

      {confirming && (
        <div
          className="fixed inset-0 z-20 flex items-end justify-center bg-gambut/60 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-title"
        >
          <div className="max-h-[90dvh] w-full overflow-y-auto rounded-t-2xl bg-card p-6 sm:max-w-md sm:rounded-xl">
            <h2 id="confirm-title" className="text-xl font-extrabold text-gambut">
              Mulai Tahap {confirming} sekarang?
            </h2>
            <ul className="mt-4 flex flex-col gap-2.5 text-sm leading-relaxed text-gambut/85">
              <li className="border-l-2 border-lumut pl-3">
                Anda punya <strong>{confirmingMinutes} menit</strong> untuk {STAGE_DETAIL[confirming]}.
                Waktu langsung berjalan.
              </li>
              <li className="border-l-2 border-lumut pl-3">
                Waktu tidak dapat dijeda dan tetap berjalan meskipun aplikasi ditutup.
              </li>
              {confirming === 2 && (
                <li className="border-l-2 border-lumut pl-3">Jawaban Tahap 1 sudah final.</li>
              )}
              {confirmingMinutes !== null &&
                confirmingMinutes < state.quiz.stages[confirming].durationSec / 60 && (
                  <li className="border-l-2 border-urgent pl-3 text-urgent">
                    Kuis segera ditutup, sehingga waktu Anda lebih singkat dari biasanya.
                  </li>
                )}
            </ul>
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="ghost" className="h-11" onClick={() => setConfirming(null)}>
                Batal
              </Button>
              <Button className="h-11 px-5 text-base" onClick={() => start(confirming)}>
                Mulai Tahap {confirming}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { randomUUID } from "node:crypto";
import {
  FieldValue,
  Timestamp,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type Transaction,
} from "firebase-admin/firestore";
import type { QUIZ, Stage } from "../config";
import type { FormQuestion, FormResponse, GoogleGateway } from "./google";

/*
 * The quiz state machine. Firestore is the source of truth; Google Forms is
 * closed by the server so late submissions are rejected by Google itself.
 *
 *   creating ──► in_progress ──► submitted
 *                     └─────────► expired
 *
 * Nothing moves an attempt out of `submitted` or `expired`.
 */

export type QuizConfig = typeof QUIZ;
export type AttemptStatus = "creating" | "in_progress" | "submitted" | "expired";

export type Attempt = {
  id: string;
  quizId: string;
  teamId: string;
  stage: Stage;
  status: AttemptStatus;
  /** Name of the Drive copy, used to find it again after a crash. */
  copyName: string;
  leaseId: string | null;
  leaseUntil: number | null;
  formId: string | null;
  formUrl: string | null;
  questions: FormQuestion[];
  createdAt: number;
  startedAt: number | null;
  /** End of the official time shown to the team. */
  deadlineAt: number | null;
  /** When the form stops accepting responses (deadline + grace). */
  closeAt: number | null;
  submittedAt: number | null;
  closedAt: number | null;
  /** When the server recorded the attempt as submitted/expired. */
  endedAt: number | null;
  lastCheckedAt: number | null;
  responseCount: number;
  autoStarted: boolean;
  flags: string[];
};

const TIME_FIELDS = [
  "leaseUntil",
  "createdAt",
  "startedAt",
  "deadlineAt",
  "closeAt",
  "submittedAt",
  "closedAt",
  "endedAt",
  "lastCheckedAt",
] as const;

export class QuizError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly httpStatus = 400,
    readonly retryable = false,
  ) {
    super(message);
  }
}

export type EngineDeps = {
  db: Firestore;
  google: GoogleGateway;
  quiz: QuizConfig;
  now?: () => number;
  /** How long one worker may spend creating a form before another may take over. */
  leaseMs?: number;
  /** Minimum gap between Google response checks for one attempt. */
  checkIntervalMs?: number;
  /** Minimum gap for checks the team requests explicitly. */
  forcedCheckIntervalMs?: number;
  log?: (message: string, detail?: unknown) => void;
};

export type StageView = {
  stage: Stage;
  status: AttemptStatus | "not_started";
  attemptId: string | null;
  formUrl: string | null;
  startedAt: number | null;
  deadlineAt: number | null;
  closeAt: number | null;
  submittedAt: number | null;
  endedAt: number | null;
  autoStarted: boolean;
};

export type QuizState = {
  serverNow: number;
  quiz: {
    id: string;
    title: string;
    opensAt: number;
    closesAt: number;
    graceSec: number;
    stage2StartCapSec: number;
    stages: Record<Stage, { label: string; durationSec: number }>;
  };
  stages: [StageView, StageView];
  /** When the server will start Stage 2 if the team does not. */
  stage2AutoStartAt: number | null;
};

function toMillis(value: unknown): number | null {
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === "number") return value;
  return null;
}

function toAttempt(snap: DocumentSnapshot): Attempt {
  const data = snap.data() ?? {};
  const out: Record<string, unknown> = { ...data, id: snap.id };
  for (const field of TIME_FIELDS) out[field] = toMillis(data[field]);
  out.flags = data.flags ?? [];
  out.questions = data.questions ?? [];
  return out as Attempt;
}

function timestamps(patch: Partial<Attempt>) {
  const out: Record<string, unknown> = { ...patch };
  for (const field of TIME_FIELDS) {
    if (field in patch) {
      const value = patch[field];
      out[field] = typeof value === "number" ? Timestamp.fromMillis(value) : null;
    }
  }
  delete out.id;
  return out;
}

const ENDED: AttemptStatus[] = ["submitted", "expired"];

export function createEngine(deps: EngineDeps) {
  const { db, google, quiz } = deps;
  const now = deps.now ?? (() => Date.now());
  const leaseMs = deps.leaseMs ?? 60_000;
  const checkIntervalMs = deps.checkIntervalMs ?? 15_000;
  const forcedCheckIntervalMs = deps.forcedCheckIntervalMs ?? 4_000;
  const log = deps.log ?? ((message, detail) => console.log(`[quiz] ${message}`, detail ?? ""));

  const attempts = db.collection("attempts");

  function attemptIdFor(teamId: string, stage: Stage) {
    return `${quiz.id}_${teamId}_${stage}`;
  }

  function refFor(teamId: string, stage: Stage) {
    return attempts.doc(attemptIdFor(teamId, stage));
  }

  function logEvent(
    tx: Transaction,
    ref: DocumentReference,
    type: string,
    detail: Record<string, unknown> = {},
  ) {
    tx.create(ref.collection("events").doc(), {
      type,
      at: FieldValue.serverTimestamp(),
      serverNow: Timestamp.fromMillis(now()),
      ...detail,
    });
  }

  async function getAttempt(id: string): Promise<Attempt | null> {
    const snap = await attempts.doc(id).get();
    return snap.exists ? toAttempt(snap) : null;
  }

  // ---------------------------------------------------------------- start

  async function startStage(
    teamId: string,
    stage: Stage,
    options: { auto?: boolean } = {},
  ): Promise<Attempt> {
    const ref = refFor(teamId, stage);

    if (stage === 2) {
      // A Stage 1 attempt past its close time may not have been swept yet.
      const stage1 = await getAttempt(attemptIdFor(teamId, 1));
      if (stage1) await closeIfDue(stage1);
    }

    const leaseId = randomUUID();
    const claim = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const t = now();

      if (snap.exists) {
        const existing = toAttempt(snap);
        // Resume: never a second form, never a timer reset.
        if (existing.status !== "creating") return { attempt: existing, create: false };
        if (existing.leaseUntil && existing.leaseUntil > t) {
          return { attempt: existing, create: false };
        }
        // The worker that claimed this attempt died: take over.
        tx.update(ref, timestamps({ leaseId, leaseUntil: t + leaseMs }));
        logEvent(tx, ref, "creation_recovered", { previousLeaseId: existing.leaseId });
        return { attempt: { ...existing, leaseId }, create: true };
      }

      if (t < quiz.opensAt.getTime()) {
        throw new QuizError("NOT_OPEN", "Kuis belum dibuka.", 403);
      }
      if (t >= quiz.closesAt.getTime()) {
        throw new QuizError("CLOSED", "Kuis sudah ditutup.", 403);
      }
      if (!quiz.stages[stage].templateFormId) {
        throw new QuizError("CONFIG", `Template form for stage ${stage} is not configured.`, 500);
      }
      if (stage === 2) {
        const stage1Snap = await tx.get(refFor(teamId, 1));
        const stage1 = stage1Snap.exists ? toAttempt(stage1Snap) : null;
        if (!stage1 || !ENDED.includes(stage1.status)) {
          throw new QuizError("STAGE1_NOT_FINISHED", "Tahap 1 belum selesai.", 409);
        }
      }

      const attempt: Attempt = {
        id: ref.id,
        quizId: quiz.id,
        teamId,
        stage,
        status: "creating",
        copyName: `[${quiz.id}] Tahap ${stage} — ${teamId} — ${ref.id}`,
        leaseId,
        leaseUntil: t + leaseMs,
        formId: null,
        formUrl: null,
        questions: [],
        createdAt: t,
        startedAt: null,
        deadlineAt: null,
        closeAt: null,
        submittedAt: null,
        closedAt: null,
        endedAt: null,
        lastCheckedAt: null,
        responseCount: 0,
        autoStarted: Boolean(options.auto),
        flags: [],
      };
      tx.create(ref, timestamps(attempt));
      logEvent(tx, ref, options.auto ? "claimed_auto" : "claimed", { to: "creating" });
      return { attempt, create: true };
    });

    if (!claim.create) return claim.attempt;
    return createForm(claim.attempt, leaseId);
  }

  async function createForm(attempt: Attempt, leaseId: string): Promise<Attempt> {
    const ref = attempts.doc(attempt.id);
    try {
      let formId = attempt.formId;
      if (!formId) {
        // A crashed worker may already have copied the template.
        formId =
          (await google.findFileByName(attempt.copyName)) ??
          (await google.copyFile(quiz.stages[attempt.stage].templateFormId, attempt.copyName));
        const savedId = formId;
        const kept = await db.runTransaction(async (tx) => {
          const current = toAttempt(await tx.get(ref));
          if (current.leaseId !== leaseId || current.status !== "creating") return false;
          tx.update(ref, { formId: savedId });
          return true;
        });
        if (!kept) {
          throw new QuizError("STARTING", "Formulir sedang disiapkan.", 409, true);
        }
      }

      const form = await google.getForm(formId);
      await google.setAcceptingResponses(formId, true);
      const separator = form.responderUri.includes("?") ? "&" : "?";
      const formUrl = `${form.responderUri}${separator}embedded=true`;

      return await db.runTransaction(async (tx) => {
        const current = toAttempt(await tx.get(ref));
        if (current.status !== "creating") return current;
        if (current.leaseId !== leaseId) {
          throw new QuizError("STARTING", "Formulir sedang disiapkan.", 409, true);
        }
        // The timer starts once the form is ready, so slow copies cost no time.
        const t = now();
        const deadlineAt = Math.min(
          t + quiz.stages[attempt.stage].durationSec * 1000,
          quiz.closesAt.getTime(),
        );
        const patch: Partial<Attempt> = {
          status: "in_progress",
          formId,
          formUrl,
          questions: form.questions,
          startedAt: t,
          deadlineAt,
          closeAt: deadlineAt + quiz.graceSec * 1000,
          leaseId: null,
          leaseUntil: null,
        };
        tx.update(ref, timestamps(patch));
        logEvent(tx, ref, "started", { from: "creating", to: "in_progress", formId, deadlineAt });
        return { ...current, ...patch };
      });
    } catch (error) {
      // Release the lease so the next call can retry right away.
      await db
        .runTransaction(async (tx) => {
          const current = toAttempt(await tx.get(ref));
          if (current.leaseId === leaseId && current.status === "creating") {
            tx.update(ref, { leaseUntil: null });
            logEvent(tx, ref, "creation_failed", { error: String((error as Error)?.message) });
          }
        })
        .catch(() => undefined);
      if (error instanceof QuizError) throw error;
      log("form creation failed", { attemptId: attempt.id, error });
      throw new QuizError(
        "GOOGLE_UNAVAILABLE",
        "Gagal menyiapkan formulir. Silakan coba lagi.",
        503,
        true,
      );
    }
  }

  // --------------------------------------------------- checking & closing

  async function closeIfDue(attempt: Attempt): Promise<Attempt> {
    if (attempt.status === "in_progress" && attempt.closeAt !== null && now() >= attempt.closeAt) {
      return closeAttempt(attempt.id, "deadline");
    }
    return attempt;
  }

  /** Polled while in progress: records a submission as soon as Google has one. */
  async function checkAttempt(id: string, options: { force?: boolean } = {}): Promise<Attempt> {
    const attempt = await getAttempt(id);
    if (!attempt) throw new QuizError("NOT_FOUND", "Attempt not found.", 404);
    if (attempt.status !== "in_progress") return attempt;
    if (attempt.closeAt !== null && now() >= attempt.closeAt) {
      return closeAttempt(id, "deadline");
    }

    const ref = attempts.doc(id);
    const interval = options.force ? forcedCheckIntervalMs : checkIntervalMs;
    const shouldCheck = await db.runTransaction(async (tx) => {
      const current = toAttempt(await tx.get(ref));
      const t = now();
      if (current.status !== "in_progress") return false;
      if (current.lastCheckedAt !== null && t - current.lastCheckedAt < interval) return false;
      tx.update(ref, timestamps({ lastCheckedAt: t }));
      return true;
    });
    if (!shouldCheck || !attempt.formId) return attempt;

    const responses = await google.listResponses(attempt.formId);
    if (responses.length === 0) return attempt;
    return finalize(attempt, "response_detected");
  }

  /** Closes the form and records the outcome. Safe to call any number of times. */
  async function closeAttempt(id: string, reason: string): Promise<Attempt> {
    const attempt = await getAttempt(id);
    if (!attempt) throw new QuizError("NOT_FOUND", "Attempt not found.", 404);
    if (attempt.status !== "in_progress") return attempt;
    return finalize(attempt, reason);
  }

  async function finalize(attempt: Attempt, reason: string): Promise<Attempt> {
    const ref = attempts.doc(attempt.id);
    const formId = attempt.formId!;

    // Close first, then read, so the list below is final.
    await google.setAcceptingResponses(formId, false);
    const responses = await google.listResponses(formId);
    const t = now();

    if (responses.length > 0) {
      await recordSubmission(attempt, responses);
    }

    return db.runTransaction(async (tx) => {
      const current = toAttempt(await tx.get(ref));
      if (current.status !== "in_progress") return current;

      const patch: Partial<Attempt> =
        responses.length > 0
          ? {
              status: "submitted",
              submittedAt: Date.parse(responses[0].createTime) || t,
              closedAt: t,
              endedAt: t,
              responseCount: responses.length,
              flags: flagsFor(attempt, responses),
            }
          : { status: "expired", closedAt: t, endedAt: t, responseCount: 0 };
      tx.update(ref, timestamps(patch));
      logEvent(tx, ref, patch.status!, {
        from: "in_progress",
        to: patch.status,
        reason,
        responseIds: responses.map((r) => r.responseId),
      });
      return { ...current, ...patch };
    });
  }

  function responseFlags(attempt: Attempt, response: FormResponse): string[] {
    const created = Date.parse(response.createTime);
    if (attempt.closeAt !== null && created > attempt.closeAt) return ["late"];
    if (attempt.deadlineAt !== null && created > attempt.deadlineAt) return ["late_within_grace"];
    return [];
  }

  function flagsFor(attempt: Attempt, responses: FormResponse[]) {
    const flags = new Set<string>();
    if (responses.length > 1) flags.add("multiple_responses");
    for (const r of responses) responseFlags(attempt, r).forEach((f) => flags.add(f));
    return [...flags];
  }

  async function recordSubmission(attempt: Attempt, responses: FormResponse[]) {
    const teamSnap = await db.collection("teams").doc(attempt.teamId).get();
    const team = teamSnap.data() ?? {};

    const mapped = responses.map((response) => ({
      responseId: response.responseId,
      googleCreateTime: response.createTime,
      googleLastSubmittedTime: response.lastSubmittedTime,
      totalScore: response.totalScore,
      flags: responseFlags(attempt, response),
      // Mapped by the copy's own question order, not by question id.
      answers: attempt.questions.map((q) => {
        const answer = response.answers[q.questionId];
        return {
          index: q.index,
          title: q.title,
          value: answer?.values.join(", ") ?? "",
          score: answer?.score ?? null,
          correct: answer?.correct ?? null,
        };
      }),
      rawResponse: JSON.parse(JSON.stringify(response.raw ?? null)),
    }));

    const first = mapped[0];
    const batch = db.batch();
    batch.set(db.collection("submissions").doc(attempt.id), {
      attemptId: attempt.id,
      quizId: attempt.quizId,
      teamId: attempt.teamId,
      stage: attempt.stage,
      // Every response is kept; reviewers decide which one counts.
      responses: mapped,
      responseCount: mapped.length,
      answers: first.answers,
      totalScore: first.totalScore,
      googleCreateTime: first.googleCreateTime,
      googleLastSubmittedTime: first.googleLastSubmittedTime,
      recordedAt: FieldValue.serverTimestamp(),
    });

    for (const response of mapped) {
      const key = `${attempt.id}#${response.responseId}`;
      batch.set(db.collection("sheetOutbox").doc(key.replace(/[/#]/g, "_")), {
        key,
        tab: attempt.stage === 1 ? "Tahap1" : "Tahap2",
        values: [
          key,
          attempt.id,
          response.responseId,
          team.name ?? attempt.teamId,
          team.institution ?? "",
          team.schoolAddress ?? "",
          (team.emails ?? []).join(", "),
          (team.members ?? []).join(", "),
          formatWib(attempt.startedAt),
          formatWib(attempt.deadlineAt),
          formatWib(Date.parse(response.googleCreateTime)),
          formatWib(Date.parse(response.googleLastSubmittedTime)),
          [...response.flags, ...(mapped.length > 1 ? ["multiple_responses"] : [])].join(", "),
          response.totalScore ?? "",
          ...response.answers.map((a) => a.value),
        ],
        questionCount: attempt.questions.length,
        createdAt: FieldValue.serverTimestamp(),
        tries: 0,
      });
    }
    await batch.commit();
  }

  // --------------------------------------------------------------- state

  function view(stage: Stage, attempt: Attempt | null): StageView {
    if (!attempt) {
      return {
        stage,
        status: "not_started",
        attemptId: null,
        formUrl: null,
        startedAt: null,
        deadlineAt: null,
        closeAt: null,
        submittedAt: null,
        endedAt: null,
        autoStarted: false,
      };
    }
    return {
      stage,
      status: attempt.status,
      attemptId: attempt.id,
      // The URL is only handed out while the stage is running.
      formUrl: attempt.status === "in_progress" ? attempt.formUrl : null,
      startedAt: attempt.startedAt,
      deadlineAt: attempt.deadlineAt,
      closeAt: attempt.closeAt,
      submittedAt: attempt.submittedAt,
      endedAt: attempt.endedAt,
      autoStarted: attempt.autoStarted,
    };
  }

  function stage2AutoStartAt(stage1: Attempt | null, stage2: Attempt | null) {
    if (!stage1 || stage2 || !ENDED.includes(stage1.status) || stage1.endedAt === null) return null;
    return stage1.endedAt + quiz.stage2StartCapSec * 1000;
  }

  async function safely<T>(fallback: T, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      log("background step failed", error);
      return fallback;
    }
  }

  async function getState(teamId: string): Promise<QuizState> {
    // One round trip for both stages.
    const [snap1, snap2] = await db.getAll(refFor(teamId, 1), refFor(teamId, 2));
    let stage1 = snap1.exists ? toAttempt(snap1) : null;
    let stage2 = snap2.exists ? toAttempt(snap2) : null;

    if (stage1) stage1 = await safely(stage1, () => closeIfDue(stage1!));
    if (stage2) stage2 = await safely(stage2, () => closeIfDue(stage2!));

    const autoAt = stage2AutoStartAt(stage1, stage2);
    if (autoAt !== null && now() >= autoAt && now() < quiz.closesAt.getTime()) {
      stage2 = await safely(stage2, () => startStage(teamId, 2, { auto: true }));
    }

    return {
      serverNow: now(),
      quiz: {
        id: quiz.id,
        title: quiz.title,
        opensAt: quiz.opensAt.getTime(),
        closesAt: quiz.closesAt.getTime(),
        graceSec: quiz.graceSec,
        stage2StartCapSec: quiz.stage2StartCapSec,
        stages: {
          1: { label: quiz.stages[1].label, durationSec: quiz.stages[1].durationSec },
          2: { label: quiz.stages[2].label, durationSec: quiz.stages[2].durationSec },
        },
      },
      stages: [view(1, stage1), view(2, stage2)],
      stage2AutoStartAt: stage2AutoStartAt(stage1, stage2),
    };
  }

  // --------------------------------------------------------------- sweep

  /** Safety net, run every minute: closes, detects, recovers and auto-starts. */
  async function sweep() {
    const summary = { closed: 0, checked: 0, recovered: 0, autoStarted: 0, errors: 0 };
    const t = now();

    const run = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (error) {
        summary.errors++;
        log("sweep step failed", error);
      }
    };

    const inProgress = await attempts.where("status", "==", "in_progress").get();
    await inBatches(inProgress.docs.map(toAttempt), 5, (a) =>
      run(async () => {
        if (a.quizId !== quiz.id) return;
        if (a.closeAt !== null && t >= a.closeAt) {
          await closeAttempt(a.id, "sweep");
          summary.closed++;
        } else {
          await checkAttempt(a.id);
          summary.checked++;
        }
      }),
    );

    const creating = await attempts.where("status", "==", "creating").get();
    await inBatches(creating.docs.map(toAttempt), 5, (a) =>
      run(async () => {
        if (a.quizId !== quiz.id || (a.leaseUntil !== null && a.leaseUntil > t)) return;
        await startStage(a.teamId, a.stage, { auto: a.autoStarted });
        summary.recovered++;
      }),
    );

    // Stage 2 needs a finished Stage 1, so equal counts mean no team awaits an
    // auto-start. Two count queries cost ~2 reads; the loop below costs two
    // reads per team every minute, which alone can exhaust the daily quota.
    const quizAttempts = attempts.where("quizId", "==", quiz.id);
    const awaitingStage2 = async () => {
      const [s1, s2] = await Promise.all([
        quizAttempts.where("stage", "==", 1).count().get(),
        quizAttempts.where("stage", "==", 2).count().get(),
      ]);
      return s1.data().count > s2.data().count;
    };

    if (t < quiz.closesAt.getTime() && (await awaitingStage2())) {
      const stage1s = await attempts.where("stage", "==", 1).get();
      await inBatches(stage1s.docs.map(toAttempt), 5, (a) =>
        run(async () => {
          if (a.quizId !== quiz.id) return;
          const stage2 = await getAttempt(attemptIdFor(a.teamId, 2));
          const autoAt = stage2AutoStartAt(a, stage2);
          if (autoAt !== null && t >= autoAt) {
            await startStage(a.teamId, 2, { auto: true });
            summary.autoStarted++;
          }
        }),
      );
    }

    return summary;
  }

  return {
    attemptIdFor,
    getAttempt,
    startStage,
    checkAttempt,
    closeAttempt,
    getState,
    sweep,
  };
}

export type Engine = ReturnType<typeof createEngine>;

async function inBatches<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(fn));
  }
}

/** "2026-12-01 19:05:12" in WIB. */
export function formatWib(ms: number | null) {
  if (ms === null || Number.isNaN(ms)) return "";
  return new Date(ms + 7 * 3600_000).toISOString().replace("T", " ").slice(0, 19);
}

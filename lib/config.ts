// Competition configuration. Every value can be overridden by an env var.
// All times are WIB (GMT+7) and stored with an explicit offset.

function num(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return value && Number.isFinite(parsed) ? parsed : fallback;
}

function date(value: string | undefined, fallback: string) {
  const parsed = new Date(value || fallback);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date in quiz config: ${value}`);
  }
  return parsed;
}

export type Stage = 1 | 2;

export const QUIZ = {
  // NEXT_PUBLIC_ so the browser sees the same id when it is overridden.
  id: process.env.NEXT_PUBLIC_QUIZ_ID || "envi-quiz-v-2026",
  title: "Environmental Quiz V — Babak Penyisihan",
  opensAt: date(process.env.QUIZ_OPENS_AT, "2026-12-01T19:00:00+07:00"),
  // "5 Desember 2026 pukul 24.00 WIB"
  closesAt: date(process.env.QUIZ_CLOSES_AT, "2026-12-06T00:00:00+07:00"),
  /** Tolerance after a deadline before the Google Form stops accepting responses. */
  graceSec: num(process.env.GRACE_SEC, 30),
  /**
   * OPEN DECISION: after Stage 1 ends, the team has this long to press
   * "Lanjut ke Tahap 2" before the server starts Stage 2 for them.
   */
  stage2StartCapSec: num(process.env.STAGE2_START_CAP_SEC, 600),
  stages: {
    1: {
      label: "Tahap 1 — Pilihan Ganda",
      durationSec: num(process.env.STAGE1_DURATION_SEC, 1500),
      templateFormId: process.env.STAGE1_TEMPLATE_FORM_ID || "",
    },
    2: {
      label: "Tahap 2 — Esai",
      durationSec: num(process.env.STAGE2_DURATION_SEC, 3600),
      templateFormId: process.env.STAGE2_TEMPLATE_FORM_ID || "",
    },
  } satisfies Record<Stage, { label: string; durationSec: number; templateFormId: string }>,
};

export function isStage(value: unknown): value is Stage {
  return value === 1 || value === 2;
}

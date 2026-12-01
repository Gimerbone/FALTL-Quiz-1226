// Full app path against real Firestore, Google and the master sheet, using a
// throwaway quiz id and 30-second stages. Cleans up everything it creates.
//   npm run check:app
import { cert, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { sheets as sheetsApi } from "@googleapis/sheets";
import { loadEnv } from "./env-file";

loadEnv();
import { QUIZ } from "../lib/config";
import { createEngine } from "../lib/server/engine";
import { createGoogleGateway, googleOAuthClient } from "../lib/server/google";
import { flushSheetOutbox } from "../lib/server/sheet-mirror";

const raw = process.env.FIREBASE_SERVICE_ACCOUNT!;
const account = JSON.parse(Buffer.from(raw, "base64").toString());
initializeApp({
  credential: cert({ projectId: account.project_id, clientEmail: account.client_email, privateKey: account.private_key }),
});
const db = getFirestore();
const google = createGoogleGateway();
const sheets = sheetsApi({ version: "v4", auth: googleOAuthClient() });
const spreadsheetId = process.env.MASTER_SHEET_ID!;

const TEAM = "e2e-check-team";
const now = Date.now();
const quiz = {
  ...QUIZ,
  id: "e2e-check",
  opensAt: new Date(now - 60_000),
  closesAt: new Date(now + 3600_000),
  graceSec: 5,
  stage2StartCapSec: 10,
  stages: {
    // Imports are hoisted above loadEnv(), so read the template ids here.
    1: { ...QUIZ.stages[1], durationSec: 30, templateFormId: process.env.STAGE1_TEMPLATE_FORM_ID! },
    2: { ...QUIZ.stages[2], durationSec: 30, templateFormId: process.env.STAGE2_TEMPLATE_FORM_ID! },
  },
};
const engine = createEngine({ db, google, quiz, checkIntervalMs: 0, forcedCheckIntervalMs: 0 });
let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function submit(responderUri: string, field: string, value: string) {
  const url = responderUri.replace(/\/viewform.*$/, "/formResponse");
  return fetch(url, { method: "POST", body: new URLSearchParams({ [field]: value }), redirect: "manual" });
}

async function main() {
  await db.collection("teams").doc(TEAM).set({
    name: "[UJI] Tim Uji Sistem",
    institution: "Uji",
    members: ["Penguji"],
    emails: [],
  });
  const formIds: string[] = [];
  try {
    // Stage 1: start twice (resume), submit, detect.
    const s1 = await engine.startStage(TEAM, 1);
    formIds.push(s1.formId!);
    const s1again = await engine.startStage(TEAM, 1);
    check("resume returns the same form and deadline", s1again.formId === s1.formId && s1again.deadlineAt === s1.deadlineAt);
    check("deadline = start + 30s", s1.deadlineAt! - s1.startedAt! === 30_000);

    const q = s1.questions[0];
    await submit(s1.formUrl!, `entry.${parseInt(q.questionId, 16)}`, "C. Tidak Sehat");
    const done = await engine.checkAttempt(s1.id, { force: true });
    check("Stage 1 submission detected", done.status === "submitted", done.status);
    const sub = (await db.collection("submissions").doc(s1.id).get()).data();
    check("answers stored in Firestore", sub?.answers?.[0]?.value === "C. Tidak Sehat", sub?.answers?.[0]?.value);

    const flushed = await flushSheetOutbox(db, sheets, spreadsheetId);
    const rows = await sheets.spreadsheets.values.get({ spreadsheetId, range: "Tahap1!A:N" });
    const row = rows.data.values?.find((r) => String(r[0]).startsWith(s1.id));
    check("row written to the master sheet (Tahap1)", Boolean(row), `flush: ${JSON.stringify(flushed)}`);

    // Stage 2: auto-start after the 10s cap, then expire without a response.
    await sleep(11_000);
    const sweep1 = await engine.sweep();
    const s2 = await engine.getAttempt(engine.attemptIdFor(TEAM, 2));
    if (s2?.formId) formIds.push(s2.formId);
    check("Stage 2 auto-started after the continue cap", s2?.status === "in_progress" && s2.autoStarted === true, JSON.stringify(sweep1));

    console.log("      waiting for Stage 2 deadline + grace (~36s)…");
    await sleep(s2!.closeAt! - Date.now() + 1000);
    const sweep2 = await engine.sweep();
    const ended = await engine.getAttempt(s2!.id);
    check("sweep expires Stage 2 after deadline + grace", ended?.status === "expired", JSON.stringify(sweep2));
    await submit(s2!.formUrl!, `entry.${parseInt(s2!.questions[0].questionId, 16)}`, "terlambat");
    check("late submission rejected by Google", (await google.listResponses(s2!.formId!)).length === 0);
  } finally {
    // Clean up: Firestore docs, form copies, sheet rows.
    for (const stage of [1, 2] as const) {
      const id = engine.attemptIdFor(TEAM, stage);
      await db.recursiveDelete(db.collection("attempts").doc(id));
      await db.collection("submissions").doc(id).delete();
    }
    await db.collection("teams").doc(TEAM).delete();
    for (const formId of formIds) await google.trashFile(formId).catch(() => {});
    const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: "sheets.properties" });
    for (const tab of meta.data.sheets ?? []) {
      const title = tab.properties?.title;
      if (title !== "Tahap1" && title !== "Tahap2") continue;
      const keys = await sheets.spreadsheets.values.get({ spreadsheetId, range: `${title}!A:A` });
      const indexes = (keys.data.values ?? [])
        .map((r, i) => (String(r[0]).startsWith(`${quiz.id}_`) ? i : -1))
        .filter((i) => i >= 0)
        .reverse();
      if (indexes.length) {
        await sheets.spreadsheets.batchUpdate({
          spreadsheetId,
          requestBody: {
            requests: indexes.map((i) => ({
              deleteDimension: {
                range: { sheetId: tab.properties!.sheetId!, dimension: "ROWS", startIndex: i, endIndex: i + 1 },
              },
            })),
          },
        });
      }
    }
    console.log("      cleaned up test data (Firestore, form copies, sheet rows)");
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed.");
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error(error?.response?.data?.error ?? error);
  process.exit(1);
});

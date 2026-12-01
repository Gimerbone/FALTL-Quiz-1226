// End-to-end check against real Google, using a throwaway copy of each template:
// copy -> publish -> open without login -> submit -> read -> close -> late submit rejected.
//   npm run check:forms
import { forms as formsApi } from "@googleapis/forms";
import { loadEnv } from "./env-file";

loadEnv();
import { createGoogleGateway, googleOAuthClient } from "../lib/server/google";

const google = createGoogleGateway();
const forms = formsApi({ version: "v1", auth: googleOAuthClient() });
let failures = 0;

function check(label: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
}

/** Google Forms entry ids are the question ids read as hexadecimal. */
function entryId(questionId: string) {
  return `entry.${parseInt(questionId, 16)}`;
}

async function submit(responderUri: string, answers: Record<string, string>) {
  const url = responderUri.replace(/\/viewform.*$/, "/formResponse");
  const body = new URLSearchParams(answers);
  const res = await fetch(url, { method: "POST", body, redirect: "manual" });
  const text = res.status === 200 ? await res.text() : "";
  return { status: res.status, text };
}

async function run(stage: 1 | 2, templateId: string) {
  console.log(`\n=== Stage ${stage} (template ${templateId}) ===`);
  const formId = await google.copyFile(templateId, `[e2e check] stage ${stage} ${new Date().toISOString()}`);
  try {
    const form = await google.getForm(formId);
    check("copy has all questions", form.questions.length === (stage === 1 ? 25 : 2), `${form.questions.length}`);

    const raw = await forms.forms.get({ formId });
    check("copy does not collect emails", (raw.data.settings?.emailCollectionType ?? "DO_NOT_COLLECT") === "DO_NOT_COLLECT", String(raw.data.settings?.emailCollectionType));
    check("copy is not a quiz", !raw.data.settings?.quizSettings?.isQuiz);
    console.log(`      copy published before setPublishSettings: ${JSON.stringify(raw.data.publishSettings?.publishState)}`);

    await google.setAcceptingResponses(formId, true);
    const url = `${form.responderUri}?embedded=true`;
    const page = await fetch(url, { redirect: "manual" });
    const html = page.status === 200 ? await page.text() : "";
    check("form opens without a Google login", page.status === 200 && !html.includes("accounts.google.com/ServiceLogin"), `HTTP ${page.status} ${page.headers.get("location") ?? ""}`);
    const frame = page.headers.get("x-frame-options");
    check("form can be embedded in an iframe", !frame || !/deny|sameorigin/i.test(frame), `x-frame-options: ${frame ?? "none"}`);

    const answers: Record<string, string> = {};
    const expected = stage === 1 ? "B. In-situ" : "Jawaban uji esai.";
    const q = form.questions[stage === 1 ? 1 : 0];
    answers[entryId(q.questionId)] = expected;
    const first = await submit(form.responderUri, answers);
    check("anonymous submission accepted", first.status === 200, `HTTP ${first.status}`);

    const responses = await google.listResponses(formId);
    const got = responses[0]?.answers[q.questionId]?.values.join(", ");
    check("response readable, mapped to the right question", responses.length === 1 && got === expected, `${responses.length} response(s), answer "${got}"`);

    await google.setAcceptingResponses(formId, false);
    const late = await submit(form.responderUri, answers);
    const after = await google.listResponses(formId);
    check("submission after closing is rejected by Google", after.length === 1, `HTTP ${late.status}, ${after.length} response(s)`);
  } finally {
    await google.trashFile(formId);
    console.log(`      copy ${formId} moved to trash`);
  }
}

async function main() {
  await run(1, process.env.STAGE1_TEMPLATE_FORM_ID!);
  await run(2, process.env.STAGE2_TEMPLATE_FORM_ID!);
  console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed.");
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error(error?.response?.data?.error ?? error);
  process.exit(1);
});

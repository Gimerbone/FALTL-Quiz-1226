// Builds the two template forms from resource/questions.json via the Forms API.
//   npm run templates:create            -> both stages
//   npm run templates:create -- 2       -> only Stage 2
// Templates are created UNPUBLISHED; each team's copy is published by the server.
import { readFileSync } from "node:fs";
import path from "node:path";
import { forms as formsApi, type forms_v1 } from "@googleapis/forms";
import { ROOT, loadEnv, upsertEnv } from "./env-file";

loadEnv();
import { googleOAuthClient } from "../lib/server/google";

type McQuestion = {
  number: number;
  question: string;
  options: string[];
  answer: string;
  answerReviewed: boolean;
};
type EssayQuestion = { number: number; question: string; context?: string };
type QuestionFile = {
  quiz: string;
  stage1: { pointsPerQuestion: number; questions: McQuestion[] };
  stage2: { questions: EssayQuestion[] };
};

const data: QuestionFile = JSON.parse(
  readFileSync(path.join(ROOT, "resource", "questions.json"), "utf8"),
);
const forms = formsApi({ version: "v1", auth: googleOAuthClient() });
const LETTERS = ["A", "B", "C", "D", "E"];

const SUBMIT_NOTE =
  "Tekan tombol Kirim sebelum waktu habis. Jawaban yang belum dikirim TIDAK tersimpan. " +
  "Formulir hanya dapat dikirim satu kali oleh ketua atau perwakilan tim, dan jawaban " +
  "yang sudah dikirim tidak dapat diubah.";

async function createForm(title: string, description: string, requests: forms_v1.Schema$Request[]) {
  const created = await forms.forms.create({
    unpublished: true,
    requestBody: { info: { title, documentTitle: title } },
  });
  const formId = created.data.formId!;
  await forms.forms.batchUpdate({
    formId,
    requestBody: {
      requests: [
        { updateFormInfo: { info: { description }, updateMask: "description" } },
        ...requests,
      ],
    },
  });
  return formId;
}

async function stage1() {
  const { questions, pointsPerQuestion } = data.stage1;
  const unreviewed = questions.filter((q) => !q.answerReviewed).map((q) => q.number);
  if (unreviewed.length) {
    throw new Error(`Answer key not reviewed for questions: ${unreviewed.join(", ")}`);
  }
  const requests: forms_v1.Schema$Request[] = [
    { updateSettings: { settings: { quizSettings: { isQuiz: true } }, updateMask: "quizSettings.isQuiz" } },
    ...questions.map((q, index) => {
      const options = q.options.map((text, i) => `${LETTERS[i]}. ${text}`);
      const correct = options[LETTERS.indexOf(q.answer)];
      if (!correct) throw new Error(`Question ${q.number}: answer ${q.answer} is not an option`);
      return {
        createItem: {
          location: { index },
          item: {
            title: `${q.number}. ${q.question}`,
            questionItem: {
              question: {
                // Not required, so a team can submit with blanks before time runs out.
                required: false,
                choiceQuestion: {
                  type: "RADIO",
                  options: options.map((value) => ({ value })),
                  shuffle: false,
                },
                grading: {
                  pointValue: pointsPerQuestion,
                  correctAnswers: { answers: [{ value: correct }] },
                },
              },
            },
          },
        },
      } satisfies forms_v1.Schema$Request;
    }),
  ];
  const formId = await createForm(
    `${data.quiz} — Tahap 1 (Pilihan Ganda)`,
    `25 soal pilihan ganda, waktu 25 menit. Pilih satu jawaban untuk setiap soal.\n\n${SUBMIT_NOTE}`,
    requests,
  );
  upsertEnv({ STAGE1_TEMPLATE_FORM_ID: formId });
  console.log(`Stage 1 template: https://docs.google.com/forms/d/${formId}/edit`);
}

async function stage2() {
  const requests: forms_v1.Schema$Request[] = data.stage2.questions.map((q, index) => ({
    createItem: {
      location: { index },
      item: {
        title: `Esai ${q.number}`,
        description: q.context ? `${q.context}\n\n${q.question}` : q.question,
        questionItem: {
          question: { required: false, textQuestion: { paragraph: true } },
        },
      },
    },
  }));
  const formId = await createForm(
    `${data.quiz} — Tahap 2 (Esai)`,
    `2 soal esai, waktu 60 menit. Tulis jawaban langsung pada kolom yang tersedia ` +
      `(unggah berkas tidak tersedia).\n\n${SUBMIT_NOTE}`,
    requests,
  );
  upsertEnv({ STAGE2_TEMPLATE_FORM_ID: formId });
  console.log(`Stage 2 template: https://docs.google.com/forms/d/${formId}/edit`);
}

async function main() {
  const only = process.argv[2];
  if (!only || only === "1") await stage1();
  if (!only || only === "2") await stage2();
  console.log(
    "\nManual settings to apply in each template (not available in the API):\n" +
      "  Settings > Responses: Allow response editing OFF; Limit to 1 response OFF (it forces a second Google login, which fails inside the iframe);\n" +
      "  Settings > Responses: Collect email addresses: Do not collect.\n" +
      "  Stage 1 only, Settings > Quizzes: Release marks: 'Later, after manual review';\n" +
      "    Respondents can see: missed questions OFF, correct answers OFF, point values OFF.\n" +
      "  Presentation: 'View results summary' OFF; 'Show link to submit another response' OFF.",
  );
}

main().catch((error) => {
  console.error(error?.response?.data ?? error);
  process.exit(1);
});

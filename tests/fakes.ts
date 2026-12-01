import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { FormResponse, GoogleGateway } from "../lib/server/google";
import { createEngine } from "../lib/server/engine";
import type { QuizConfig } from "../lib/server/engine";

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error("Run tests with `npm test` (starts the Firestore emulator).");
}

export const db = getFirestore(getApps()[0] ?? initializeApp({ projectId: "demo-trquiz" }));

export async function clearFirestore() {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  await fetch(`http://${host}/emulator/v1/projects/demo-trquiz/databases/(default)/documents`, {
    method: "DELETE",
  });
}

type FakeForm = { accepting: boolean; published: boolean; responses: FormResponse[]; name: string };

/** In-memory Drive + Forms. */
export class FakeGoogle implements GoogleGateway {
  forms = new Map<string, FakeForm>();
  copies = 0;
  failNextCopy = false;
  /** Simulates a crash after Drive made the copy but before we saved its id. */
  crashAfterCopy = false;
  copyDelayMs = 0;

  async copyFile(_templateId: string, name: string) {
    if (this.failNextCopy) {
      this.failNextCopy = false;
      throw Object.assign(new Error("quota"), { code: 429 });
    }
    if (this.copyDelayMs) await new Promise((r) => setTimeout(r, this.copyDelayMs));
    this.copies++;
    const id = `form-${this.copies}`;
    this.forms.set(id, { accepting: false, published: false, responses: [], name });
    if (this.crashAfterCopy) {
      this.crashAfterCopy = false;
      throw new Error("worker died");
    }
    return id;
  }

  async findFileByName(name: string) {
    for (const [id, form] of this.forms) if (form.name === name) return id;
    return null;
  }

  async getForm(formId: string) {
    return {
      responderUri: `https://docs.google.com/forms/d/e/${formId}/viewform`,
      questions: [
        { questionId: "q-a", title: "1. Soal satu", index: 0 },
        { questionId: "q-b", title: "2. Soal dua", index: 1 },
      ],
    };
  }

  async setAcceptingResponses(formId: string, accepting: boolean) {
    const form = this.forms.get(formId)!;
    form.published = true;
    form.accepting = accepting;
  }

  async listResponses(formId: string) {
    return [...this.forms.get(formId)!.responses];
  }

  async trashFile() {}

  /** A respondent submits; Google rejects it if the form is closed. */
  submit(formId: string, at: number, answers: Record<string, string> = { "q-a": "A. Benar" }) {
    const form = this.forms.get(formId)!;
    if (!form.accepting) return false;
    const iso = new Date(at).toISOString();
    form.responses.push({
      responseId: `resp-${form.responses.length + 1}`,
      createTime: iso,
      lastSubmittedTime: iso,
      totalScore: 1,
      answers: Object.fromEntries(
        Object.entries(answers).map(([q, v]) => [q, { values: [v], score: 1, correct: true }]),
      ),
      raw: {},
    });
    return true;
  }
}

export const T0 = Date.parse("2026-12-01T19:00:00+07:00");

export function testQuiz(overrides: Partial<QuizConfig> = {}): QuizConfig {
  return {
    id: "test-quiz",
    title: "Test",
    opensAt: new Date(T0),
    closesAt: new Date(T0 + 24 * 3600_000),
    graceSec: 30,
    stage2StartCapSec: 600,
    stages: {
      1: { label: "Tahap 1", durationSec: 1500, templateFormId: "tpl-1" },
      2: { label: "Tahap 2", durationSec: 3600, templateFormId: "tpl-2" },
    },
    ...overrides,
  };
}

export function setup(overrides: Partial<QuizConfig> = {}) {
  const clock = { now: T0 + 60_000 };
  const google = new FakeGoogle();
  const engine = createEngine({
    db,
    google,
    quiz: testQuiz(overrides),
    now: () => clock.now,
    checkIntervalMs: 0,
    forcedCheckIntervalMs: 0,
    log: () => {},
  });
  return { clock, google, engine };
}

import { auth as googleAuth, drive as driveApi } from "@googleapis/drive";
import { forms as formsApi } from "@googleapis/forms";
import { sheets as sheetsApi } from "@googleapis/sheets";

/**
 * Drive/Forms/Sheets calls run as the Google account that owns the form copies
 * (service accounts cannot own Drive files). Credentials come from an OAuth
 * refresh token created once with `npm run setup:google-token`.
 */

export type FormQuestion = { questionId: string; title: string; index: number };

export type FormResponse = {
  responseId: string;
  createTime: string;
  lastSubmittedTime: string;
  totalScore: number | null;
  answers: Record<
    string,
    { values: string[]; score: number | null; correct: boolean | null }
  >;
  raw: unknown;
};

/** The Google operations the quiz needs. Tests swap in a fake. */
export interface GoogleGateway {
  copyFile(templateId: string, name: string): Promise<string>;
  findFileByName(name: string): Promise<string | null>;
  getForm(formId: string): Promise<{ responderUri: string; questions: FormQuestion[] }>;
  setAcceptingResponses(formId: string, accepting: boolean): Promise<void>;
  listResponses(formId: string): Promise<FormResponse[]>;
  trashFile(fileId: string): Promise<void>;
}

export class RetryableError extends Error {
  readonly retryable = true;
}

function statusOf(error: unknown): number | undefined {
  const e = error as { code?: unknown; status?: unknown; response?: { status?: number } };
  const code = e?.response?.status ?? e?.status ?? e?.code;
  return typeof code === "number" ? code : undefined;
}

export function isRetryable(error: unknown) {
  if (error instanceof RetryableError) return true;
  const status = statusOf(error);
  return status === 429 || (status !== undefined && status >= 500);
}

/** Retries quota (429) and server (5xx) errors with exponential backoff and jitter. */
export async function withBackoff<T>(fn: () => Promise<T>, attempts = 4): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (error) {
      if (!isRetryable(error) || i >= attempts - 1) {
        if (isRetryable(error)) throw new RetryableError(String((error as Error)?.message ?? error));
        throw error;
      }
      const delay = 500 * 2 ** i + Math.random() * 300;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

export function googleOAuthClient() {
  const { GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REFRESH_TOKEN } =
    process.env;
  if (!GOOGLE_OAUTH_CLIENT_ID || !GOOGLE_OAUTH_CLIENT_SECRET || !GOOGLE_OAUTH_REFRESH_TOKEN) {
    throw new Error(
      "Google OAuth env vars are missing (GOOGLE_OAUTH_CLIENT_ID/SECRET/REFRESH_TOKEN).",
    );
  }
  const client = new googleAuth.OAuth2(GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET);
  client.setCredentials({ refresh_token: GOOGLE_OAUTH_REFRESH_TOKEN });
  return client;
}

function escapeDriveQuery(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export function createGoogleGateway(): GoogleGateway {
  const auth = googleOAuthClient();
  const drive = driveApi({ version: "v3", auth });
  const forms = formsApi({ version: "v1", auth });

  return {
    async copyFile(templateId, name) {
      const res = await withBackoff(() =>
        drive.files.copy({ fileId: templateId, requestBody: { name }, fields: "id" }),
      );
      if (!res.data.id) throw new RetryableError("Drive copy returned no file id");
      return res.data.id;
    },

    async findFileByName(name) {
      const res = await withBackoff(() =>
        drive.files.list({
          q: `name = '${escapeDriveQuery(name)}' and trashed = false`,
          fields: "files(id, createdTime)",
          orderBy: "createdTime",
          pageSize: 10,
        }),
      );
      return res.data.files?.[0]?.id ?? null;
    },

    async getForm(formId) {
      const res = await withBackoff(() => forms.forms.get({ formId }));
      const questions: FormQuestion[] = [];
      for (const item of res.data.items ?? []) {
        const questionId = item.questionItem?.question?.questionId;
        if (questionId) {
          questions.push({ questionId, title: item.title ?? "", index: questions.length });
        }
      }
      if (!res.data.responderUri) throw new RetryableError("Form has no responderUri yet");
      return { responderUri: res.data.responderUri, questions };
    },

    async setAcceptingResponses(formId, accepting) {
      await withBackoff(() =>
        forms.forms.setPublishSettings({
          formId,
          requestBody: {
            publishSettings: {
              publishState: { isPublished: true, isAcceptingResponses: accepting },
            },
            updateMask: "publishState",
          },
        }),
      );
    },

    async listResponses(formId) {
      const all: FormResponse[] = [];
      let pageToken: string | undefined;
      do {
        const res = await withBackoff(() => forms.forms.responses.list({ formId, pageToken }));
        for (const r of res.data.responses ?? []) {
          const answers: FormResponse["answers"] = {};
          for (const [questionId, answer] of Object.entries(r.answers ?? {})) {
            answers[questionId] = {
              values: (answer.textAnswers?.answers ?? []).map((a) => a.value ?? ""),
              score: answer.grade?.score ?? null,
              correct: answer.grade?.correct ?? null,
            };
          }
          all.push({
            responseId: r.responseId ?? "",
            createTime: r.createTime ?? "",
            lastSubmittedTime: r.lastSubmittedTime ?? r.createTime ?? "",
            totalScore: r.totalScore ?? null,
            answers,
            raw: r,
          });
        }
        pageToken = res.data.nextPageToken ?? undefined;
      } while (pageToken);
      return all.sort((a, b) => a.createTime.localeCompare(b.createTime));
    },

    async trashFile(fileId) {
      await withBackoff(() => drive.files.update({ fileId, requestBody: { trashed: true } }));
    },
  };
}

export function createSheetsClient() {
  return sheetsApi({ version: "v4", auth: googleOAuthClient() });
}

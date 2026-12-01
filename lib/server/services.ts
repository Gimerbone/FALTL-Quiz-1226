import "server-only";

import { QUIZ } from "../config";
import { createEngine, QuizError, type Engine } from "./engine";
import { adminDb } from "./firebase-admin";
import { createGoogleGateway, createSheetsClient } from "./google";
import { flushSheetOutbox } from "./sheet-mirror";
import { SessionError } from "./session";

let engine: Engine | null = null;

export function getEngine() {
  engine ??= createEngine({ db: adminDb(), google: createGoogleGateway(), quiz: QUIZ });
  return engine;
}

export async function flushSheet() {
  const spreadsheetId = process.env.MASTER_SHEET_ID;
  if (!spreadsheetId) return { written: 0, skipped: "no MASTER_SHEET_ID" };
  return flushSheetOutbox(adminDb(), createSheetsClient(), spreadsheetId);
}

/** Turns thrown errors into JSON responses; QuizError carries the status code. */
export function errorResponse(error: unknown) {
  if (error instanceof SessionError) {
    return Response.json(
      { error: error.code, message: error.message, retryable: false },
      { status: error.httpStatus },
    );
  }
  if (error instanceof QuizError) {
    return Response.json(
      { error: error.code, message: error.message, retryable: error.retryable },
      { status: error.httpStatus },
    );
  }
  console.error("[quiz] unexpected error", error);
  return Response.json(
    { error: "INTERNAL", message: "Terjadi kesalahan server. Silakan coba lagi.", retryable: true },
    { status: 500 },
  );
}

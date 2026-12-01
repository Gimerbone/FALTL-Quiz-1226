import { randomUUID } from "node:crypto";
import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import type { sheets_v4 } from "@googleapis/sheets";
import { withBackoff } from "./google";

/*
 * Mirrors submissions to the master spreadsheet. Firestore is the source of
 * truth: rows wait in `sheetOutbox` until written. Column A holds a unique key
 * (attemptId#responseId), so a retry updates the row instead of adding one.
 * One worker at a time holds `locks/sheetOutbox`, so appends never race.
 */

const BASE_HEADERS = [
  "Key",
  "Attempt ID",
  "Response ID",
  "Tim",
  "Sekolah",
  "Alamat Sekolah",
  "Email",
  "Anggota",
  "Mulai (WIB)",
  "Batas Waktu (WIB)",
  "Dikirim (WIB)",
  "Terakhir Dikirim (WIB)",
  "Catatan",
  "Skor",
];

export function headersFor(tab: string, questionCount: number) {
  const label = tab === "Tahap2" ? "Esai" : "Soal";
  return [...BASE_HEADERS, ...Array.from({ length: questionCount }, (_, i) => `${label} ${i + 1}`)];
}

function columnLetter(n: number) {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

type OutboxRow = { id: string; key: string; tab: string; values: (string | number)[]; questionCount: number };

export async function flushSheetOutbox(
  db: Firestore,
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  options: { limit?: number; now?: () => number } = {},
) {
  const now = options.now ?? (() => Date.now());
  const lockRef = db.collection("locks").doc("sheetOutbox");
  const holder = randomUUID();

  const acquired = await db.runTransaction(async (tx) => {
    const lock = await tx.get(lockRef);
    const until = (lock.get("until") as Timestamp | undefined)?.toMillis() ?? 0;
    if (until > now()) return false;
    tx.set(lockRef, { holder, until: Timestamp.fromMillis(now() + 90_000) });
    return true;
  });
  if (!acquired) return { written: 0, skipped: "locked" as const };

  try {
    const snap = await db.collection("sheetOutbox").orderBy("createdAt").limit(options.limit ?? 100).get();
    if (snap.empty) return { written: 0 };
    const rows: OutboxRow[] = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OutboxRow, "id">) }));

    const byTab = new Map<string, OutboxRow[]>();
    for (const row of rows) byTab.set(row.tab, [...(byTab.get(row.tab) ?? []), row]);

    await ensureTabs(sheets, spreadsheetId, byTab);

    for (const [tab, tabRows] of byTab) {
      const keys = await withBackoff(() =>
        sheets.spreadsheets.values.get({ spreadsheetId, range: `${tab}!A:A` }),
      );
      const rowOfKey = new Map<string, number>();
      (keys.data.values ?? []).forEach((v, i) => v[0] && rowOfKey.set(String(v[0]), i + 1));

      const updates: sheets_v4.Schema$ValueRange[] = [];
      const appends: (string | number)[][] = [];
      for (const row of tabRows) {
        const existing = rowOfKey.get(row.key);
        if (existing) {
          updates.push({
            range: `${tab}!A${existing}:${columnLetter(row.values.length)}${existing}`,
            values: [row.values],
          });
        } else {
          appends.push(row.values);
        }
      }
      if (updates.length) {
        await withBackoff(() =>
          sheets.spreadsheets.values.batchUpdate({
            spreadsheetId,
            requestBody: { valueInputOption: "RAW", data: updates },
          }),
        );
      }
      if (appends.length) {
        await withBackoff(() =>
          sheets.spreadsheets.values.append({
            spreadsheetId,
            range: `${tab}!A1`,
            valueInputOption: "RAW",
            insertDataOption: "INSERT_ROWS",
            requestBody: { values: appends },
          }),
        );
      }
    }

    const batch = db.batch();
    for (const row of rows) batch.delete(db.collection("sheetOutbox").doc(row.id));
    await batch.commit();
    return { written: rows.length };
  } catch (error) {
    const batch = db.batch();
    for (const doc of (await db.collection("sheetOutbox").limit(100).get()).docs) {
      batch.update(doc.ref, { tries: FieldValue.increment(1), lastError: String((error as Error)?.message ?? error) });
    }
    await batch.commit().catch(() => undefined);
    throw error;
  } finally {
    await db
      .runTransaction(async (tx) => {
        const lock = await tx.get(lockRef);
        if (lock.get("holder") === holder) tx.delete(lockRef);
      })
      .catch(() => undefined);
  }
}

async function ensureTabs(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  byTab: Map<string, OutboxRow[]>,
) {
  const meta = await withBackoff(() =>
    sheets.spreadsheets.get({ spreadsheetId, fields: "sheets.properties.title" }),
  );
  const existing = new Set((meta.data.sheets ?? []).map((s) => s.properties?.title));
  const missing = [...byTab.keys()].filter((tab) => !existing.has(tab));
  if (missing.length) {
    await withBackoff(() =>
      sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: missing.map((title) => ({
            addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } },
          })),
        },
      }),
    );
  }
  for (const [tab, rows] of byTab) {
    const header = await withBackoff(() =>
      sheets.spreadsheets.values.get({ spreadsheetId, range: `${tab}!A1:A1` }),
    );
    if (!header.data.values?.[0]?.[0]) {
      await withBackoff(() =>
        sheets.spreadsheets.values.update({
          spreadsheetId,
          range: `${tab}!A1`,
          valueInputOption: "RAW",
          requestBody: { values: [headersFor(tab, rows[0].questionCount)] },
        }),
      );
    }
  }
}

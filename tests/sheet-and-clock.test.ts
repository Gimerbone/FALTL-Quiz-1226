import { beforeEach, describe, expect, it, vi } from "vitest";
import type { sheets_v4 } from "@googleapis/sheets";
import { flushSheetOutbox } from "../lib/server/sheet-mirror";
import { serverTime, syncFrom } from "../lib/api-client";
import { clearFirestore, db } from "./fakes";

vi.mock("@/lib/firebase", () => ({ auth: {} }));

/** In-memory spreadsheet supporting the calls the mirror makes. */
function fakeSheets() {
  const tabs = new Map<string, (string | number)[][]>();
  const rowsOf = (range: string) => tabs.get(range.split("!")[0])!;
  const api = {
    spreadsheets: {
      get: async () => ({ data: { sheets: [...tabs.keys()].map((title) => ({ properties: { title } })) } }),
      batchUpdate: async ({ requestBody }: { requestBody: sheets_v4.Schema$BatchUpdateSpreadsheetRequest }) => {
        for (const r of requestBody.requests ?? []) tabs.set(r.addSheet!.properties!.title!, []);
        return { data: {} };
      },
      values: {
        get: async ({ range }: { range: string }) => ({
          data: { values: rowsOf(range).map((row) => [row[0]]) },
        }),
        update: async ({ range, requestBody }: { range: string; requestBody: { values: (string | number)[][] } }) => {
          rowsOf(range)[0] = requestBody.values[0];
          return { data: {} };
        },
        batchUpdate: async ({ requestBody }: { requestBody: { data: { range: string; values: (string | number)[][] }[] } }) => {
          for (const d of requestBody.data) {
            const row = Number(d.range.match(/!A(\d+):/)![1]);
            rowsOf(d.range)[row - 1] = d.values[0];
          }
          return { data: {} };
        },
        append: async ({ range, requestBody }: { range: string; requestBody: { values: (string | number)[][] } }) => {
          rowsOf(range).push(...requestBody.values);
          return { data: {} };
        },
      },
    },
  };
  return { tabs, api: api as unknown as sheets_v4.Sheets };
}

async function queue(key: string, values: (string | number)[]) {
  await db.collection("sheetOutbox").doc(key.replace("#", "_")).set({
    key,
    tab: "Tahap1",
    values: [key, ...values],
    questionCount: 2,
    createdAt: new Date(),
  });
}

describe("sheet mirror", () => {
  beforeEach(async () => {
    await clearFirestore();
  });

  it("upserts by key: retries update the row instead of duplicating it", async () => {
    const sheet = fakeSheets();
    await queue("att1#r1", ["first"]);
    await queue("att2#r1", ["other"]);
    expect(await flushSheetOutbox(db, sheet.api, "id")).toEqual({ written: 2 });

    await queue("att1#r1", ["updated"]); // a retry of the same submission
    await flushSheetOutbox(db, sheet.api, "id");

    const rows = sheet.tabs.get("Tahap1")!;
    expect(rows[0][0]).toBe("Key"); // header created once
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r[0] === "att1#r1")![1]).toBe("updated");
    expect((await db.collection("sheetOutbox").get()).size).toBe(0);
  });

  it("only one writer at a time", async () => {
    const sheet = fakeSheets();
    await queue("att1#r1", ["x"]);
    const results = await Promise.all([
      flushSheetOutbox(db, sheet.api, "id"),
      flushSheetOutbox(db, sheet.api, "id"),
    ]);
    // Either one flush is skipped (locked) or the second finds nothing left to write.
    expect(results.reduce((sum, r) => sum + r.written, 0)).toBe(1);
    expect(sheet.tabs.get("Tahap1")!.filter((r) => r[0] === "att1#r1")).toHaveLength(1);
  });
});

describe("clock skew", () => {
  it("countdown uses server time plus monotonic elapsed, ignoring the device clock", () => {
    let perf = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => perf);
    vi.spyOn(Date, "now").mockReturnValue(0); // device clock badly wrong

    const serverNow = 1_700_000_000_000;
    const sync = syncFrom(serverNow);
    perf += 5_000;
    expect(serverTime(sync)).toBe(serverNow + 5_000);
    vi.restoreAllMocks();
  });
});

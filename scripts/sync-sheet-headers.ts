// Rewrites row 1 of Tahap1/Tahap2 in the master sheet to the current column
// layout. Only safe while the tabs hold no data rows; refuses otherwise.
//   npx tsx scripts/sync-sheet-headers.ts
import { sheets as sheetsApi } from "@googleapis/sheets";
import { loadEnv } from "./env-file";

loadEnv();
import { googleOAuthClient } from "../lib/server/google";
import { headersFor } from "../lib/server/sheet-mirror";

const COUNTS: Record<string, number> = { Tahap1: 25, Tahap2: 2 };

async function main() {
  const sheets = sheetsApi({ version: "v4", auth: googleOAuthClient() });
  const spreadsheetId = process.env.MASTER_SHEET_ID!;
  for (const [tab, count] of Object.entries(COUNTS)) {
    const rows = (await sheets.spreadsheets.values.get({ spreadsheetId, range: `${tab}!A:A` })).data.values ?? [];
    if (rows.length > 1) throw new Error(`${tab} already has ${rows.length - 1} data row(s); not rewriting headers.`);
    const headers = headersFor(tab, count);
    await sheets.spreadsheets.values.clear({ spreadsheetId, range: `${tab}!1:1` });
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${tab}!A1`,
      valueInputOption: "RAW",
      requestBody: { values: [headers] },
    });
    console.log(`${tab}: ${headers.slice(0, 9).join(" | ")} | … (${headers.length} columns)`);
  }
}

main().catch((error) => {
  console.error(error?.message ?? error);
  process.exit(1);
});

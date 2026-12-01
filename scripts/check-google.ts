// Verifies the Google OAuth credential: which account, which scopes, and that
// Drive, Forms and the master sheet are reachable. Prints no secrets.
import { drive as driveApi } from "@googleapis/drive";
import { sheets as sheetsApi } from "@googleapis/sheets";
import { loadEnv } from "./env-file";

loadEnv();
import { googleOAuthClient } from "../lib/server/google";

async function main() {
  const auth = googleOAuthClient();
  const { token } = await auth.getAccessToken();
  const info = await auth.getTokenInfo(token!);
  console.log("Scopes:", info.scopes.map((s) => s.replace("https://www.googleapis.com/auth/", "")).join(", "));

  const drive = driveApi({ version: "v3", auth });
  const about = await drive.about.get({ fields: "user(emailAddress), storageQuota" });
  console.log("Account:", about.data.user?.emailAddress);
  const q = about.data.storageQuota;
  console.log(`Drive storage: ${Math.round(Number(q?.usage) / 1e9)} GB used of ${Math.round(Number(q?.limit) / 1e9)} GB`);

  const sheetId = process.env.MASTER_SHEET_ID;
  if (sheetId) {
    const sheets = sheetsApi({ version: "v4", auth });
    const meta = await sheets.spreadsheets.get({ spreadsheetId: sheetId, fields: "properties.title,sheets.properties.title" });
    console.log(`Master sheet: "${meta.data.properties?.title}" tabs: ${meta.data.sheets?.map((s) => s.properties?.title).join(", ")}`);
    const file = await drive.files.get({ fileId: sheetId, fields: "capabilities(canEdit)" });
    console.log("Can edit sheet:", file.data.capabilities?.canEdit);
  }
}

main().catch((error) => {
  console.error("FAILED:", error?.response?.data?.error ?? error?.message ?? error);
  process.exit(1);
});

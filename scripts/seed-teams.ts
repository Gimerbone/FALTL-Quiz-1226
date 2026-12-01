// Registers teams and the Google emails allowed to sign in for each one.
//   npm run teams:seed                 -> reads resource/teams.csv
// CSV header: teamId,name,institution,members,emails
//   - members and emails separated by ";" (emails: the ketua first, then any representative)
//   - teamId may be left empty (derived from name + institution)
// Teams sign in with Google; the first sign-in links the account to its team.
// Safe to re-run: existing teams are updated, not duplicated.
import { readFileSync } from "node:fs";
import path from "node:path";
import { cert, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { ROOT, loadEnv } from "./env-file";

loadEnv();
const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT missing. Run `npm run setup:env`.");
const account = JSON.parse(raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString());
initializeApp({
  credential: cert({
    projectId: account.project_id,
    clientEmail: account.client_email,
    privateKey: account.private_key,
  }),
});
const db = getFirestore();

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field.trim());
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function slug(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

const list = (value: string | undefined) =>
  (value ?? "")
    .split(";")
    .map((v) => v.trim())
    .filter(Boolean);

async function main() {
  const file = path.join(ROOT, "resource", process.argv[2] ?? "teams.csv");
  const [header, ...rows] = parseCsv(readFileSync(file, "utf8").replace(/^﻿/, ""));
  const col = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name);
  const idx = {
    teamId: col("teamid"),
    name: col("name"),
    institution: col("institution"),
    members: col("members"),
    emails: col("emails") >= 0 ? col("emails") : col("email"),
  };
  if (idx.name < 0 || idx.emails < 0) throw new Error("CSV needs at least name and emails columns");

  const teams = rows.map((row) => {
    const name = row[idx.name];
    const institution = idx.institution >= 0 ? row[idx.institution] : "";
    const emails = list(row[idx.emails]).map((e) => e.toLowerCase());
    if (!name || emails.length === 0) throw new Error(`Row without name or email: ${row.join(",")}`);
    for (const email of emails) {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error(`Invalid email: ${email}`);
    }
    return {
      teamId: (idx.teamId >= 0 && row[idx.teamId]) || slug(`${name}-${institution}`),
      name,
      institution,
      members: idx.members >= 0 ? list(row[idx.members]) : [],
      emails,
    };
  });

  // One Google account may belong to only one team.
  const owner = new Map<string, string>();
  for (const team of teams) {
    for (const email of team.emails) {
      const other = owner.get(email);
      if (other && other !== team.teamId) throw new Error(`${email} is in both ${other} and ${team.teamId}`);
      owner.set(email, team.teamId);
    }
  }
  const ids = teams.map((t) => t.teamId);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length) throw new Error(`Duplicate team ids: ${dupes.join(", ")}`);

  const batch = db.batch();
  for (const { teamId, ...data } of teams) {
    batch.set(db.collection("teams").doc(teamId), data, { merge: true });
  }
  await batch.commit();
  for (const t of teams) console.log(`✓ ${t.teamId}  ${t.emails.join(", ")}`);
  console.log(`\n${teams.length} teams registered.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

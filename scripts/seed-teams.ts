// Creates one email/password account per team (the ketua) and its teams/{teamId} doc.
//   npm run teams:seed                 -> reads resource/teams.csv
// CSV header: teamId,name,institution,members,email,password
//   - members separated by ";"; teamId and password may be left empty
//   - generated passwords are written to resource/team-credentials.csv
// Safe to re-run: existing accounts are updated, not duplicated.
import { randomInt } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cert, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { ROOT, loadEnv } from "./env-file";

loadEnv();
const raw = process.env.FIREBASE_SERVICE_ACCOUNT!;
const account = JSON.parse(raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString());
initializeApp({ credential: cert({ projectId: account.project_id, clientEmail: account.client_email, privateKey: account.private_key }) });
const auth = getAuth();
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
    }
    else if (c === "\n" || c === "\r") {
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

function password() {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length: 10 }, () => chars[randomInt(chars.length)]).join("");
}

async function main() {
  const file = path.join(ROOT, "resource", process.argv[2] ?? "teams.csv");
  const [header, ...rows] = parseCsv(readFileSync(file, "utf8").replace(/^﻿/, ""));
  const col = (name: string) => header.findIndex((h) => h.toLowerCase() === name);
  const idx = {
    teamId: col("teamid"),
    name: col("name"),
    institution: col("institution"),
    members: col("members"),
    email: col("email"),
    password: col("password"),
  };
  if (idx.name < 0 || idx.email < 0) throw new Error("CSV needs at least name and email columns");

  const credentials: string[][] = [["teamId", "name", "institution", "email", "password"]];
  for (const row of rows) {
    const name = row[idx.name];
    const email = row[idx.email].toLowerCase();
    const institution = idx.institution >= 0 ? row[idx.institution] : "";
    const teamId = (idx.teamId >= 0 && row[idx.teamId]) || slug(`${name}-${institution}`);
    const members = idx.members >= 0 ? row[idx.members].split(";").map((m) => m.trim()).filter(Boolean) : [];
    const given = idx.password >= 0 ? row[idx.password] : "";

    let uid: string;
    let pass = given;
    try {
      const existing = await auth.getUserByEmail(email);
      uid = existing.uid;
      if (given) await auth.updateUser(uid, { password: given, displayName: name });
      else pass = "(tidak diubah)";
    } catch {
      pass = given || password();
      uid = (await auth.createUser({ email, password: pass, displayName: name, emailVerified: true })).uid;
    }
    await auth.setCustomUserClaims(uid, { teamId });
    await db.collection("teams").doc(teamId).set(
      { name, institution, members, email, ownerUid: uid },
      { merge: true },
    );
    credentials.push([teamId, name, institution, email, pass]);
    console.log(`✓ ${teamId} (${email})`);
  }

  const out = path.join(ROOT, "resource", "team-credentials.csv");
  writeFileSync(
    out,
    credentials.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n"),
  );
  console.log(`\n${rows.length} teams seeded. Credentials: ${out}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

// Publishes firestore.rules with the Admin SDK (no `firebase login` needed).
//   npm run rules:deploy
import { readFileSync } from "node:fs";
import path from "node:path";
import { cert, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getSecurityRules } from "firebase-admin/security-rules";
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

async function main() {
  // Fails early if the Firestore database has not been created yet.
  await getFirestore().collection("teams").limit(1).get();
  console.log(`Firestore reachable (project ${account.project_id}).`);
  const source = readFileSync(path.join(ROOT, "firestore.rules"), "utf8");
  const ruleset = await getSecurityRules().releaseFirestoreRulesetFromSource(source);
  console.log(`Rules published: ${ruleset.name}`);
}

main().catch((error) => {
  console.error(error?.message ?? error);
  process.exit(1);
});

// Copies credentials from .secrets/ into .env.local without printing them.
//   .secrets/firebase-admin.json  -> FIREBASE_SERVICE_ACCOUNT (base64)
//   .secrets/oauth-client.json    -> GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET
// Also creates CRON_SECRET if missing.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ROOT, loadEnv, upsertEnv } from "./env-file";

loadEnv();
const secrets = path.join(ROOT, ".secrets");
const values: Record<string, string> = {};

const adminFile = path.join(secrets, "firebase-admin.json");
if (existsSync(adminFile)) {
  const raw = readFileSync(adminFile, "utf8");
  JSON.parse(raw); // fail loudly on a bad file
  values.FIREBASE_SERVICE_ACCOUNT = Buffer.from(raw).toString("base64");
} else {
  console.warn("Missing .secrets/firebase-admin.json (Firebase service account key).");
}

const oauthFile = path.join(secrets, "oauth-client.json");
if (existsSync(oauthFile)) {
  const json = JSON.parse(readFileSync(oauthFile, "utf8"));
  const client = json.installed ?? json.web;
  if (!client?.client_id) throw new Error("oauth-client.json has no client_id");
  values.GOOGLE_OAUTH_CLIENT_ID = client.client_id;
  values.GOOGLE_OAUTH_CLIENT_SECRET = client.client_secret;
} else {
  console.warn("Missing .secrets/oauth-client.json (Desktop OAuth client).");
}

if (!process.env.CRON_SECRET) values.CRON_SECRET = randomBytes(24).toString("hex");

if (Object.keys(values).length) upsertEnv(values);

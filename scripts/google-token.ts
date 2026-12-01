// One-time: sign in as the account that will own the form copies and save its
// refresh token to .env.local. Run `npm run setup:google-token`, open the URL.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { auth } from "@googleapis/drive";
import { loadEnv, upsertEnv } from "./env-file";

loadEnv();
const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error("Run `npm run setup:env` first (needs .secrets/oauth-client.json).");
  process.exit(1);
}

const SCOPES = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/forms.body",
  "https://www.googleapis.com/auth/forms.responses.readonly",
  "https://www.googleapis.com/auth/spreadsheets",
];

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const code = url.searchParams.get("code");
  if (!code) {
    res.writeHead(400).end("No code in request.");
    return;
  }
  try {
    const { tokens } = await client.getToken(code);
    if (!tokens.refresh_token) throw new Error("Google returned no refresh token. Try again.");
    upsertEnv({ GOOGLE_OAUTH_REFRESH_TOKEN: tokens.refresh_token });
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Selesai. Token tersimpan di .env.local — tab ini boleh ditutup.");
    console.log("Done.");
  } catch (error) {
    res.writeHead(500).end(String(error));
    console.error(error);
    process.exitCode = 1;
  } finally {
    server.close();
  }
});

let client: InstanceType<typeof auth.OAuth2>;
server.listen(0, "127.0.0.1", () => {
  const { port } = server.address() as AddressInfo;
  client = new auth.OAuth2(clientId, clientSecret, `http://127.0.0.1:${port}`);
  const url = client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: SCOPES,
  });
  console.log("\nOpen this URL and sign in as the form-owner account:\n");
  console.log(url, "\n");
});

import "server-only";

import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth } from "./firebase-admin";
import { QuizError } from "./engine";

/** Any signed-in Google account (registered or not). */
export async function verifyBearer(
  request: Request,
  // Checking revocation costs a round trip to Firebase Auth on every call, so
  // only organizer routes do it; the quiz page polls every few seconds.
  { checkRevoked = false }: { checkRevoked?: boolean } = {},
): Promise<DecodedIdToken> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) throw new QuizError("UNAUTHENTICATED", "Silakan masuk terlebih dahulu.", 401);
  try {
    return await adminAuth().verifyIdToken(token, checkRevoked);
  } catch {
    throw new QuizError("UNAUTHENTICATED", "Sesi berakhir. Silakan masuk kembali.", 401);
  }
}

/** The team account (ketua). Its teamId comes from a custom claim set by the seed script. */
export async function requireTeam(request: Request) {
  const token = await verifyBearer(request);
  const teamId = typeof token.teamId === "string" ? token.teamId : null;
  if (!teamId) throw new QuizError("FORBIDDEN", "Akun ini bukan akun tim.", 403);
  return { uid: token.uid, teamId };
}

export function adminEmails() {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowlistedAdmin(token: DecodedIdToken) {
  return Boolean(token.email_verified && token.email && adminEmails().includes(token.email.toLowerCase()));
}

export async function requireAdmin(request: Request) {
  const token = await verifyBearer(request, { checkRevoked: true });
  if (token.admin !== true && !isAllowlistedAdmin(token)) {
    throw new QuizError("FORBIDDEN", "Akses khusus panitia.", 403);
  }
  return token;
}

export function requireCron(request: Request) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization");
  const query = new URL(request.url).searchParams.get("secret");
  if (!secret || (header !== `Bearer ${secret}` && query !== secret)) {
    throw new QuizError("FORBIDDEN", "Forbidden", 403);
  }
}

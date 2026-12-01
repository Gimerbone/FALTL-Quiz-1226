import "server-only";

import { adminAuth } from "./firebase-admin";
import type { SessionClaims } from "./session";

/** Replaces this user's teamId/admin claims. Returns true if they changed. */
export async function applyClaims(uid: string, claims: SessionClaims) {
  const user = await adminAuth().getUser(uid);
  const current = user.customClaims ?? {};
  if (current.teamId === claims.teamId && current.admin === claims.admin) return false;
  const next: Record<string, unknown> = { ...current };
  delete next.teamId;
  delete next.admin;
  await adminAuth().setCustomUserClaims(uid, { ...next, ...claims });
  return true;
}

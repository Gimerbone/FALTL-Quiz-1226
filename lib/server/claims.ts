import "server-only";

import { adminAuth } from "./firebase-admin";
import type { SessionClaims } from "./session";

/**
 * Replaces this user's teamId/admin claims. Returns true if they changed.
 * Pass the caller's decoded token: when its claims already match, no call to
 * Firebase Auth is needed.
 */
export async function applyClaims(
  uid: string,
  claims: SessionClaims,
  token?: Record<string, unknown>,
) {
  if (token && token.teamId === claims.teamId && token.admin === claims.admin) return false;
  const user = await adminAuth().getUser(uid);
  const current = user.customClaims ?? {};
  const stored = current.teamId === claims.teamId && current.admin === claims.admin;
  if (!stored) {
    const next: Record<string, unknown> = { ...current };
    delete next.teamId;
    delete next.admin;
    await adminAuth().setCustomUserClaims(uid, { ...next, ...claims });
  }
  // With a token: it is out of date here, so the client must refresh it even
  // if the stored claims were already right.
  return token ? true : !stored;
}

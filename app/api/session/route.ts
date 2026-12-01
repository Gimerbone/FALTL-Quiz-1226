import { FieldValue } from "firebase-admin/firestore";
import { adminEmails } from "@/lib/server/auth";
import { QuizError } from "@/lib/server/engine";
import { adminAuth, adminDb } from "@/lib/server/firebase-admin";
import { errorResponse } from "@/lib/server/services";
import { SessionError, resolveSession } from "@/lib/server/session";

/**
 * Called once after Google sign-in. Links the account to its team (or the
 * organizer role) through custom claims; the client then refreshes its ID token.
 */
export async function POST(request: Request) {
  try {
    const header = request.headers.get("authorization") ?? "";
    const token = await adminAuth()
      .verifyIdToken(header.replace(/^Bearer /, ""))
      .catch(() => {
        throw new QuizError("UNAUTHENTICATED", "Silakan masuk terlebih dahulu.", 401);
      });

    let claims;
    try {
      claims = await resolveSession(adminDb(), token, adminEmails());
    } catch (error) {
      if (error instanceof SessionError) throw new QuizError(error.code, error.message, 403);
      throw error;
    }

    const user = await adminAuth().getUser(token.uid);
    const current = user.customClaims ?? {};
    const changed = current.teamId !== claims.teamId || current.admin !== claims.admin;
    if (changed) {
      const next: Record<string, unknown> = { ...current };
      delete next.teamId;
      delete next.admin;
      await adminAuth().setCustomUserClaims(token.uid, { ...next, ...claims });
    }
    if (claims.teamId) {
      await adminDb()
        .collection("teams")
        .doc(claims.teamId)
        .update({
          memberUids: FieldValue.arrayUnion(token.uid),
          lastLoginAt: FieldValue.serverTimestamp(),
        });
    }
    return Response.json({ ...claims, refresh: changed });
  } catch (error) {
    return errorResponse(error);
  }
}

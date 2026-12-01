import { FieldValue } from "firebase-admin/firestore";
import { adminEmails, verifyBearer } from "@/lib/server/auth";
import { applyClaims } from "@/lib/server/claims";
import { adminDb } from "@/lib/server/firebase-admin";
import { errorResponse } from "@/lib/server/services";
import { resolveSession } from "@/lib/server/session";

/**
 * Called after Google sign-in. Links the account to its team and/or the
 * organizer role through custom claims. No teamId in the answer means the
 * account still has to register a team. The client refreshes its ID token
 * when `refresh` is true.
 */
export async function POST(request: Request) {
  try {
    const token = await verifyBearer(request);
    const claims = await resolveSession(adminDb(), token, adminEmails());
    const refresh = await applyClaims(token.uid, claims);
    if (claims.teamId) {
      await adminDb()
        .collection("teams")
        .doc(claims.teamId)
        .update({
          memberUids: FieldValue.arrayUnion(token.uid),
          lastLoginAt: FieldValue.serverTimestamp(),
        });
    }
    return Response.json({ ...claims, refresh });
  } catch (error) {
    return errorResponse(error);
  }
}

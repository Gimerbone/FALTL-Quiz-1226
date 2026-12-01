import { adminAuth } from "@/lib/server/firebase-admin";
import { isAllowlistedAdmin } from "@/lib/server/auth";
import { QuizError } from "@/lib/server/engine";
import { errorResponse } from "@/lib/server/services";

/**
 * Called after an organizer signs in with Google. Grants the `admin` custom
 * claim to allowlisted, verified emails (ADMIN_EMAILS). The client then
 * refreshes its ID token to pick the claim up.
 */
export async function POST(request: Request) {
  try {
    const header = request.headers.get("authorization") ?? "";
    const token = await adminAuth()
      .verifyIdToken(header.replace(/^Bearer /, ""))
      .catch(() => {
        throw new QuizError("UNAUTHENTICATED", "Silakan masuk terlebih dahulu.", 401);
      });
    if (!isAllowlistedAdmin(token)) {
      throw new QuizError("FORBIDDEN", "Email ini tidak terdaftar sebagai panitia.", 403);
    }
    if (token.admin !== true) {
      const user = await adminAuth().getUser(token.uid);
      await adminAuth().setCustomUserClaims(token.uid, { ...user.customClaims, admin: true });
      return Response.json({ admin: true, refresh: true });
    }
    return Response.json({ admin: true, refresh: false });
  } catch (error) {
    return errorResponse(error);
  }
}

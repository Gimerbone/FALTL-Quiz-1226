import { connection } from "next/server";
import { QUIZ } from "@/lib/config";
import { adminEmails, verifyBearer } from "@/lib/server/auth";
import { applyClaims } from "@/lib/server/claims";
import { adminDb } from "@/lib/server/firebase-admin";
import { errorResponse } from "@/lib/server/services";
import { registerTeam, resolveSession, validateTeam } from "@/lib/server/session";

/** The signed-in account's team, or null if it has not registered yet. */
export async function GET(request: Request) {
  await connection();
  try {
    const token = await verifyBearer(request);
    const claims = await resolveSession(adminDb(), token, adminEmails());
    if (!claims.teamId) return Response.json({ team: null });
    const team = await adminDb().collection("teams").doc(claims.teamId).get();
    return Response.json({
      team: {
        id: team.id,
        name: team.get("name") ?? "",
        institution: team.get("institution") ?? "",
        schoolAddress: team.get("schoolAddress") ?? "",
        members: team.get("members") ?? [],
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Registers the team of this Google account (or edits it before Stage 1 starts). */
export async function POST(request: Request) {
  try {
    const token = await verifyBearer(request);
    const input = validateTeam(await request.json().catch(() => null));
    const teamId = await registerTeam(adminDb(), token, input, {
      quizId: QUIZ.id,
      now: Date.now(),
      closesAt: QUIZ.closesAt.getTime(),
    });
    const claims = await resolveSession(adminDb(), token, adminEmails());
    const refresh = await applyClaims(token.uid, { ...claims, teamId }, token);
    return Response.json({ teamId, refresh });
  } catch (error) {
    return errorResponse(error);
  }
}

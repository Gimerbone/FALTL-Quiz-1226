import { after, connection } from "next/server";
import { QUIZ } from "@/lib/config";
import { requireTeam } from "@/lib/server/auth";
import { QuizError } from "@/lib/server/engine";
import { adminDb } from "@/lib/server/firebase-admin";
import { errorResponse, flushSheet, getEngine } from "@/lib/server/services";

export const maxDuration = 60;

export async function GET(request: Request, ctx: RouteContext<"/api/quizzes/[quizId]/state">) {
  // Request-time only: never prerender (the catch below would swallow the bailout).
  await connection();
  try {
    const { quizId } = await ctx.params;
    const { teamId } = await requireTeam(request);
    if (quizId !== QUIZ.id) throw new QuizError("NOT_FOUND", "Kuis tidak ditemukan.", 404);

    const [state, team] = await Promise.all([
      getEngine().getState(teamId),
      adminDb().collection("teams").doc(teamId).get(),
    ]);
    if (state.stages.some((s) => s.status === "submitted")) {
      after(() => flushSheet().catch((e) => console.error("[sheet] flush failed", e)));
    }
    if (!team.exists) {
      throw new QuizError("NO_TEAM", "Data tim tidak ditemukan. Silakan daftar ulang.", 403);
    }
    return Response.json({
      ...state,
      team: { id: teamId, name: team.get("name") ?? teamId, institution: team.get("institution") ?? "" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

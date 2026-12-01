import { QUIZ, isStage } from "@/lib/config";
import { requireTeam } from "@/lib/server/auth";
import { QuizError } from "@/lib/server/engine";
import { adminDb } from "@/lib/server/firebase-admin";
import { errorResponse, getEngine } from "@/lib/server/services";

export const maxDuration = 60;

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/quizzes/[quizId]/stages/[stage]/start">,
) {
  try {
    const { quizId, stage: stageParam } = await ctx.params;
    const { teamId } = await requireTeam(request);
    const stage = Number(stageParam);
    if (quizId !== QUIZ.id || !isStage(stage)) {
      throw new QuizError("NOT_FOUND", "Kuis tidak ditemukan.", 404);
    }

    if (!(await adminDb().collection("teams").doc(teamId).get()).exists) {
      throw new QuizError("NO_TEAM", "Data tim tidak ditemukan. Silakan daftar ulang.", 403);
    }
    const attempt = await getEngine().startStage(teamId, stage);
    if (attempt.status === "creating") {
      // Another request is creating the form right now: ask the client to retry.
      throw new QuizError("STARTING", "Formulir sedang disiapkan.", 409, true);
    }
    return Response.json({
      attemptId: attempt.id,
      formUrl: attempt.status === "in_progress" ? attempt.formUrl : null,
      deadlineAt: attempt.deadlineAt,
      closeAt: attempt.closeAt,
      serverNow: Date.now(),
      status: attempt.status,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

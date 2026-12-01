import { after, connection } from "next/server";
import { requireTeam } from "@/lib/server/auth";
import { QuizError } from "@/lib/server/engine";
import { errorResponse, flushSheet, getEngine } from "@/lib/server/services";

export const maxDuration = 60;

export async function GET(request: Request, ctx: RouteContext<"/api/attempts/[attemptId]/status">) {
  // Request-time only: never prerender (the catch below would swallow the bailout).
  await connection();
  try {
    const { attemptId } = await ctx.params;
    const { teamId } = await requireTeam(request);
    const engine = getEngine();

    const existing = await engine.getAttempt(attemptId);
    // Same answer for "missing" and "someone else's", so ids can't be probed.
    if (!existing || existing.teamId !== teamId) {
      throw new QuizError("NOT_FOUND", "Attempt not found.", 404);
    }

    const force = new URL(request.url).searchParams.get("force") === "1";
    const attempt = await engine.checkAttempt(attemptId, { force });
    if (existing.status === "in_progress" && attempt.status === "submitted") {
      after(() => flushSheet().catch((e) => console.error("[sheet] flush failed", e)));
    }
    return Response.json({
      status: attempt.status,
      deadlineAt: attempt.deadlineAt,
      closeAt: attempt.closeAt,
      serverNow: Date.now(),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

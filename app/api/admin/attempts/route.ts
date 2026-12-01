import { connection } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { QUIZ } from "@/lib/config";
import { requireAdmin } from "@/lib/server/auth";
import { adminDb } from "@/lib/server/firebase-admin";
import { errorResponse } from "@/lib/server/services";

const ms = (v: unknown) => (v instanceof Timestamp ? v.toMillis() : null);

/** Every team with its two attempts, for the organizer dashboard. */
export async function GET(request: Request) {
  // Request-time only: never prerender (the catch below would swallow the bailout).
  await connection();
  try {
    await requireAdmin(request);
    const [teams, attempts] = await Promise.all([
      adminDb().collection("teams").get(),
      adminDb().collection("attempts").where("quizId", "==", QUIZ.id).get(),
    ]);
    const byTeam = new Map<string, Record<number, unknown>>();
    for (const doc of attempts.docs) {
      const a = doc.data();
      const stages = byTeam.get(a.teamId) ?? {};
      stages[a.stage] = {
        attemptId: doc.id,
        status: a.status,
        startedAt: ms(a.startedAt),
        deadlineAt: ms(a.deadlineAt),
        submittedAt: ms(a.submittedAt),
        endedAt: ms(a.endedAt),
        responseCount: a.responseCount ?? 0,
        flags: a.flags ?? [],
        autoStarted: a.autoStarted ?? false,
        formId: a.formId ?? null,
        // For audit: open the team's own copy in the Forms editor.
        editUrl: a.formId ? `https://docs.google.com/forms/d/${a.formId}/edit` : null,
      };
      byTeam.set(a.teamId, stages);
    }
    const rows = teams.docs
      .map((doc) => ({
        teamId: doc.id,
        name: doc.get("name") ?? doc.id,
        institution: doc.get("institution") ?? "",
        schoolAddress: doc.get("schoolAddress") ?? "",
        email: ((doc.get("emails") as string[] | undefined) ?? []).join(", "),
        stages: byTeam.get(doc.id) ?? {},
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return Response.json({ serverNow: Date.now(), teams: rows });
  } catch (error) {
    return errorResponse(error);
  }
}

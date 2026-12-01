import { connection } from "next/server";
import { requireCron } from "@/lib/server/auth";
import { errorResponse, flushSheet, getEngine } from "@/lib/server/services";

export const maxDuration = 60;

/**
 * Called every minute by an external scheduler with
 * `Authorization: Bearer $CRON_SECRET` (or `?secret=`). Safe to run concurrently.
 */
async function handle(request: Request) {
  // Request-time only: never prerender (the catch below would swallow the bailout).
  await connection();
  try {
    requireCron(request);
    const sweep = await getEngine().sweep();
    let sheet: unknown;
    try {
      sheet = await flushSheet();
    } catch (error) {
      console.error("[sheet] flush failed", error);
      sheet = { error: String((error as Error)?.message ?? error) };
    }
    return Response.json({ ok: true, sweep, sheet, at: new Date().toISOString() });
  } catch (error) {
    return errorResponse(error);
  }
}

export const GET = handle;
export const POST = handle;

import { beforeEach, describe, expect, it } from "vitest";
import { QuizError } from "../lib/server/engine";
import { T0, clearFirestore, db, setup } from "./fakes";

const MIN = 60_000;

beforeEach(async () => {
  await clearFirestore();
});

async function expectQuizError(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toSatisfy((e) => e instanceof QuizError && e.code === code);
}

describe("start", () => {
  it("resume returns the same form and does not reset the timer", async () => {
    const { clock, google, engine } = setup();
    const first = await engine.startStage("team-a", 1);
    expect(first.status).toBe("in_progress");
    expect(first.formUrl).toContain("embedded=true");
    expect(first.deadlineAt).toBe(clock.now + 1500_000);
    expect(google.forms.get(first.formId!)!.accepting).toBe(true);

    clock.now += 10 * MIN; // team closes the app and comes back
    const again = await engine.startStage("team-a", 1);
    expect(again.formId).toBe(first.formId);
    expect(again.deadlineAt).toBe(first.deadlineAt);
    expect(google.copies).toBe(1);

    const state = await engine.getState("team-a");
    expect(state.stages[0].formUrl).toBe(first.formUrl);
    expect(state.stages[0].deadlineAt! - state.serverNow).toBe(15 * MIN);
  });

  it("double start (concurrent clicks) creates one form", async () => {
    const { google, engine } = setup();
    google.copyDelayMs = 200;
    const results = await Promise.allSettled([
      engine.startStage("team-a", 1),
      engine.startStage("team-a", 1),
      engine.startStage("team-a", 1),
    ]);
    expect(google.copies).toBe(1);
    const done = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
    expect(done.some((a) => a.status === "in_progress")).toBe(true);
    const final = await engine.startStage("team-a", 1);
    expect(final.formId).toBe("form-1");
  });

  it("recovers after a crash between Drive copy and saving the form id", async () => {
    const { google, engine } = setup();
    google.crashAfterCopy = true;
    await expectQuizError(engine.startStage("team-a", 1), "GOOGLE_UNAVAILABLE");
    const recovered = await engine.startStage("team-a", 1);
    expect(recovered.status).toBe("in_progress");
    expect(recovered.formId).toBe("form-1"); // found by name, not copied again
    expect(google.copies).toBe(1);
  });

  it("returns a retryable error on quota failures and succeeds on retry", async () => {
    const { google, engine } = setup();
    google.failNextCopy = true;
    await expect(engine.startStage("team-a", 1)).rejects.toMatchObject({ retryable: true });
    expect((await engine.startStage("team-a", 1)).status).toBe("in_progress");
  });

  it("nothing starts before opensAt or after closesAt", async () => {
    const { clock, engine } = setup();
    clock.now = T0 - 1;
    await expectQuizError(engine.startStage("team-a", 1), "NOT_OPEN");
    clock.now = T0 + 24 * 3600_000;
    await expectQuizError(engine.startStage("team-a", 1), "CLOSED");
  });

  it("deadline is capped at quiz.closesAt", async () => {
    const { clock, engine } = setup();
    clock.now = T0 + 24 * 3600_000 - 5 * MIN;
    const a = await engine.startStage("team-a", 1);
    expect(a.deadlineAt).toBe(T0 + 24 * 3600_000);
  });

  it("teams get separate forms", async () => {
    const { engine } = setup();
    const a = await engine.startStage("team-a", 1);
    const b = await engine.startStage("team-b", 1);
    expect(a.formId).not.toBe(b.formId);
  });
});

describe("stage rules", () => {
  it("Stage 2 cannot start before Stage 1 ends", async () => {
    const { engine } = setup();
    await expectQuizError(engine.startStage("team-a", 2), "STAGE1_NOT_FINISHED");
    await engine.startStage("team-a", 1);
    await expectQuizError(engine.startStage("team-a", 2), "STAGE1_NOT_FINISHED");
  });

  it("Stage 2 can start once Stage 1 is submitted, and Stage 1 stays closed", async () => {
    const { clock, google, engine } = setup();
    const s1 = await engine.startStage("team-a", 1);
    google.submit(s1.formId!, clock.now + MIN);
    clock.now += 2 * MIN;
    expect((await engine.checkAttempt(s1.id)).status).toBe("submitted");
    expect(google.forms.get(s1.formId!)!.accepting).toBe(false);

    const s2 = await engine.startStage("team-a", 2);
    expect(s2.status).toBe("in_progress");
    expect(google.submit(s1.formId!, clock.now)).toBe(false); // Stage 1 can't be edited
    expect((await engine.getAttempt(s1.id))!.status).toBe("submitted");
  });
});

describe("deadlines", () => {
  it("closes the form after deadline + grace and marks expired", async () => {
    const { clock, google, engine } = setup();
    const a = await engine.startStage("team-a", 1);
    clock.now = a.deadlineAt! + 10_000; // inside grace: still open
    expect((await engine.checkAttempt(a.id)).status).toBe("in_progress");
    expect(google.forms.get(a.formId!)!.accepting).toBe(true);

    clock.now = a.closeAt!;
    const state = await engine.getState("team-a");
    expect(state.stages[0].status).toBe("expired");
    expect(state.stages[0].formUrl).toBeNull();
    expect(google.forms.get(a.formId!)!.accepting).toBe(false);
    expect(google.submit(a.formId!, clock.now)).toBe(false); // late submission rejected by Google
  });

  it("a submission inside the grace window is kept and flagged", async () => {
    const { clock, google, engine } = setup();
    const a = await engine.startStage("team-a", 1);
    google.submit(a.formId!, a.deadlineAt! + 5_000);
    clock.now = a.closeAt! + 1;
    const closed = await engine.closeAttempt(a.id, "test");
    expect(closed.status).toBe("submitted");
    expect(closed.flags).toContain("late_within_grace");
  });

  it("submitted/expired attempts never reopen", async () => {
    const { clock, google, engine } = setup();
    const a = await engine.startStage("team-a", 1);
    clock.now = a.closeAt! + 1;
    await engine.closeAttempt(a.id, "test");
    const again = await engine.startStage("team-a", 1);
    expect(again.status).toBe("expired");
    expect(google.forms.get(a.formId!)!.accepting).toBe(false);
  });

  it("the sweep closes expired attempts and detects submissions", async () => {
    const { clock, google, engine } = setup();
    const a = await engine.startStage("team-a", 1);
    const b = await engine.startStage("team-b", 1);
    google.submit(b.formId!, clock.now + MIN);
    clock.now = a.closeAt! + 1;
    const summary = await engine.sweep();
    expect(summary.closed).toBe(2);
    expect((await engine.getAttempt(a.id))!.status).toBe("expired");
    expect((await engine.getAttempt(b.id))!.status).toBe("submitted");
  });

  it("the sweep auto-starts Stage 2 after the continue cap", async () => {
    const { clock, google, engine } = setup();
    const s1 = await engine.startStage("team-a", 1);
    google.submit(s1.formId!, clock.now + MIN);
    clock.now += 2 * MIN;
    const ended = await engine.checkAttempt(s1.id);

    clock.now = ended.endedAt! + 599_000;
    await engine.sweep();
    expect(await engine.getAttempt(engine.attemptIdFor("team-a", 2))).toBeNull();

    clock.now = ended.endedAt! + 600_000;
    const summary = await engine.sweep();
    expect(summary.autoStarted).toBe(1);
    const s2 = await engine.getAttempt(engine.attemptIdFor("team-a", 2));
    expect(s2?.status).toBe("in_progress");
    expect(s2?.autoStarted).toBe(true);
  });
});

describe("submissions", () => {
  it("records every response, flags duplicates, and queues sheet rows", async () => {
    const { clock, google, engine } = setup();
    await db.collection("teams").doc("team-a").set({ name: "Tim A", institution: "Univ A" });
    const a = await engine.startStage("team-a", 1);
    google.submit(a.formId!, clock.now + MIN, { "q-a": "A. x", "q-b": "B. y" });
    google.submit(a.formId!, clock.now + MIN + 500, { "q-a": "C. z" });
    clock.now += 2 * MIN;

    const done = await engine.checkAttempt(a.id);
    expect(done.status).toBe("submitted");
    expect(done.responseCount).toBe(2);
    expect(done.flags).toContain("multiple_responses");

    const sub = (await db.collection("submissions").doc(a.id).get()).data()!;
    expect(sub.responses).toHaveLength(2);
    expect(sub.answers.map((x: { value: string }) => x.value)).toEqual(["A. x", "B. y"]);

    const outbox = await db.collection("sheetOutbox").get();
    expect(outbox.size).toBe(2);
    expect(outbox.docs[0].get("values")[3]).toBe("Tim A");

    // Idempotent: running the routine again changes nothing.
    await engine.closeAttempt(a.id, "again");
    expect((await db.collection("sheetOutbox").get()).size).toBe(2);
  });
});

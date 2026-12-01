import { beforeEach, describe, expect, it } from "vitest";
import { resolveSession } from "../lib/server/session";
import { clearFirestore, db } from "./fakes";

const ADMINS = ["panitia@trisakti.ac.id"];

beforeEach(async () => {
  await clearFirestore();
  await db.collection("teams").doc("tim-a").set({ name: "Tim A", emails: ["ketua.a@gmail.com", "wakil.a@gmail.com"] });
  await db.collection("teams").doc("tim-b").set({ name: "Tim B", emails: ["ketua.b@gmail.com"] });
});

describe("Google account → team", () => {
  it("maps any registered email (case-insensitive) to its team", async () => {
    expect(await resolveSession(db, { email: "Ketua.A@gmail.com", email_verified: true }, ADMINS)).toEqual({ teamId: "tim-a" });
    expect(await resolveSession(db, { email: "wakil.a@gmail.com", email_verified: true }, ADMINS)).toEqual({ teamId: "tim-a" });
  });

  it("rejects unregistered and unverified emails", async () => {
    await expect(resolveSession(db, { email: "x@gmail.com", email_verified: true }, ADMINS)).rejects.toMatchObject({ code: "NOT_REGISTERED" });
    await expect(resolveSession(db, { email: "ketua.b@gmail.com", email_verified: false }, ADMINS)).rejects.toMatchObject({ code: "EMAIL_NOT_VERIFIED" });
  });

  it("recognizes organizers", async () => {
    expect(await resolveSession(db, { email: "panitia@trisakti.ac.id", email_verified: true }, ADMINS)).toEqual({ admin: true });
  });

  it("refuses an email registered to two teams", async () => {
    await db.collection("teams").doc("tim-c").set({ name: "Tim C", emails: ["ketua.b@gmail.com"] });
    await expect(resolveSession(db, { email: "ketua.b@gmail.com", email_verified: true }, ADMINS)).rejects.toMatchObject({ code: "AMBIGUOUS_TEAM" });
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { registerTeam, resolveSession, validateTeam } from "../lib/server/session";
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

  it("unregistered accounts get no team; unverified emails are rejected", async () => {
    expect(await resolveSession(db, { email: "x@gmail.com", email_verified: true }, ADMINS)).toEqual({});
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

describe("open registration", () => {
  const opts = { quizId: "q", now: 1000, closesAt: 2000 };
  const input = validateTeam({ name: " Tim  Baru ", institution: "SMA C", schoolAddress: " Jl. Kyai Tapa No. 1,  Jakarta ", members: ["Ani", " Budi ", "Citra"] });

  it("registers one team per Google account and links it on next sign-in", async () => {
    expect(input).toEqual({ name: "Tim Baru", institution: "SMA C", schoolAddress: "Jl. Kyai Tapa No. 1, Jakarta", members: ["Ani", "Budi", "Citra"] });
    const teamId = await registerTeam(db, { uid: "uid-1", email: "Baru@gmail.com", email_verified: true }, input, opts);
    expect(teamId).toBe("uid-1");
    expect(await resolveSession(db, { email: "baru@gmail.com", email_verified: true }, ADMINS)).toEqual({ teamId: "uid-1" });

    // Registering again edits the same team instead of creating a second one.
    const again = await registerTeam(db, { uid: "uid-1", email: "baru@gmail.com", email_verified: true }, { ...input, name: "Tim Lain" }, opts);
    expect(again).toBe("uid-1");
    expect((await db.collection("teams").doc("uid-1").get()).get("name")).toBe("Tim Lain");
    expect((await db.collection("teams").where("emails", "array-contains", "baru@gmail.com").get()).size).toBe(1);
  });

  it("locks team data once Stage 1 has started, and closes with the quiz", async () => {
    await registerTeam(db, { uid: "uid-2", email: "dua@gmail.com", email_verified: true }, input, opts);
    await db.collection("attempts").doc("q_uid-2_1").set({ status: "in_progress" });
    await expect(registerTeam(db, { uid: "uid-2", email: "dua@gmail.com", email_verified: true }, input, opts)).rejects.toMatchObject({ code: "TEAM_LOCKED" });
    await expect(registerTeam(db, { uid: "uid-3", email: "tiga@gmail.com", email_verified: true }, input, { ...opts, now: 2000 })).rejects.toMatchObject({ code: "REGISTRATION_CLOSED" });
  });

  it("rejects incomplete team data", () => {
    const addr = "Jl. Uji No. 1, Jakarta";
    expect(() => validateTeam({ name: "", institution: "X Univ", schoolAddress: addr, members: ["A", "B", "C"] })).toThrow();
    // School address is required.
    expect(() => validateTeam({ name: "Tim", institution: "SMA X", schoolAddress: "", members: ["A", "B", "C"] })).toThrow();
    expect(() => validateTeam({ name: "Tim", institution: "X Univ", members: [] })).toThrow();
    // Leader and both members are required.
    expect(() => validateTeam({ name: "Tim", institution: "SMA X", schoolAddress: addr, members: ["Ani", "", "Citra"] })).toThrow();
    expect(() => validateTeam({ name: "Tim", institution: "SMA X", schoolAddress: addr, members: ["Ani", "Budi"] })).toThrow();
    expect(validateTeam({ name: "Tim", institution: "SMA X", schoolAddress: addr, members: ["A", "B", "C", "D"] }).members).toEqual(["A", "B", "C"]);
  });
});

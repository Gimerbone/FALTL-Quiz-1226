import { FieldValue, type Firestore } from "firebase-admin/firestore";

/*
 * Maps a Google account to its role. Registration is open: any verified Google
 * account may register one team (teams/{uid}); organizers may also pre-register
 * teams with allowed emails (teams/{id}.emails). Organizers are ADMIN_EMAILS.
 */

export type SessionClaims = { teamId?: string; admin?: true };

export class SessionError extends Error {
  constructor(
    readonly code:
      | "EMAIL_NOT_VERIFIED"
      | "AMBIGUOUS_TEAM"
      | "INVALID_TEAM"
      | "TEAM_LOCKED"
      | "REGISTRATION_CLOSED",
    message: string,
    readonly httpStatus = 403,
  ) {
    super(message);
  }
}

function verifiedEmail(token: { email?: string; email_verified?: boolean }) {
  const email = token.email?.trim().toLowerCase();
  if (!email || !token.email_verified) {
    throw new SessionError("EMAIL_NOT_VERIFIED", "Email akun Google ini belum terverifikasi.");
  }
  return email;
}

async function findTeamId(db: Firestore, email: string) {
  const teams = await db.collection("teams").where("emails", "array-contains", email).limit(2).get();
  if (teams.size > 1) {
    throw new SessionError(
      "AMBIGUOUS_TEAM",
      "Email ini terdaftar di lebih dari satu tim. Hubungi panitia.",
    );
  }
  return teams.docs[0]?.id ?? null;
}

/** Claims for this account. An empty object means: not registered yet. */
export async function resolveSession(
  db: Firestore,
  token: { email?: string; email_verified?: boolean },
  adminEmails: string[],
): Promise<SessionClaims> {
  const email = verifiedEmail(token);
  const claims: SessionClaims = {};
  const teamId = await findTeamId(db, email);
  if (teamId) claims.teamId = teamId;
  if (adminEmails.includes(email)) claims.admin = true;
  return claims;
}

export type TeamInput = {
  name: string;
  /** School name ("Nama sekolah"). */
  institution: string;
  schoolAddress: string;
  members: string[];
};

function clean(value: unknown, max: number) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export function validateTeam(input: unknown): TeamInput {
  const body = (input ?? {}) as Record<string, unknown>;
  const name = clean(body.name, 80);
  const institution = clean(body.institution, 120);
  const schoolAddress = clean(body.schoolAddress, 250);
  const members = (Array.isArray(body.members) ? body.members : [])
    .map((m) => clean(m, 80))
    .filter(Boolean)
    // A team is exactly three people: the leader and two members.
    .slice(0, 3);
  if (name.length < 2) throw new SessionError("INVALID_TEAM", "Nama tim wajib diisi.", 400);
  if (institution.length < 2) {
    throw new SessionError("INVALID_TEAM", "Nama sekolah wajib diisi.", 400);
  }
  if (schoolAddress.length < 5) {
    throw new SessionError("INVALID_TEAM", "Alamat sekolah wajib diisi.", 400);
  }
  if (members.length < 3) {
    throw new SessionError("INVALID_TEAM", "Isi nama ketua tim dan kedua anggota.", 400);
  }
  return { name, institution, schoolAddress, members };
}

/**
 * Registers (or, before Stage 1 starts, updates) the team of this Google
 * account. One account = one team. Returns the teamId.
 */
export async function registerTeam(
  db: Firestore,
  token: { uid: string; email?: string; email_verified?: boolean },
  input: TeamInput,
  options: { quizId: string; now: number; closesAt: number },
): Promise<string> {
  const email = verifiedEmail(token);
  if (options.now >= options.closesAt) {
    throw new SessionError("REGISTRATION_CLOSED", "Pendaftaran sudah ditutup.", 403);
  }
  const existing = await findTeamId(db, email);
  const teamId = existing ?? token.uid;
  const ref = db.collection("teams").doc(teamId);
  const stage1 = db.collection("attempts").doc(`${options.quizId}_${teamId}_1`);

  await db.runTransaction(async (tx) => {
    const [team, attempt] = await Promise.all([tx.get(ref), tx.get(stage1)]);
    if (attempt.exists) {
      throw new SessionError(
        "TEAM_LOCKED",
        "Data tim tidak dapat diubah setelah Tahap 1 dimulai.",
        409,
      );
    }
    if (team.exists) {
      tx.update(ref, { ...input, updatedAt: FieldValue.serverTimestamp() });
    } else {
      tx.create(ref, {
        ...input,
        emails: [email],
        ownerUid: token.uid,
        registeredBy: email,
        registeredAt: FieldValue.serverTimestamp(),
      });
    }
  });
  return teamId;
}

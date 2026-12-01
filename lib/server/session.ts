import type { Firestore } from "firebase-admin/firestore";

/*
 * Maps a Google account to its role. Teams are pre-registered by organizers
 * with the Google emails allowed to sign in for them (teams/{id}.emails);
 * organizers are listed in ADMIN_EMAILS. Only verified emails count.
 */

export type SessionClaims = { teamId?: string; admin?: true };

export class SessionError extends Error {
  constructor(
    readonly code: "EMAIL_NOT_VERIFIED" | "NOT_REGISTERED" | "AMBIGUOUS_TEAM",
    message: string,
  ) {
    super(message);
  }
}

export async function resolveSession(
  db: Firestore,
  token: { email?: string; email_verified?: boolean },
  adminEmails: string[],
): Promise<SessionClaims> {
  const email = token.email?.trim().toLowerCase();
  if (!email || !token.email_verified) {
    throw new SessionError("EMAIL_NOT_VERIFIED", "Email akun Google ini belum terverifikasi.");
  }

  const teams = await db.collection("teams").where("emails", "array-contains", email).limit(2).get();
  if (teams.size > 1) {
    throw new SessionError(
      "AMBIGUOUS_TEAM",
      "Email ini terdaftar di lebih dari satu tim. Hubungi panitia.",
    );
  }

  const claims: SessionClaims = {};
  if (teams.size === 1) claims.teamId = teams.docs[0].id;
  if (adminEmails.includes(email)) claims.admin = true;

  if (!claims.teamId && !claims.admin) {
    throw new SessionError(
      "NOT_REGISTERED",
      `Email ${email} belum terdaftar sebagai akun tim. Gunakan email Google yang didaftarkan ke panitia.`,
    );
  }
  return claims;
}

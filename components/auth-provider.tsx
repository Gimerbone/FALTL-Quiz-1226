"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { FirebaseError } from "firebase/app";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from "firebase/auth";
import { auth, googleProvider, initAnalytics } from "@/lib/firebase";

type AuthContextValue = {
  /** The signed-in user, or null when signed out. */
  user: User | null;
  /** True until Firebase has restored (or ruled out) a previous session. */
  loading: boolean;
  /** Team accounts (ketua) sign in with the email/password from the organizers. */
  signInWithEmail: (email: string, password: string) => Promise<void>;
  /** Organizers sign in with Google. */
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

// Errors that just mean the user backed out of the Google popup.
const CANCELLED_CODES = new Set(["auth/popup-closed-by-user", "auth/cancelled-popup-request"]);

const MESSAGES: Record<string, string> = {
  "auth/invalid-credential": "Email atau kata sandi salah.",
  "auth/invalid-email": "Format email tidak valid.",
  "auth/user-disabled": "Akun ini dinonaktifkan. Hubungi panitia.",
  "auth/too-many-requests": "Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.",
  "auth/network-request-failed": "Koneksi bermasalah. Periksa internet Anda.",
  "auth/popup-blocked": "Popup diblokir browser. Izinkan popup lalu coba lagi.",
};

function friendly(error: unknown): Error {
  if (error instanceof FirebaseError) return new Error(MESSAGES[error.code] ?? error.message);
  return error instanceof Error ? error : new Error(String(error));
}

async function signInWithEmail(email: string, password: string) {
  try {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  } catch (error) {
    throw friendly(error);
  }
}

async function signInWithGoogle() {
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (error) {
    if (error instanceof FirebaseError && CANCELLED_CODES.has(error.code)) return;
    throw friendly(error);
  }
}

async function signOut() {
  await firebaseSignOut(auth);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    initAnalytics().catch((error) => {
      console.warn("Firebase Analytics not started:", error);
    });

    return onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setLoading(false);
    });
  }, []);

  return (
    <AuthContext value={{ user, loading, signInWithEmail, signInWithGoogle, signOut }}>
      {children}
    </AuthContext>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside <AuthProvider>.");
  }
  return context;
}

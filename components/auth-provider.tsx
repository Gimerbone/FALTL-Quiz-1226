"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { FirebaseError } from "firebase/app";
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from "firebase/auth";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db, googleProvider, initAnalytics } from "@/lib/firebase";

type AuthContextValue = {
  /** The signed-in user, or null when signed out. */
  user: User | null;
  /** True until Firebase has restored (or ruled out) a previous session. */
  loading: boolean;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

// Errors that just mean the user backed out of the Google popup.
const CANCELLED_CODES = new Set([
  "auth/popup-closed-by-user",
  "auth/cancelled-popup-request",
]);

/** Creates or refreshes the user's profile at users/{uid}. */
async function saveUserProfile(user: User) {
  const ref = doc(db, "users", user.uid);
  const existing = await getDoc(ref);
  await setDoc(
    ref,
    {
      uid: user.uid,
      displayName: user.displayName,
      email: user.email,
      photoURL: user.photoURL,
      lastLoginAt: serverTimestamp(),
      ...(existing.exists() ? {} : { createdAt: serverTimestamp() }),
    },
    { merge: true },
  );
}

async function signInWithGoogle() {
  try {
    const { user } = await signInWithPopup(auth, googleProvider);
    await saveUserProfile(user);
  } catch (error) {
    if (error instanceof FirebaseError && CANCELLED_CODES.has(error.code)) {
      return;
    }
    throw error;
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
    <AuthContext value={{ user, loading, signInWithGoogle, signOut }}>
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

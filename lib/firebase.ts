// Firebase client SDK. Browser-only: Server Components and Route Handlers
// should use firebase-admin instead, since they have no signed-in user.
import "client-only";

import {
  getApp,
  getApps,
  initializeApp,
  type FirebaseOptions,
} from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

// Each variable must be referenced statically so Next.js inlines it at build time.
const firebaseConfig: FirebaseOptions = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
};

const required = ["apiKey", "authDomain", "projectId", "appId"] as const;
const missing = required.filter((key) => !firebaseConfig[key]);
if (missing.length > 0) {
  throw new Error(
    `Missing Firebase config: ${missing.join(", ")}. ` +
      "Copy .env.example to .env.local and fill in the NEXT_PUBLIC_FIREBASE_* values.",
  );
}

// Reuse the existing app across hot reloads instead of initializing twice.
export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

export const googleProvider = new GoogleAuthProvider();
// Always show the account chooser, so users on shared devices can switch accounts.
googleProvider.setCustomParameters({ prompt: "select_account" });

/** Starts Google Analytics when the browser supports it. Call from client code only. */
export async function initAnalytics() {
  if (!firebaseConfig.measurementId) return null;
  const { getAnalytics, isSupported } = await import("firebase/analytics");
  return (await isSupported()) ? getAnalytics(app) : null;
}

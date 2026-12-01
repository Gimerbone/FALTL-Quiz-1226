import { auth } from "@/lib/firebase";

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

/** Calls our API with the signed-in user's Firebase ID token. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new ApiError("UNAUTHENTICATED", "Silakan masuk terlebih dahulu.", 401, false);
  const token = await user.getIdToken();
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      cache: "no-store",
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new ApiError("NETWORK", "Koneksi terputus. Mencoba lagi…", 0, true);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(
      body.error ?? "HTTP_ERROR",
      body.message ?? `Permintaan gagal (${response.status}).`,
      response.status,
      Boolean(body.retryable) || response.status >= 500,
    );
  }
  return body as T;
}

/**
 * Server time without trusting the device clock: the server's time at the
 * last response plus the monotonic time elapsed since that response arrived.
 */
export type ClockSync = { serverNow: number; perf: number };

export function syncFrom(serverNow: number): ClockSync {
  return { serverNow, perf: performance.now() };
}

export function serverTime(sync: ClockSync) {
  return sync.serverNow + (performance.now() - sync.perf);
}

export function formatDuration(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatWibDate(ms: number | null) {
  if (ms === null) return "—";
  return (
    new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(ms) + " WIB"
  );
}

// Formatting shared by server and client components. Times are shown in WIB.

const WIB = "Asia/Jakarta";
const HOUR_MS = 3_600_000;

export function formatDuration(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** "1 Desember 2026, 19.00 WIB" */
export function formatWibDate(ms: number | null) {
  if (ms === null) return "—";
  const date = new Intl.DateTimeFormat("id-ID", {
    timeZone: WIB,
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(ms);
  return `${date}, ${formatWibTime(ms)} WIB`;
}

/** "19.00" */
export function formatWibTime(ms: number) {
  const d = new Date(ms + 7 * HOUR_MS);
  return `${String(d.getUTCHours()).padStart(2, "0")}.${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/**
 * Deadlines at midnight read as "24.00" of the previous day, the way the
 * official rules write them: "5 Desember 2026, 24.00 WIB".
 */
export function formatWibDeadline(ms: number) {
  if (formatWibTime(ms) !== "00.00") return formatWibDate(ms);
  const date = new Intl.DateTimeFormat("id-ID", {
    timeZone: WIB,
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(ms - 1);
  return `${date}, 24.00 WIB`;
}

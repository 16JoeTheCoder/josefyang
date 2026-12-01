/** Studio times: shown in Asia/Jakarta unless a record carries its own zone; wall time ↔ UTC without a date library. */
export const STUDIO_TZ = "Asia/Jakarta";

const parts = (ms: number, tz: string) => {
  const dtf = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return Object.fromEntries(dtf.formatToParts(ms).map((x) => [x.type, x.value])) as Record<string, string>;
};

/** Minutes the zone is ahead of UTC at that instant. */
export function offsetMinutes(utcMs: number, tz: string): number {
  const p = parts(utcMs, tz);
  return (Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) - Math.floor(utcMs / 1000) * 1000) / 60_000;
}

/** "2026-12-24T09:00" read as a wall time in `tz` → UTC ms (NaN when malformed). */
export function zonedToUtc(local: string, tz: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return NaN;
  const guess = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!);
  let utc = guess - offsetMinutes(guess, tz) * 60_000;
  const again = guess - offsetMinutes(utc, tz) * 60_000;
  if (again !== utc) utc = again;
  return utc;
}

/** UTC ms → "YYYY-MM-DDTHH:mm" wall time in `tz` (for datetime-local inputs). */
export function utcToZonedInput(ms: number, tz: string): string {
  const p = parts(ms, tz);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** "1 Dec 2026, 14:00 GMT+7" in a zone (dateStyle can't be combined with timeZoneName, so the parts are explicit). */
const FMT: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short" };
export function formatIn(t: number | string, tz: string = STUDIO_TZ): string {
  const d = new Date(t);
  if (Number.isNaN(+d)) return String(t);
  try { return d.toLocaleString("en-GB", { ...FMT, timeZone: tz }); }
  catch { return d.toLocaleString("en-GB", { ...FMT, timeZone: STUDIO_TZ }); }
}

/** "3 min ago" style, then a Jakarta date. */
export function since(t: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.round(s / 86_400)} d ago`;
  return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: STUDIO_TZ });
}

export const ZONES = [STUDIO_TZ, "UTC", "Asia/Singapore", "Europe/London", "America/New_York", "America/Los_Angeles"];
export const browserZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return STUDIO_TZ; } };

// When a highlight or thought was made, as this device's calendar shows it. Records keep their times in UTC
// (an ISO string, as toISOString writes it); a day is read in the device's own time zone, so a thought made
// just after midnight in Tokyo is dated that day, not the day before.

/** A time as records write it: a date and a time of day, with a zone (Z or an offset). */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

const pad = (n: number) => String(n).padStart(2, '0');

function timeOf(iso: unknown): Date | null {
  if (typeof iso !== 'string' || !ISO_TIME.test(iso)) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The local date, 2026-12-30; null when the value isn't a time (missing, or written wrong). */
export function localDate(iso: unknown): string | null {
  const d = timeOf(iso);
  return d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : null;
}

/** The local date and time of day, 2026-12-30 14:05; null as localDate. */
export function localDateTime(iso: unknown): string | null {
  const d = timeOf(iso);
  return d ? `${localDate(iso)} ${pad(d.getHours())}:${pad(d.getMinutes())}` : null;
}

/** The days of several times, for a tooltip: one day, or the first and last ("2026-12-28 – 2026-12-30"). */
export function dateSpan(isos: readonly unknown[]): string | null {
  const days = isos.map(localDate).filter((d): d is string => d !== null).sort();
  if (!days.length) return null;
  const first = days[0];
  const last = days[days.length - 1];
  return first === last ? first : `${first} – ${last}`;
}

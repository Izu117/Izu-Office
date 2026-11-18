import type { Desk } from "./office-snapshot.ts";

// The viewer's existing convention: Vietnam time (GMT+7), 24-hour clock. The text is composed from numeric parts
// so it does not depend on the browser's locale patterns.
const zone = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bangkok", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
const split = (at: number) => Object.fromEntries(zone.formatToParts(at).map((part) => [part.type, part.value]));

/** HH:mm for today (GMT+7), "dd/MM HH:mm" for an earlier day, with the year only when it differs. */
export function activityTime(at: number, now: number): string {
  const a = split(at);
  const n = split(now);
  const clock = `${a.hour}:${a.minute}`;
  if (a.year === n.year && a.month === n.month && a.day === n.day) return clock;
  return `${a.day}/${a.month}${a.year === n.year ? "" : "/" + a.year} ${clock}`;
}

/**
 * Inspector value for "Hoạt động Claude gần nhất". It shows the source timestamp only, never the poll time, so
 * a fresh poll with an unchanged transcript leaves it unchanged.
 */
export function claudeActivityText(desk: Desk | undefined, now: number): string {
  if (!desk) return "—";
  const incomplete = desk.partial?.transcripts === true;
  if (desk.lastActivityAt !== undefined) {
    const time = activityTime(desk.lastActivityAt, now);
    return incomplete ? `${time} (mới nhất đã thấy, có thể chưa đủ)` : time;
  }
  return incomplete ? "Không đọc được" : "Chưa ghi nhận";
}

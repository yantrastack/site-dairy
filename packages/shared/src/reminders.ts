/** Open reminders one person can have of each kind: iPhones keep at most 64 scheduled alerts and 20 watched places per app. */
export const REMINDER_MAX = { time: 50, place: 20 } as const;
/** How close counts as "there". Phones can't tell places apart reliably below about 100 m. */
export const PLACE_RADIUS_M = 150;

export type Spot = { lat: number; lng: number };

/** Metres between two points on the ground. */
export function metres(a: Spot, b: Spot) {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/** "17.97840, 79.59410", as Google Maps copies it. */
export function parseSpot(s: string | null | undefined): Spot | null {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(s ?? "");
  const spot = m && { lat: Number(m[1]), lng: Number(m[2]) };
  return spot && Math.abs(spot.lat) <= 90 && Math.abs(spot.lng) <= 180 ? spot : null;
}

export type Side = "in" | "out";
/**
 * A phone reports which side of a place it is on when it starts watching, again on every restart, and when it crosses.
 * Rings once, on a real crossing in the wanted direction; the first report only says where the phone started.
 */
export function crossing(was: Side | "rang" | undefined, now: Side, on: "arrive" | "leave"): { rings: boolean; next: Side | "rang" } {
  if (was === "rang") return { rings: false, next: "rang" };
  const rings = !!was && was !== now && now === (on === "arrive" ? "in" : "out");
  return { rings, next: rings ? "rang" : now };
}

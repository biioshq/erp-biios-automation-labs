import "server-only";

import { PublicRateBucket } from "@/server/models";
import { rateLimit } from "@/server/rate-limit";

/**
 * Rate limits of the public application form. The in-memory limiter answers first (cheap, per server
 * instance); the counters in Mongo (publicRateBuckets) hold across every instance. Keys are keyed
 * hashes (keyedHash in token.ts), never a raw IP address or email.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const CAREERS_LIMITS = {
  /** Applications per IP address per hour. */
  perIpHour: 10,
  /** Applications per email address per day. */
  perEmailDay: 5,
  /** Applications from everyone together per hour: a flood cannot fill the database. */
  globalHour: 100,
} as const;

export type RateCheck = { ok: true } | { ok: false; retryAfter: number };

/**
 * The caller's IP address as the host reports it: x-real-ip, then x-vercel-forwarded-for, then the
 * first x-forwarded-for value. "unknown" when none is set (all such callers then share one counter).
 */
export function clientIp(headers: Headers): string {
  const first = (value: string | null) => value?.split(",")[0]?.trim() || null;
  return first(headers.get("x-real-ip")) ?? first(headers.get("x-vercel-forwarded-for")) ?? first(headers.get("x-forwarded-for")) ?? "unknown";
}

/** The quick per-instance check by IP hash. */
export function memoryRateLimit(ipHash: string): RateCheck {
  const result = rateLimit(`careers-apply:${ipHash}`, CAREERS_LIMITS.perIpHour, HOUR_MS);
  return result.ok ? { ok: true } : { ok: false, retryAfter: Math.max(1, result.retryAfter) };
}

/** "2026120114" (UTC hour) or "20261201" (UTC day), and when that window ends. */
function windowOf(now: Date, size: "hour" | "day"): { key: string; endsAt: Date } {
  const iso = now.toISOString();
  const day = iso.slice(0, 10).replace(/-/g, "");
  if (size === "day") {
    const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    return { key: day, endsAt: new Date(start + DAY_MS) };
  }
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours());
  return { key: `${day}${iso.slice(11, 13)}`, endsAt: new Date(start + HOUR_MS) };
}

/** Adds one to a counter and says whether it is still within `limit`. */
async function hit(scope: string, key: string, size: "hour" | "day", limit: number, now: Date): Promise<RateCheck> {
  const window = windowOf(now, size);
  const bucket = await PublicRateBucket.findOneAndUpdate(
    { _id: `${scope}:${key}:${window.key}` },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(window.endsAt.getTime() + HOUR_MS) } },
    { upsert: true, returnDocument: "after" },
  ).lean();
  if ((bucket?.count ?? 0) <= limit) return { ok: true };
  return { ok: false, retryAfter: Math.max(1, Math.ceil((window.endsAt.getTime() - now.getTime()) / 1000)) };
}

/**
 * The shared counters, in order: this IP this hour, this email today, everyone this hour. Stops at
 * the first one over its limit (the later ones are not counted then). Call after connectDB().
 */
export async function persistentRateLimit(input: { ipHash: string; emailHash: string; now?: Date }): Promise<RateCheck> {
  const now = input.now ?? new Date();
  const checks: [string, string, "hour" | "day", number][] = [
    ["careers-ip", input.ipHash, "hour", CAREERS_LIMITS.perIpHour],
    ["careers-email", input.emailHash, "day", CAREERS_LIMITS.perEmailDay],
    ["careers-all", "all", "hour", CAREERS_LIMITS.globalHour],
  ];
  for (const [scope, key, size, limit] of checks) {
    const result = await hit(scope, key, size, limit, now);
    if (!result.ok) return result;
  }
  return { ok: true };
}

import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cleanEnvValue } from "@/server/env-value";

/**
 * Keys of the public application form, all derived from BETTER_AUTH_SECRET (never the secret itself):
 * one signs the form token, one hashes IP addresses and emails for the rate limits, so neither is
 * stored in the clear. Outside production a fixed development key stands in when the secret is
 * missing; in production the form is off until it is set.
 */
const DEV_SECRET = "biios-careers-development-key";

/** How old a form token must be (a person takes longer than this to fill the form) and may be. */
export const TOKEN_MIN_AGE_MS = 3_000;
export const TOKEN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function secret(): string | null {
  const value = cleanEnvValue("BETTER_AUTH_SECRET", process.env.BETTER_AUTH_SECRET);
  if (value) return value;
  return process.env.NODE_ENV === "production" ? null : DEV_SECRET;
}

function derivedKey(label: string): Buffer | null {
  const base = secret();
  return base ? createHmac("sha256", base).update(label).digest() : null;
}

/** False when the form cannot run here (production without BETTER_AUTH_SECRET). */
export function careersFormReady(): boolean {
  return secret() !== null;
}

const sign = (key: Buffer, payload: string) => createHmac("sha256", key).update(payload).digest("base64url");

/** A new form token "<issuedAtMs>.<nonce>.<hmac>", or null when the form is off. */
export function issueFormToken(now: number = Date.now()): string | null {
  const key = derivedKey("careers-form-token");
  if (!key) return null;
  const payload = `${now}.${randomBytes(12).toString("base64url")}`;
  return `${payload}.${sign(key, payload)}`;
}

export type TokenCheck = "ok" | "invalid" | "unavailable";

/** Checks the signature and the age: at least TOKEN_MIN_AGE_MS old and at most TOKEN_MAX_AGE_MS. */
export function verifyFormToken(token: string | null | undefined, now: number = Date.now()): TokenCheck {
  const key = derivedKey("careers-form-token");
  if (!key) return "unavailable";
  const match = /^(\d{10,16})\.([A-Za-z0-9_-]{8,40})\.([A-Za-z0-9_-]{20,100})$/.exec(token ?? "");
  if (!match) return "invalid";
  const [, issuedAt, nonce, mac] = match;
  const expected = Buffer.from(sign(key, `${issuedAt}.${nonce}`));
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return "invalid";
  const age = now - Number(issuedAt);
  // Also refuses a token "issued" in the future.
  if (age < TOKEN_MIN_AGE_MS || age > TOKEN_MAX_AGE_MS) return "invalid";
  return "ok";
}

/** A keyed SHA-256 of an IP address or email, for rate limit counters. Null when the form is off. */
export function keyedHash(value: string): string | null {
  const key = derivedKey("careers-rate-limit");
  return key ? createHmac("sha256", key).update(value).digest("base64url").slice(0, 32) : null;
}

import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { connectDB } from "@/server/db";
import { AppError } from "@/server/errors";
import { requireIndexes } from "@/server/new-indexes";
import { Candidate, CandidateApplication, PublicRateBucket } from "@/server/models";
import { UploadError } from "@/server/storage";
import { RECRUITMENT_LIMITS } from "@/lib/recruitment";
import { publicApplicationSchema } from "@/features/hr/recruitment/schemas";
import { keyedHash, verifyFormToken } from "@/features/hr/recruitment/careers/token";
import { CV_KINDS, DOCUMENT_KINDS, FILE_TYPES, sniffFile } from "@/features/hr/recruitment/careers/sniff";
import { clientIp, memoryRateLimit, persistentIpLimit, persistentSharedLimit } from "@/features/hr/recruitment/careers/rate";
import {
  ApplyError,
  findOpeningForApplication,
  submitApplication,
  type ApplicationFile,
  type OpeningForApplication,
} from "@/features/hr/recruitment/careers/apply";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST multipart: the public application form (/careers). No session: every check runs here, in
 * this order, before anything is written: body size, the hidden field, the form token, the fields,
 * the files (their real type from their bytes), the rate limits, the database and the opening.
 * The answer is the same { ok: true } for a new applicant, a known one and a repeated form.
 */

/** Each file, and all files together on the form, stay under Vercel's 4.5 MB request limit. */
const MAX_FILE_BYTES = 4 * 1024 * 1024;
/** The whole request: the files plus the text fields and multipart framing. */
const MAX_BODY = Math.floor(4.4 * 1024 * 1024);

const NO_STORE = { "Cache-Control": "no-store" };
const ok = () => NextResponse.json({ ok: true }, { headers: NO_STORE });
const fail = (error: string, status: number, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  NextResponse.json({ error, ...extra }, { status, headers: { ...NO_STORE, ...headers } });

const EXPIRED = "This form has expired. Reload the page and send it again.";
const TOO_LARGE = "Your files are too large. The limit is 4 MB for all files together. Use a PDF CV or fewer documents.";
const CV_TYPE = "Upload your CV as a PDF or Word file.";
const DOCUMENT_TYPE = "Supporting documents can be PDF, Word, JPG or PNG files.";
const RATE_LIMITED = "Too many applications from here right now. Please try again later.";
const GENERIC = "Your application could not be sent. Please try again in a few minutes.";

/** The text fields the form sends. A crafted request may send a file under any name: only text is read. */
const TEXT_FIELDS = [
  "opening",
  "position",
  "department",
  "name",
  "email",
  "phone",
  "location",
  "availability",
  "noticePeriod",
  "expectedJoiningDate",
  "links",
  "coverNote",
  "consent",
  "futureConsent",
  "token",
  "website",
  "submissionId",
] as const;

/**
 * The request body, read until `max` bytes and no further ("too-large" past that), so an oversized
 * upload is refused before it is held in memory and parsed. Null without a body.
 */
async function readBody(request: NextRequest, max: number): Promise<Uint8Array<ArrayBuffer> | null | "too-large"> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return "too-large";
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** The files sent under `name`, without the empty part a browser sends for an empty file input. */
const filesOf = (form: FormData, name: string) =>
  form.getAll(name).filter((v): v is File => v instanceof File && !(v.size === 0 && !v.name));

/** Checks one file and reads it with the type worked out from its bytes; null when the type is not allowed. */
async function readFile(file: File, allowed: readonly (keyof typeof FILE_TYPES)[]): Promise<ApplicationFile | null | "empty" | "large"> {
  if (file.size === 0) return "empty";
  if (file.size > MAX_FILE_BYTES) return "large";
  const bytes = Buffer.from(await file.arrayBuffer());
  const kind = sniffFile(bytes, file.name);
  if (!kind || !allowed.includes(kind)) return null;
  return { bytes, name: file.name || "file", mimeType: FILE_TYPES[kind] };
}

export async function POST(request: NextRequest) {
  try {
    return await handle(request);
  } catch (error) {
    const e = error as { name?: string; code?: unknown } | null;
    console.error("[careers] apply failed", { name: e?.name ?? typeof error, code: e?.code ?? null });
    return fail(GENERIC, 500);
  }
}

async function handle(request: NextRequest): Promise<NextResponse> {
  // a. The body, size first: the declared length, then while reading.
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_BODY) return fail(TOO_LARGE, 413);
  const body = await readBody(request, MAX_BODY).catch(() => null);
  if (body === "too-large") return fail(TOO_LARGE, 413);
  const form = body
    ? await new Response(body, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData().catch(() => null)
    : null;
  if (!form) return fail("The form could not be read. Reload the page and send it again.", 400);

  const raw: Record<string, string> = {};
  for (const key of TEXT_FIELDS) {
    const value = form.get(key);
    if (typeof value === "string") raw[key] = value;
  }

  // b. The field people never see: only robots fill it. They are told it worked.
  if (raw.website?.trim()) return ok();

  // c. The form token: signed here, at least a few seconds and at most a day old.
  const token = verifyFormToken(raw.token);
  if (token === "unavailable") return fail("Applications cannot be sent right now. Please try again later.", 503);
  if (token !== "ok") return fail(EXPIRED, 400, { code: "expired" });

  // d. The fields.
  const parsed = publicApplicationSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const field = String(first?.path[0] ?? "");
    if (field === "token" || field === "submissionId" || field === "website") return fail(EXPIRED, 400, { code: "expired" });
    return fail(first?.message ?? "Check the form and try again.", 400, { fieldErrors: z.flattenError(parsed.error).fieldErrors });
  }
  const data = parsed.data;
  if (!data.opening && !data.position) {
    return fail("Type the position you are applying for.", 400, { fieldErrors: { position: ["Type the position you are applying for"] } });
  }

  // e. The files: one CV, a few supporting documents, each checked by its bytes.
  const cvParts = filesOf(form, "cv");
  if (cvParts.length !== 1) return fail("Attach your CV.", 400, { fieldErrors: { cv: ["Attach your CV"] } });
  const documentParts = filesOf(form, "documents");
  if (documentParts.length > RECRUITMENT_LIMITS.maxDocuments) {
    return fail(`Add at most ${RECRUITMENT_LIMITS.maxDocuments} supporting documents.`, 400);
  }
  const cv = await readFile(cvParts[0], CV_KINDS);
  if (cv === "empty") return fail("Your CV file is empty.", 400, { fieldErrors: { cv: ["This file is empty"] } });
  if (cv === "large") return fail(TOO_LARGE, 413);
  if (!cv) return fail(CV_TYPE, 400, { fieldErrors: { cv: [CV_TYPE] } });
  const documents: ApplicationFile[] = [];
  for (const part of documentParts) {
    const doc = await readFile(part, DOCUMENT_KINDS);
    if (doc === "empty") return fail("One of your supporting documents is empty.", 400, { fieldErrors: { documents: ["A file is empty"] } });
    if (doc === "large") return fail(TOO_LARGE, 413);
    if (!doc) return fail(DOCUMENT_TYPE, 400, { fieldErrors: { documents: [DOCUMENT_TYPE] } });
    documents.push(doc);
  }

  // f. Rate limits: this server first, then the shared counters (hashed keys only).
  const ipHash = keyedHash(`ip:${clientIp(request.headers)}`);
  const emailHash = keyedHash(`email:${data.email}`);
  if (!ipHash || !emailHash) return fail("Applications cannot be sent right now. Please try again later.", 503);
  const quick = memoryRateLimit(ipHash);
  if (!quick.ok) return fail(RATE_LIMITED, 429, {}, { "Retry-After": String(quick.retryAfter) });
  await connectDB();
  const perIp = await persistentIpLimit({ ipHash });
  if (!perIp.ok) return fail(RATE_LIMITED, 429, {}, { "Retry-After": String(perIp.retryAfter) });

  // g. The unique indexes the write relies on (one profile per email, one application per form).
  try {
    await requireIndexes(Candidate, CandidateApplication, PublicRateBucket);
  } catch (error) {
    if (error instanceof AppError) return fail("Applications cannot be sent right now. Please try again in a few minutes.", 503);
    throw error;
  }

  try {
    // h. The opening must exist and still be open; a general application names its own position.
    const opening: OpeningForApplication | null = data.opening ? await findOpeningForApplication(data.opening) : null;
    // The email's and everyone's allowance count only submissions that passed every check above,
    // and not a form sent again (a retry adds nothing).
    const sentBefore = await CandidateApplication.exists({
      $or: [{ submissionId: data.submissionId }, { "resubmissions.submissionId": data.submissionId }],
    });
    if (!sentBefore) {
      const shared = await persistentSharedLimit({ emailHash });
      if (!shared.ok) return fail(RATE_LIMITED, 429, {}, { "Retry-After": String(shared.retryAfter) });
    }
    await submitApplication({ data, opening, cv, documents });
  } catch (error) {
    if (error instanceof ApplyError) return fail(error.message, error.status, error.fieldErrors ? { fieldErrors: error.fieldErrors } : {});
    if (error instanceof UploadError) {
      // Storage problems are for an admin, not the applicant (the details went to the server log).
      return fail(error.status >= 500 ? "Applications cannot be sent right now. Please try again in a few minutes." : CV_TYPE, error.status >= 500 ? 503 : 400);
    }
    throw error;
  }
  return ok();
}

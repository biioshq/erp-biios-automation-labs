import "server-only";

/**
 * What an uploaded file really is, from its first bytes and its name. Browsers often send "" or
 * application/octet-stream for Word files, and a name can be changed, so neither is trusted alone.
 * The mime types returned are the ones file storage accepts (ALLOWED_MIME_TYPES in src/server/storage.ts).
 */
export const FILE_TYPES = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  jpeg: "image/jpeg",
  png: "image/png",
} as const;
export type SniffedKind = keyof typeof FILE_TYPES;

/** A CV must be one of these; supporting documents may be any detected kind. */
export const CV_KINDS: readonly SniffedKind[] = ["pdf", "doc", "docx"];
export const DOCUMENT_KINDS: readonly SniffedKind[] = ["pdf", "doc", "docx", "jpeg", "png"];

const startsWith = (bytes: Uint8Array, signature: number[]) => signature.every((b, i) => bytes[i] === b);
const extensionOf = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name.trim())?.[1]?.toLowerCase() ?? "";

/** The kind of file, or null when it is none of the kinds the form takes. */
export function sniffFile(bytes: Uint8Array, name: string): SniffedKind | null {
  const ext = extensionOf(name);
  // The name must agree with the bytes too, so a file is never stored under a misleading name.
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return ext === "pdf" ? "pdf" : null; // %PDF-
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return ext === "jpg" || ext === "jpeg" ? "jpeg" : null;
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return ext === "png" ? "png" : null;
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    // A .docx is a zip whose directory lists [Content_Types].xml and word/document.xml; any other zip
    // (xlsx, pptx, archives, a zip that merely mentions "word/") is refused.
    if (ext !== "docx") return null;
    const names = zipEntryNames(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    return names.has("[Content_Types].xml") && names.has("word/document.xml") ? "docx" : null;
  }
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return ext === "doc" ? "doc" : null;
  return null;
}

/**
 * The entry names in a zip's central directory (empty when the zip is malformed). Reads the end of
 * central directory record, then each directory header; stops after 5000 entries.
 */
export function zipEntryNames(buf: Buffer): Set<string> {
  const names = new Set<string>();
  const EOCD = 0x06054b50;
  const CEN = 0x02014b50;
  // The end record is 22 bytes plus a comment of at most 65535 bytes, at the very end.
  const lowest = Math.max(0, buf.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buf.length - 22; i >= lowest; i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return names;
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < Math.min(count, 5000); n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== CEN) break;
    const nameLength = buf.readUInt16LE(at + 28);
    const extraLength = buf.readUInt16LE(at + 30);
    const commentLength = buf.readUInt16LE(at + 32);
    if (at + 46 + nameLength > buf.length) break;
    names.add(buf.toString("utf8", at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

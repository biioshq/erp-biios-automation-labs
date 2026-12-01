"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FilePlus2, FileUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { emitDataChanged } from "@/lib/events";
import { CV_ACCEPT, DOCUMENT_ACCEPT } from "@/lib/recruitment";
import { uploadFile } from "@/features/files/upload";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "@/features/files/prepare";
import { attachApplicationFile } from "../../actions";

/**
 * Uploads a file for the candidate and attaches it to one application, as the CV (the CV it replaces
 * stays as a document) or as a supporting document.
 */
export function UploadButton({
  candidateId,
  applicationId,
  as,
  label,
}: {
  candidateId: string;
  applicationId: string;
  as: "cv" | "document";
  label: string;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);

  async function handle(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES && !/^image\//.test(file.type)) {
      toast.error(`${file.name} is larger than ${MAX_UPLOAD_LABEL}.`);
      return;
    }
    setProgress(0);
    try {
      await uploadAndAttach(file, { candidateId, applicationId, as }, setProgress);
      toast.success(as === "cv" ? "CV added" : "Document added");
      emitDataChanged();
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Upload failed");
    } finally {
      setProgress(null);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  const busy = progress !== null;
  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => inputRef.current?.click()}>
        {busy ? <Spinner /> : as === "cv" ? <FileUp /> : <FilePlus2 />}
        {busy ? `Uploading ${Math.round((progress ?? 0) * 100)}%` : label}
      </Button>
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        accept={as === "cv" ? CV_ACCEPT : DOCUMENT_ACCEPT}
        aria-label={label}
        onChange={(e) => void handle(e.target.files?.[0])}
      />
    </>
  );
}

/** Uploads a file for the candidate, then attaches it to the application. Throws with a message people can read. */
export async function uploadAndAttach(
  file: File,
  target: { candidateId: string; applicationId: string; as: "cv" | "document" },
  onProgress?: (ratio: number) => void,
) {
  const stored = await uploadFile(file, { kind: "document", entityType: "candidate", entityId: target.candidateId }, onProgress);
  const result = await attachApplicationFile({ applicationId: target.applicationId, fileId: stored.id, as: target.as });
  if (!result.ok) throw new Error(result.error);
  return stored;
}

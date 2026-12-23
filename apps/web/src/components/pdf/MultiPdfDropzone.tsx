"use client";

import React, { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle2, CloudUpload, FileText, Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { useToast } from "@/components/providers";
import type { Collection, UploadResult } from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";

export function MultiPdfDropzone({
  collections = [],
  defaultCollectionId,
  onUploaded,
  compact = false,
}: {
  collections?: Collection[];
  defaultCollectionId?: string;
  onUploaded?: (results: UploadResult[]) => void;
  compact?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectedColl, setSelectedColl] = useState(defaultCollectionId || "");
  const [queue, setQueue] = useState<
    { name: string; size: number; state: "uploading" | "ready" | "duplicate" | "error"; note?: string }[]
  >([]);

  const processFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (!files.length) return;

    const pdfs = files.filter(
      (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"),
    );
    if (pdfs.length === 0) {
      toast("Please choose one or more PDF files.", "error");
      return;
    }

    setUploading(true);
    setQueue(pdfs.map((f) => ({ name: f.name, size: f.size, state: "uploading" })));

    try {
      const form = new FormData();
      pdfs.forEach((f) => form.append("files", f));
      if (selectedColl) form.append("collection_id", selectedColl);

      const res = await apiFetch<{ results: UploadResult[] }>("/api/v1/documents/upload", {
        method: "POST",
        body: form,
      });

      setQueue(
        res.results.map((r) => {
          const orig = pdfs.find((f) => f.name === r.file_name);
          return {
            name: r.file_name,
            size: orig?.size || 0,
            state:
              r.status === "ready"
                ? "ready"
                : r.status === "duplicate"
                  ? "duplicate"
                  : "error",
            note: r.is_scanned
              ? "Indexed (scanned PDF — OCR suggested)"
              : r.error || (r.document ? `${r.document.page_count}p · ${r.document.chunk_count} chunks indexed` : undefined),
          };
        }),
      );

      const okCount = res.results.filter((r) => r.status === "ready").length;
      const dupCount = res.results.filter((r) => r.status === "duplicate").length;
      if (okCount > 0) {
        toast(`Indexed ${okCount} PDF${okCount > 1 ? "s" : ""} for RAG chat`, "success");
      } else if (dupCount > 0) {
        toast(`${dupCount} duplicate PDF(s) already in your library`, "info");
      }
      onUploaded?.(res.results);
    } catch (err) {
      const msg = (err as Error).message || "Upload failed";
      toast(msg, "error");
      setQueue((prev) => prev.map((q) => ({ ...q, state: "error", note: msg })));
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!uploading) processFiles(e.dataTransfer.files);
        }}
        onClick={() => !uploading && inputRef.current?.click()}
        className={cn(
          "group relative cursor-pointer rounded-[18px] border-[1.5px] border-dashed transition-all",
          dragging
            ? "border-[var(--accent)] bg-[var(--accent-soft)] scale-[1.005]"
            : "border-[var(--accent)]/55 bg-[var(--accent-soft)]/50 hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/80",
          compact ? "px-5 py-4" : "px-6 py-7",
        )}
      >
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          className="hidden"
          onChange={(e) => e.target.files && processFiles(e.target.files)}
        />
        <div className={cn("flex items-center gap-4", compact ? "flex-row" : "flex-col sm:flex-row")}>
          <div className={cn("min-w-0 flex-1", compact ? "text-left" : "text-center sm:text-left")}>
            <p className="text-[14.5px] font-semibold tracking-tight text-[var(--accent)]">
              {uploading ? "Extracting, chunking & indexing PDFs..." : "Drop PDFs here to upload several at once"}
            </p>
            <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
              Up to 10 PDFs at a time · PDF up to 50 MB each
            </p>
          </div>
          {collections.length > 0 && !compact && (
            <div onClick={(e) => e.stopPropagation()} className="shrink-0">
              <select
                value={selectedColl}
                onChange={(e) => setSelectedColl(e.target.value)}
                className="rounded-xl bg-[var(--bg-surface)] px-3 py-2 text-[12.5px] font-medium border border-[var(--separator)] outline-none focus:border-[var(--accent)]"
                aria-label="Target collection"
              >
                <option value="">No folder</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <button
            type="button"
            disabled={uploading}
            onClick={(e) => {
              e.stopPropagation();
              inputRef.current?.click();
            }}
            className="ios-btn-primary inline-flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-[13px] shadow-[0_4px_12px_rgba(0,122,255,0.22)]"
          >
            {uploading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Choose files
          </button>
        </div>
      </div>

      <AnimatePresence>
        {queue.length > 0 && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="ios-card overflow-hidden divide-y divide-[var(--separator)]"
          >
            {queue.map((item, idx) => (
              <div key={`${item.name}-${idx}`} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                <FileText className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{item.name}</p>
                  {item.note && (
                    <p className="truncate text-[11.5px] text-[var(--text-secondary)]">{item.note}</p>
                  )}
                </div>
                <span className="tabular-nums text-[11.5px] text-[var(--text-tertiary)] hidden sm:inline">
                  {formatBytes(item.size)}
                </span>
                {item.state === "uploading" && <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />}
                {item.state === "ready" && <CheckCircle2 className="h-4 w-4 text-[var(--success)]" />}
                {item.state === "duplicate" && <AlertCircle className="h-4 w-4 text-[var(--warning)]" />}
                {item.state === "error" && <AlertCircle className="h-4 w-4 text-[var(--danger)]" />}
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

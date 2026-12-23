"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { PdfDocument } from "@/lib/types";

pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

export function PdfViewer({
  documents,
  activeDocId,
  activePage,
  highlightSnippet,
  onChangeDoc,
  onChangePage,
  onClearHighlight,
}: {
  documents: PdfDocument[];
  activeDocId: string | null;
  activePage: number;
  highlightSnippet?: string | null;
  onChangeDoc: (docId: string) => void;
  onChangePage: (page: number) => void;
  onClearHighlight?: () => void;
}) {
  const [numPages, setNumPages] = useState<number>(1);
  const [scale, setScale] = useState<number>(1.0);
  const [containerWidth, setContainerWidth] = useState<number>(480);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 180) setContainerWidth(Math.floor(w - 32));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fileObj = useMemo(() => {
    if (!activeDocId) return null;
    return {
      url: `/api/v1/documents/${activeDocId}/file`,
      withCredentials: true,
    };
  }, [activeDocId]);

  const activeDoc = documents.find((d) => d.id === activeDocId) || documents[0];
  const renderWidth = Math.min(820, Math.max(240, Math.floor(containerWidth * scale)));

  if (!documents.length || !activeDocId) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-8 text-center bg-[var(--bg-secondary)]/50">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <FileText className="h-6 w-6" />
        </div>
        <p className="text-[15px] font-semibold">No PDF selected</p>
        <p className="mt-1 max-w-xs text-[13px] text-[var(--text-secondary)]">
          Attach a PDF from the scope bar to preview pages and jump straight to citations.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[var(--bg-secondary)]/55">
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--separator)] ios-glass px-3 py-2 shrink-0">
        <select
          value={activeDocId}
          onChange={(e) => {
            onChangeDoc(e.target.value);
            onChangePage(1);
          }}
          className="min-w-0 max-w-[200px] flex-1 truncate rounded-xl bg-[var(--bg-secondary)] px-2.5 py-1.5 text-[12.5px] font-semibold border border-[var(--separator)] outline-none focus:border-[var(--accent)]"
          aria-label="Switch PDF document"
        >
          {documents.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1">
          <button
            onClick={() => onChangePage(Math.max(1, activePage - 1))}
            disabled={activePage <= 1}
            className="flex h-7.5 w-7.5 items-center justify-center rounded-lg hover:bg-[var(--bg-secondary)] disabled:opacity-35"
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="tabular-nums min-w-[46px] text-center text-[12px] font-semibold text-[var(--text-secondary)]">
            {activePage} / {numPages}
          </span>
          <button
            onClick={() => onChangePage(Math.min(numPages, activePage + 1))}
            disabled={activePage >= numPages}
            className="flex h-7.5 w-7.5 items-center justify-center rounded-lg hover:bg-[var(--bg-secondary)] disabled:opacity-35"
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="hidden sm:flex items-center gap-0.5">
          <button
            onClick={() => setScale((s) => Math.max(0.7, Number((s - 0.15).toFixed(2))))}
            className="flex h-7.5 w-7.5 items-center justify-center rounded-lg hover:bg-[var(--bg-secondary)]"
            aria-label="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="tabular-nums text-[11px] font-medium text-[var(--text-tertiary)] w-9 text-center">
            {Math.round(scale * 100)}%
          </span>
          <button
            onClick={() => setScale((s) => Math.min(1.8, Number((s + 0.15).toFixed(2))))}
            className="flex h-7.5 w-7.5 items-center justify-center rounded-lg hover:bg-[var(--bg-secondary)]"
            aria-label="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <a
            href={`/api/v1/documents/${activeDocId}/file?download=true`}
            className="ml-1 flex h-7.5 w-7.5 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]"
            title="Download PDF"
            aria-label="Download PDF"
          >
            <Download className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Cited Snippet Highlight Banner */}
      {highlightSnippet && (
        <div className="mx-3 mt-2.5 flex items-start gap-2 rounded-2xl bg-[var(--accent-soft)] border border-[var(--accent)]/25 px-3.5 py-2.5 text-[12px] shrink-0">
          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-[var(--accent)]">
              Cited passage · {activeDoc?.title} (p.{activePage})
            </p>
            <p className="mt-0.5 line-clamp-3 leading-relaxed text-[var(--text-primary)]">
              &ldquo;{highlightSnippet}&rdquo;
            </p>
          </div>
          {onClearHighlight && (
            <button onClick={onClearHighlight} className="rounded-full p-0.5 text-[var(--text-tertiary)] hover:bg-[var(--bg-surface)]">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* PDF Canvas */}
      <div ref={containerRef} className="flex-1 overflow-auto p-4 flex justify-center">
        {fileObj && (
          <Document
            file={fileObj}
            onLoadSuccess={({ numPages: np }) => setNumPages(np)}
            loading={
              <div className="flex h-96 w-full max-w-md items-center justify-center rounded-2xl bg-[var(--bg-surface)] border border-[var(--separator)] text-[13px] text-[var(--text-tertiary)] animate-pulse">
                Rendering PDF page...
              </div>
            }
            error={
              <div className="flex h-64 w-full max-w-md flex-col items-center justify-center rounded-2xl bg-[var(--bg-surface)] border border-[var(--separator)] p-6 text-center">
                <p className="text-[14px] font-semibold">Preview unavailable</p>
                <a
                  href={`/api/v1/documents/${activeDocId}/file`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 text-[13px] font-semibold text-[var(--accent)] hover:underline"
                >
                  Open PDF in new tab
                </a>
              </div>
            }
          >
            <div className="overflow-hidden rounded-[14px] bg-white shadow-[0_8px_28px_rgba(0,0,0,0.12)] border border-[var(--separator)]">
              <Page
                pageNumber={Math.min(Math.max(1, activePage), numPages)}
                width={renderWidth}
                renderTextLayer={true}
                renderAnnotationLayer={true}
              />
            </div>
          </Document>
        )}
      </div>
    </div>
  );
}

"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  FileText,
  FolderPlus,
  Grid2x2,
  List,
  Search,
  Upload,
} from "lucide-react";
import { useToast } from "@/components/providers";
import { MultiPdfDropzone } from "@/components/pdf/MultiPdfDropzone";
import { EmptyState, ModalSheet, StatusBadge } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type { Collection, PdfDocument } from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";

const FOLDER_COLORS = ["#007AFF", "#5856D6", "#34C759", "#FF9500", "#FF3B30", "#00C7BE"];

function LibraryInner() {
  const router = useRouter();
  const params = useSearchParams();
  const { toast } = useToast();

  const [docs, setDocs] = useState<PdfDocument[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);

  const [query, setQuery] = useState("");
  const [collFilter, setCollFilter] = useState(params.get("collection") || "all");
  const [sort, setSort] = useState("newest");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [uploadOpen, setUploadOpen] = useState(params.get("upload") === "1");
  const [newCollOpen, setNewCollOpen] = useState(params.get("newCollection") === "1");
  const [newCollName, setNewCollName] = useState("");
  const [newCollColor, setNewCollColor] = useState("#007AFF");

  const loadAll = useCallback(async () => {
    try {
      const sp = new URLSearchParams();
      if (query.trim()) sp.set("q", query.trim());
      if (collFilter !== "all") sp.set("collection_id", collFilter);
      sp.set("sort", sort);

      const [dRes, cRes] = await Promise.all([
        apiFetch<{ documents: PdfDocument[] }>(`/api/v1/documents?${sp.toString()}`),
        apiFetch<{ collections: Collection[] }>("/api/v1/collections"),
      ]);
      setDocs(dRes.documents);
      setCollections(cRes.collections);
    } catch (err) {
      toast((err as Error).message || "Failed to load library", "error");
    } finally {
      setLoading(false);
    }
  }, [query, collFilter, sort, toast]);

  useEffect(() => {
    const t = setTimeout(loadAll, 120);
    return () => clearTimeout(t);
  }, [loadAll]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleStartChat = async (ids: string[], compare = false) => {
    try {
      const res = await apiFetch<{ conversation: { id: string } }>("/api/v1/conversations", {
        method: "POST",
        body: JSON.stringify({
          title: compare ? `Compare ${ids.length} PDFs` : undefined,
          scope_mode: "selected",
          document_ids: ids,
        }),
      });
      router.push(`/chat/${res.conversation.id}${compare ? "?prompt=compare" : ""}`);
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const handleExtractAllQA = async (ids: string[]) => {
    setBusyAction(true);
    try {
      const res = await apiFetch<{ bank: { id: string; total_items: number } }>("/api/v1/qa/generate", {
        method: "POST",
        body: JSON.stringify({ document_ids: ids, style: "detailed", max_items: 36 }),
      });
      toast(`Generated ${res.bank.total_items} Q&As!`, "success");
      router.push(`/qa?bank=${res.bank.id}`);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateQuiz = async (ids: string[]) => {
    setBusyAction(true);
    try {
      const res = await apiFetch<{ quiz: { id: string } }>("/api/v1/quiz/generate", {
        method: "POST",
        body: JSON.stringify({ document_ids: ids, count: 10, difficulty: "mixed", quiz_type: "mcq" }),
      });
      toast("Quiz ready!", "success");
      router.push(`/quiz?quizId=${res.quiz.id}`);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusyAction(false);
    }
  };

  const handleBatchDelete = async () => {
    if (!confirm(`Delete ${selectedIds.length} selected PDF(s)?`)) return;
    await apiFetch("/api/v1/documents/batch/delete", {
      method: "POST",
      body: JSON.stringify({ document_ids: selectedIds }),
    });
    toast(`Deleted ${selectedIds.length} PDF(s)`, "info");
    setSelectedIds([]);
    loadAll();
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCollName.trim()) return;
    await apiFetch("/api/v1/collections", {
      method: "POST",
      body: JSON.stringify({ name: newCollName.trim(), color: newCollColor }),
    });
    toast("Collection created", "success");
    setNewCollName("");
    setNewCollOpen(false);
    loadAll();
  };

  const readyCount = docs.filter((d) => d.status === "ready").length;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-7 lg:px-8 space-y-5">
      <div>
        <h1 className="text-[32px] sm:text-[36px] font-bold tracking-[-0.03em] leading-tight">
          Multi-PDF Library &amp; Upload
        </h1>
        <p className="mt-0.5 text-[14px] text-[var(--text-secondary)]">
          Select PDFs to Chat, Compare, Extract All Q&amp;As, or generate an interactive Quiz.
        </p>
      </div>

      {/* Top Toolbar (exact Canva Deck 1 Slide 4 pill bar!) */}
      <div className="ios-card flex flex-wrap items-center gap-2.5 p-3">
        <div className="flex flex-1 flex-wrap items-center gap-1.5 min-w-[200px]">
          <button
            onClick={() => setCollFilter("all")}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition",
              collFilter === "all" ? "bg-[var(--accent)] text-white" : "bg-[var(--bg-secondary)] text-[var(--text-secondary)]",
            )}
          >
            All
          </button>
          {collections.map((c) => (
            <button
              key={c.id}
              onClick={() => setCollFilter(c.id)}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition",
                collFilter === c.id ? "bg-[var(--accent)] text-white" : "bg-[var(--bg-secondary)] text-[var(--text-secondary)]",
              )}
            >
              {c.name}
            </button>
          ))}
          <button
            onClick={() => setNewCollOpen(true)}
            className="rounded-full bg-[var(--bg-secondary)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--accent)]"
            title="New collection"
          >
            <FolderPlus className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-tertiary)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search PDFs"
              className="ios-input rounded-full py-1.5 pl-8 pr-3 text-[13px] w-40 sm:w-48"
            />
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="rounded-full bg-[var(--bg-secondary)] px-3 py-1.5 text-[12.5px] font-semibold outline-none"
          >
            <option value="newest">Recent</option>
            <option value="name">Name</option>
            <option value="pages">Pages</option>
          </select>
          <div className="flex rounded-full bg-[var(--bg-secondary)] p-0.5">
            <button onClick={() => setViewMode("grid")} className={cn("rounded-full p-1.5", viewMode === "grid" && "bg-[var(--bg-surface)] shadow-sm text-[var(--accent)]")}>
              <Grid2x2 className="h-3.5 w-3.5" />
            </button>
            <button onClick={() => setViewMode("list")} className={cn("rounded-full p-1.5", viewMode === "list" && "bg-[var(--bg-surface)] shadow-sm text-[var(--accent)]")}>
              <List className="h-3.5 w-3.5" />
            </button>
          </div>
          <button
            onClick={() => setUploadOpen(true)}
            className="ios-btn-primary inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[13px]"
          >
            <Upload className="h-3.5 w-3.5" />
            + Upload PDFs
          </button>
        </div>
      </div>

      {/* Indexing Pipeline Status Strip (Canva Deck 1 Slide 4) */}
      <div className="ios-card px-5 py-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-bold">Pipeline</span>
            <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span className="h-2 w-2 rounded-full bg-[var(--success)]" /> Uploading
            </span>
            <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span className="h-2 w-2 rounded-full bg-[var(--success)]" /> Parsing
            </span>
            <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span className="h-2 w-2 rounded-full bg-[var(--accent)]" /> Indexing
            </span>
            <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span className="h-2 w-2 rounded-full bg-[var(--success)]" /> Ready
            </span>
          </div>
          <span className="tabular-nums font-medium text-[var(--text-tertiary)]">
            {readyCount} of {docs.length} ready
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-secondary)]">
          <div
            className="h-full rounded-full bg-[var(--accent)] transition-all"
            style={{ width: `${docs.length ? Math.round((readyCount / docs.length) * 100) : 0}%` }}
          />
        </div>
      </div>

      {/* 3×2 PDF Cards Grid (matches Canva Deck 1 Slide 4!) */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => <div key={i} className="ios-card h-36 animate-pulse" />)}
        </div>
      ) : docs.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-6 w-6" />}
          title="No PDFs yet"
          description="Click + Upload PDFs to add study notes, contracts, or research papers."
          action={
            <button onClick={() => setUploadOpen(true)} className="ios-btn-primary rounded-full px-5 py-2.5 text-[14px]">
              Upload PDFs
            </button>
          }
        />
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {docs.map((doc) => {
            const selected = selectedIds.includes(doc.id);
            return (
              <div
                key={doc.id}
                onClick={() => toggleSelect(doc.id)}
                className={cn(
                  "ios-card relative flex cursor-pointer items-start gap-3.5 p-4 transition-all",
                  selected && "ring-2 ring-[var(--accent)] border-[var(--accent)]",
                )}
              >
                <div className="flex h-16 w-12 shrink-0 flex-col items-center justify-center rounded-xl bg-[var(--bg-secondary)] border border-[var(--separator)]">
                  <div className="space-y-1.5 w-7">
                    <div className="h-0.5 w-full rounded bg-[var(--text-tertiary)]/55" />
                    <div className="h-0.5 w-4/5 rounded bg-[var(--text-tertiary)]/40" />
                    <div className="h-0.5 w-full rounded bg-[var(--text-tertiary)]/40" />
                    <div className="h-0.5 w-2/3 rounded bg-[var(--text-tertiary)]/30" />
                  </div>
                </div>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="truncate text-[14.5px] font-semibold leading-tight">{doc.title}</p>
                    <div
                      className={cn(
                        "flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border transition",
                        selected ? "bg-[var(--accent)] border-[var(--accent)] text-white" : "border-[var(--separator)] bg-[var(--bg-secondary)]",
                      )}
                    >
                      {selected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                    </div>
                  </div>
                  <p className="text-[12px] text-[var(--text-tertiary)] tabular-nums">
                    {doc.page_count} pages · {doc.collection_name || "General"}
                  </p>
                  <StatusBadge status={doc.status} isScanned={doc.is_scanned} />
                  <p className="text-[11px] text-[var(--text-tertiary)] tabular-nums">
                    Indexed · {doc.chunk_count || 0} chunks · {formatBytes(doc.size_bytes)}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="ios-card overflow-hidden divide-y divide-[var(--separator)]">
          {docs.map((doc) => {
            const selected = selectedIds.includes(doc.id);
            return (
              <div
                key={doc.id}
                onClick={() => toggleSelect(doc.id)}
                className="flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-[var(--bg-secondary)]/55"
              >
                <div className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border", selected ? "bg-[var(--accent)] border-[var(--accent)] text-white" : "border-[var(--separator)]")}>
                  {selected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold">{doc.title}</p>
                  <p className="text-[12px] text-[var(--text-tertiary)] tabular-nums">{doc.page_count} pages · {formatBytes(doc.size_bytes)}</p>
                </div>
                <StatusBadge status={doc.status} isScanned={doc.is_scanned} />
              </div>
            );
          })}
        </div>
      )}

      {/* Floating Frosted Action Sheet (EXACT Canva Deck 1 Slide 4: Chat | Compare | All Q&A | Quiz | Delete) */}
      <AnimatePresence>
        {selectedIds.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 34, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 400, damping: 32 }}
            className="fixed bottom-20 lg:bottom-6 left-1/2 z-40 flex -translate-x-1/2 flex-wrap items-center justify-center gap-2 ios-glass-strong rounded-[22px] px-5 py-3 max-w-[95vw]"
          >
            <div className="pr-3">
              <p className="text-[13.5px] font-bold tabular-nums">{selectedIds.length} selected</p>
              <button onClick={() => setSelectedIds([])} className="text-[11px] text-[var(--text-tertiary)] hover:underline">
                Clear selection
              </button>
            </div>
            <button disabled={busyAction} onClick={() => handleStartChat(selectedIds, false)} className="ios-btn-primary rounded-full px-4 py-1.5 text-[12.5px]">
              Chat
            </button>
            <button
              disabled={busyAction || selectedIds.length < 2}
              onClick={() => handleStartChat(selectedIds, true)}
              className="rounded-full bg-[var(--indigo)] px-4 py-1.5 text-[12.5px] font-semibold text-white disabled:opacity-40"
            >
              Compare
            </button>
            <button disabled={busyAction} onClick={() => handleExtractAllQA(selectedIds)} className="rounded-full bg-[var(--bg-secondary)] px-4 py-1.5 text-[12.5px] font-semibold border border-[var(--separator)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]">
              All Q&amp;A
            </button>
            <button disabled={busyAction} onClick={() => handleCreateQuiz(selectedIds)} className="rounded-full bg-[var(--bg-secondary)] px-4 py-1.5 text-[12.5px] font-semibold border border-[var(--separator)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]">
              Quiz
            </button>
            <button disabled={busyAction} onClick={handleBatchDelete} className="rounded-full bg-[var(--danger-soft)] px-4 py-1.5 text-[12.5px] font-semibold text-[var(--danger)]">
              Delete
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <ModalSheet open={uploadOpen} onClose={() => setUploadOpen(false)} title="Upload Multiple PDFs" maxWidth="max-w-xl">
        <MultiPdfDropzone collections={collections} defaultCollectionId={collFilter !== "all" ? collFilter : undefined} onUploaded={() => loadAll()} />
      </ModalSheet>

      <ModalSheet open={newCollOpen} onClose={() => setNewCollOpen(false)} title="New Collection" maxWidth="max-w-md">
        <form onSubmit={handleCreateCollection} className="space-y-4">
          <input required autoFocus value={newCollName} onChange={(e) => setNewCollName(e.target.value)} placeholder="e.g., Research, Contracts, Study Notes" className="ios-input w-full px-3.5 py-2.5 text-[14.5px]" />
          <div className="flex items-center gap-2">
            {FOLDER_COLORS.map((col) => (
              <button key={col} type="button" onClick={() => setNewCollColor(col)} className={cn("h-8 w-8 rounded-full", newCollColor === col && "ring-2 ring-offset-2 ring-[var(--text-primary)]")} style={{ backgroundColor: col }} />
            ))}
          </div>
          <button type="submit" className="ios-btn-primary w-full rounded-full py-2.5 text-[14.5px]">Create Collection</button>
        </form>
      </ModalSheet>
    </div>
  );
}

export default function LibraryPage() {
  return (
    <Suspense fallback={<div className="p-8 text-[14px] text-[var(--text-tertiary)]">Loading library...</div>}>
      <LibraryInner />
    </Suspense>
  );
}

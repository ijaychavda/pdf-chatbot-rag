"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Bookmark, Download, Loader2, Minus, Plus, Sparkles } from "lucide-react";
import { useToast } from "@/components/providers";
import { EmptyState, SegmentedControl } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type { PdfDocument, QABank, QAItem } from "@/lib/types";
import { cn } from "@/lib/utils";

function QAPageInner() {
  const router = useRouter();
  const params = useSearchParams();
  const { toast } = useToast();

  const [docs, setDocs] = useState<PdfDocument[]>([]);
  const [banks, setBanks] = useState<QABank[]>([]);
  const [activeBank, setActiveBank] = useState<QABank | null>(null);
  const [selectedDocId, setSelectedDocId] = useState<string>("all");
  const [style, setStyle] = useState<"detailed" | "short" | "flashcards">("detailed");
  const [generating, setGenerating] = useState(false);

  const [revealMode, setRevealMode] = useState<"reveal" | "hide">("reveal");
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);

  const loadBankDetail = useCallback(async (bankId: string) => {
    try {
      const res = await apiFetch<{ bank: QABank }>(`/api/v1/qa/${bankId}`);
      setActiveBank(res.bank);
      const firstId = res.bank.items?.[0]?.id;
      if (firstId) setOpenIds({ [firstId]: true });
    } catch (err) {
      toast((err as Error).message, "error");
    }
  }, [toast]);

  const loadInitial = useCallback(async () => {
    try {
      const [dRes, bRes] = await Promise.all([
        apiFetch<{ documents: PdfDocument[] }>("/api/v1/documents?status=ready"),
        apiFetch<{ banks: QABank[] }>("/api/v1/qa"),
      ]);
      setDocs(dRes.documents);
      setBanks(bRes.banks);
      const reqBank = params.get("bank");
      const targetId = reqBank || bRes.banks[0]?.id;
      if (targetId) await loadBankDetail(targetId);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setLoading(false);
    }
  }, [params, loadBankDetail, toast]);

  useEffect(() => {
    loadInitial();
  }, [loadInitial]);

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const docIds = selectedDocId === "all" ? docs.map((d) => d.id) : [selectedDocId];
      const res = await apiFetch<{ bank: QABank }>("/api/v1/qa/generate", {
        method: "POST",
        body: JSON.stringify({ document_ids: docIds, style, max_items: 40 }),
      });
      setBanks((prev) => [res.bank, ...prev]);
      setActiveBank(res.bank);
      setRevealMode("reveal");
      const firstId = res.bank.items?.[0]?.id;
      if (firstId) setOpenIds({ [firstId]: true });
      toast(`Extracted ${res.bank.total_items} Q&As across ${res.bank.total_pages} pages!`, "success");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setGenerating(false);
    }
  };

  const handleToggleItem = (id: string) => {
    setOpenIds((p) => ({ ...p, [id]: !p[id] }));
  };

  const handleRevealChange = (m: "reveal" | "hide") => {
    setRevealMode(m);
    if (!activeBank?.items) return;
    const next: Record<string, boolean> = {};
    if (m === "reveal") {
      activeBank.items.forEach((it) => { next[it.id] = true; });
    }
    setOpenIds(next);
  };

  const handleBookmark = async (item: QAItem) => {
    const next = !item.bookmarked;
    await apiFetch(`/api/v1/qa/items/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({ bookmarked: next }),
    });
    setActiveBank((prev) =>
      prev
        ? { ...prev, items: prev.items?.map((x) => (x.id === item.id ? { ...x, bookmarked: next } : x)) }
        : prev,
    );
    toast(next ? "Bookmarked Q&A" : "Removed bookmark", "info");
  };

  const handleExport = async (fmt: "pdf" | "md") => {
    if (!activeBank) return;
    const res = await fetch(`/api/v1/qa/${activeBank.id}/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ format: fmt }),
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeBank.title.replace(/[^a-z0-9]+/gi, "_")}.${fmt}`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`Exported Q&A bank as .${fmt}`, "success");
  };

  const handleCreateQuiz = async () => {
    if (!activeBank) return;
    try {
      const res = await apiFetch<{ quiz: { id: string } }>("/api/v1/quiz/generate", {
        method: "POST",
        body: JSON.stringify({ bank_id: activeBank.id, count: Math.min(12, activeBank.total_items), difficulty: "mixed", quiz_type: "mcq" }),
      });
      toast("Created quiz from this Q&A bank!", "success");
      router.push(`/quiz?quizId=${res.quiz.id}`);
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-7 lg:px-8 space-y-5">
      <div>
        <h1 className="text-[32px] sm:text-[36px] font-bold tracking-[-0.03em] leading-tight">
          All Q&amp;A Extractor
        </h1>
        <p className="mt-0.5 text-[14px] text-[var(--text-secondary)]">
          Scan an entire PDF in one click to extract grounded Question &amp; Answer revision cards.
        </p>
      </div>

      {/* Exact Canva Deck 1 Slide 6 Header Control Bar */}
      <div className="ios-card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-[15px] font-bold tracking-tight">All Q&amp;A Bank</span>
          <select
            value={selectedDocId}
            onChange={(e) => setSelectedDocId(e.target.value)}
            className="rounded-full bg-[var(--bg-secondary)] px-3 py-1.5 text-[12.5px] font-semibold outline-none"
          >
            <option value="all">Source: All PDFs</option>
            {docs.map((d) => (
              <option key={d.id} value={d.id}>{d.title}</option>
            ))}
          </select>
          <select
            value={style}
            onChange={(e) => setStyle(e.target.value as typeof style)}
            className="rounded-full bg-[var(--bg-secondary)] px-3 py-1.5 text-[12.5px] font-semibold outline-none"
          >
            <option value="detailed">Detailed</option>
            <option value="short">Short Answers</option>
            <option value="flashcards">Flashcards</option>
          </select>
          <button
            disabled={generating || docs.length === 0}
            onClick={handleGenerate}
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white transition"
          >
            {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            Extract All
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            layoutId="qa-reveal-seg"
            value={revealMode}
            onChange={handleRevealChange}
            options={[
              { value: "reveal", label: "Reveal all" },
              { value: "hide", label: "Hide all" },
            ]}
          />
          <button onClick={() => handleExport("pdf")} disabled={!activeBank} className="ios-btn-secondary inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[12.5px] font-semibold">
            <Download className="h-3.5 w-3.5" />
            PDF
          </button>
          <button onClick={() => handleExport("md")} disabled={!activeBank} className="ios-btn-secondary rounded-full px-3 py-1.5 text-[12.5px] font-semibold">
            MD
          </button>
          <button onClick={handleCreateQuiz} disabled={!activeBank} className="ios-btn-primary rounded-full px-4 py-1.5 text-[12.5px]">
            Create Quiz
          </button>
        </div>
      </div>

      {/* Bank Switcher Pills */}
      {banks.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {banks.map((b) => (
            <button
              key={b.id}
              onClick={() => loadBankDetail(b.id)}
              className={cn(
                "shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-semibold border transition",
                activeBank?.id === b.id
                  ? "bg-[var(--accent)] text-white border-transparent"
                  : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--separator)]",
              )}
            >
              {b.title} ({b.total_items})
            </button>
          ))}
        </div>
      )}

      {/* Blue Scan Progress Banner (EXACT Canva Deck 1 Slide 6!) */}
      {activeBank && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-[var(--accent-soft)] border border-[var(--accent)]/15 px-5 py-3.5">
          <p className="text-[13.5px] font-semibold text-[var(--accent)] tabular-nums">
            Scanned {activeBank.total_pages}/{activeBank.total_pages} pages · {activeBank.total_items} Q&amp;As generated
          </p>
          <div className="h-1.5 w-full sm:w-64 overflow-hidden rounded-full bg-white/70 dark:bg-black/30">
            <div className="h-full w-full rounded-full bg-[var(--success)]" />
          </div>
        </div>
      )}

      {/* Collapsible Q&A Accordion Cards */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => <div key={i} className="ios-card h-20 animate-pulse" />)}
        </div>
      ) : !activeBank || !activeBank.items?.length ? (
        <EmptyState
          icon={<Sparkles className="h-6 w-6" />}
          title="No Q&A banks yet"
          description="Select a PDF above and click Extract All to generate a complete grounded Q&A revision sheet."
        />
      ) : (
        <div className="space-y-3">
          {activeBank.items.map((item) => {
            const isOpen = !!openIds[item.id];
            return (
              <div key={item.id} className="ios-card overflow-hidden">
                <button
                  onClick={() => handleToggleItem(item.id)}
                  className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                      {item.section_title || `Page ${item.page_number}`} · {item.document_name}
                    </p>
                    <h3 className="mt-0.5 text-[15.5px] font-semibold tracking-tight leading-snug">
                      {item.question}
                    </h3>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    <span className="rounded-full bg-[var(--accent)] px-3 py-1 text-[11.5px] font-semibold text-white tabular-nums">
                      Page {item.page_number}
                    </span>
                    <span className="text-[var(--text-tertiary)]">
                      {isOpen ? <Minus className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                    </span>
                  </div>
                </button>
                {isOpen && (
                  <div className="border-t border-[var(--separator)] px-5 pb-4 pt-3 space-y-2.5">
                    <p className="text-[14px] leading-relaxed text-[var(--text-primary)]">{item.answer}</p>
                    <div className="flex items-center justify-between gap-3 pt-1">
                      <p className="truncate text-[12px] text-[var(--text-tertiary)]">
                        Source · {item.document_name}, p. {item.page_number}: &ldquo;{item.quote}&rdquo;
                      </p>
                      <button
                        onClick={() => handleBookmark(item)}
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-semibold",
                          item.bookmarked ? "bg-[var(--warning-soft)] text-[var(--warning)]" : "bg-[var(--bg-secondary)] text-[var(--text-secondary)]",
                        )}
                      >
                        <Bookmark className="h-3 w-3" />
                        {item.bookmarked ? "Saved" : "Save"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function AllQAPage() {
  return (
    <Suspense fallback={<div className="p-8 text-[14px] text-[var(--text-tertiary)]">Loading All Q&amp;A...</div>}>
      <QAPageInner />
    </Suspense>
  );
}

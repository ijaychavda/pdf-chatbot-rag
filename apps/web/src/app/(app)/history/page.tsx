"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { useToast } from "@/components/providers";
import { EmptyState, SegmentedControl } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type { ConversationSummary, PdfDocument, QABank, QuizAttempt } from "@/lib/types";
import { formatRelativeTime, groupLabelForDate } from "@/lib/utils";

type TabType = "chats" | "qa" | "quizzes";

export default function HistoryPage() {
  const { toast } = useToast();
  const [tab, setTab] = useState<TabType>("chats");
  const [query, setQuery] = useState("");
  const [docFilter, setDocFilter] = useState("all");

  const [chats, setChats] = useState<ConversationSummary[]>([]);
  const [banks, setBanks] = useState<QABank[]>([]);
  const [attempts, setAttempts] = useState<QuizAttempt[]>([]);
  const [docs, setDocs] = useState<PdfDocument[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const [cRes, bRes, aRes, dRes] = await Promise.all([
        apiFetch<{ conversations: ConversationSummary[] }>(
          `/api/v1/conversations?q=${encodeURIComponent(query.trim())}${docFilter !== "all" ? `&document_id=${docFilter}` : ""}`,
        ),
        apiFetch<{ banks: QABank[] }>(`/api/v1/qa?q=${encodeURIComponent(query.trim())}`),
        apiFetch<{ attempts: QuizAttempt[] }>("/api/v1/quiz/attempts/list"),
        apiFetch<{ documents: PdfDocument[] }>("/api/v1/documents"),
      ]);
      setChats(cRes.conversations);
      setBanks(bRes.banks);
      setAttempts(
        query.trim()
          ? aRes.attempts.filter((a) => a.quiz_title.toLowerCase().includes(query.trim().toLowerCase()))
          : aRes.attempts,
      );
      setDocs(dRes.documents);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setLoading(false);
    }
  }, [query, docFilter, toast]);

  useEffect(() => {
    const t = setTimeout(load, 120);
    return () => clearTimeout(t);
  }, [load]);

  const groupedChats = useMemo(() => {
    const order = ["Pinned", "Today", "Yesterday", "Last 7 Days", "Older"];
    const map: Record<string, ConversationSummary[]> = {};
    for (const cv of chats) {
      const grp = cv.is_pinned ? "Pinned" : groupLabelForDate(cv.last_msg_at);
      if (!map[grp]) map[grp] = [];
      map[grp].push(cv);
    }
    return order.filter((k) => map[k]?.length).map((k) => ({ label: k, items: map[k] }));
  }, [chats]);

  const handlePinChat = async (cv: ConversationSummary) => {
    await apiFetch(`/api/v1/conversations/${cv.id}`, { method: "PATCH", body: JSON.stringify({ is_pinned: !cv.is_pinned }) });
    toast(cv.is_pinned ? "Unpinned" : "Pinned", "info");
    load();
  };

  const handleDeleteChat = async (id: string) => {
    if (!confirm("Delete this conversation?")) return;
    await apiFetch(`/api/v1/conversations/${id}`, { method: "DELETE" });
    toast("Deleted", "info");
    load();
  };

  const handleDeleteBank = async (id: string) => {
    if (!confirm("Delete this Q&A bank?")) return;
    await apiFetch(`/api/v1/qa/${id}`, { method: "DELETE" });
    toast("Deleted Q&A bank", "info");
    load();
  };

  const handleExportChat = async (cv: ConversationSummary) => {
    const res = await fetch(`/api/v1/conversations/${cv.id}/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ format: "md" }),
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${cv.title.replace(/[^a-z0-9]+/gi, "_")}.md`;
    a.click();
    URL.revokeObjectURL(url);
    toast("Exported .md", "success");
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-7 lg:px-8 space-y-5">
      <div>
        <h1 className="text-[32px] sm:text-[36px] font-bold tracking-[-0.03em] leading-tight">
          Unified History &amp; Saved
        </h1>
        <p className="mt-0.5 text-[14px] text-[var(--text-secondary)]">
          Every RAG chat thread, generated All-Q&amp;A bank, and quiz attempt in one place.
        </p>
      </div>

      {/* Exact Canva Deck 1 Slide 8 Centered Segmented Control */}
      <div className="flex justify-center">
        <SegmentedControl
          className="w-full max-w-md"
          layoutId="unified-history-seg"
          value={tab}
          onChange={setTab}
          options={[
            { value: "chats", label: "Chats" },
            { value: "qa", label: "Q&A Banks" },
            { value: "quizzes", label: "Quizzes" },
          ]}
        />
      </div>

      {/* Search & PDF Filter */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-tertiary)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats, Q&A banks, and quizzes..."
            className="ios-input rounded-full w-full py-2.5 pl-10 pr-4 text-[14px]"
          />
        </div>
        <select
          value={docFilter}
          onChange={(e) => setDocFilter(e.target.value)}
          className="rounded-full bg-[var(--bg-surface)] border border-[var(--separator)] px-4 py-2.5 text-[13px] font-semibold outline-none"
        >
          <option value="all">PDF: All PDFs</option>
          {docs.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
        </select>
      </div>

      {loading ? (
        <div className="ios-card h-40 animate-pulse" />
      ) : tab === "chats" ? (
        groupedChats.length === 0 ? (
          <EmptyState icon={<Search className="h-6 w-6" />} title="No chats found" description="Start a new PDF chat to populate your history." />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {groupedChats.map((grp) => (
              <section key={grp.label} className="space-y-2">
                <h2 className="px-1 text-[11px] font-bold uppercase tracking-wider text-[var(--text-tertiary)]">
                  {grp.label}
                </h2>
                <div className="ios-card overflow-hidden divide-y divide-[var(--separator)]">
                  {grp.items.map((cv) => (
                    <div key={cv.id} className="flex items-center justify-between gap-2 px-4 py-3">
                      <Link href={`/chat/${cv.id}`} className="min-w-0 flex-1">
                        <p className="truncate text-[14px] font-semibold hover:text-[var(--accent)] transition">{cv.title}</p>
                        <p className="truncate text-[11.5px] text-[var(--text-tertiary)]">
                          {cv.doc_names.slice(0, 2).join(", ") || "All PDFs"} · {formatRelativeTime(cv.last_msg_at)}
                        </p>
                      </Link>
                      <div className="flex shrink-0 items-center gap-2 text-[11.5px] font-semibold">
                        <button onClick={() => handlePinChat(cv)} className="text-[var(--accent)] hover:underline">
                          {cv.is_pinned ? "Unpin" : "Pin"}
                        </button>
                        <button onClick={() => handleExportChat(cv)} className="text-[var(--accent)] hover:underline">
                          Export
                        </button>
                        <button onClick={() => handleDeleteChat(cv.id)} className="text-[var(--danger)] hover:underline">
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )
      ) : tab === "qa" ? (
        banks.length === 0 ? (
          <EmptyState icon={<Search className="h-6 w-6" />} title="No Q&A banks yet" description="Use All Q&A to scan any PDF and save revision cards." />
        ) : (
          <div className="ios-card overflow-hidden divide-y divide-[var(--separator)]">
            {banks.map((b) => (
              <div key={b.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
                <Link href={`/qa?bank=${b.id}`} className="min-w-0 flex-1">
                  <p className="truncate text-[14.5px] font-semibold hover:text-[var(--accent)]">{b.title}</p>
                  <p className="text-[12px] text-[var(--text-tertiary)] tabular-nums">
                    Saved Q&amp;A bank · {b.total_items} Q&amp;As · {b.total_pages} pages · {formatRelativeTime(b.created_at)}
                  </p>
                </Link>
                <div className="flex shrink-0 items-center gap-3 text-[12px] font-semibold">
                  <Link href={`/qa?bank=${b.id}`} className="text-[var(--accent)] hover:underline">Open</Link>
                  <button onClick={() => handleDeleteBank(b.id)} className="text-[var(--danger)] hover:underline">Delete</button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : attempts.length === 0 ? (
        <EmptyState icon={<Search className="h-6 w-6" />} title="No quiz attempts yet" description="Take a quiz from your PDFs to track scores and progress." />
      ) : (
        <div className="ios-card overflow-hidden divide-y divide-[var(--separator)]">
          {attempts.map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14.5px] font-semibold">{a.quiz_title}</p>
                <p className="text-[12px] text-[var(--text-tertiary)] tabular-nums">
                  {a.correct_count}/{a.total_count} correct · {formatRelativeTime(a.created_at)}
                </p>
              </div>
              <span
                className="rounded-full px-3 py-0.5 text-[12px] font-bold text-white tabular-nums"
                style={{ backgroundColor: a.passed ? "var(--success)" : "var(--warning)" }}
              >
                {a.score_pct}%
              </span>
              <Link href={`/quiz?quizId=${a.quiz_id}`} className="text-[12.5px] font-semibold text-[var(--accent)] hover:underline">
                Retake
              </Link>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowUp,
  Bookmark,
  Check,
  Copy,
  Download,
  FileText,
  Loader2,
  PanelLeft,
  Pin,
  Plus,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";
import { useToast } from "@/components/providers";
import { MessageMarkdown } from "@/components/chat/MessageMarkdown";
import { ModalSheet, SegmentedControl } from "@/components/ui/primitives";
import { apiFetch, streamChatMessage } from "@/lib/api";
import type { ChatMessage, Citation, ConversationDetail, PdfDocument } from "@/lib/types";
import { cn } from "@/lib/utils";

const PdfViewer = dynamic(
  () => import("@/components/pdf/PdfViewer").then((m) => m.PdfViewer),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center bg-[var(--bg-secondary)]/50 text-[13px] text-[var(--text-tertiary)]">
        Loading PDF viewer...
      </div>
    ),
  },
);

const MODES: { id: "auto" | "summarize" | "compare" | "quotes" | "bullets"; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "summarize", label: "Summarize" },
  { id: "compare", label: "Compare" },
  { id: "quotes", label: "Exact Quotes" },
  { id: "bullets", label: "Key Points" },
];

export default function ChatWorkspacePage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { toast } = useToast();
  const convId = params.id;

  const [conv, setConv] = useState<ConversationDetail | null>(null);
  const [allDocs, setAllDocs] = useState<PdfDocument[]>([]);
  const [loading, setLoading] = useState(true);

  const [showPdfDesktop, setShowPdfDesktop] = useState(true);
  const [mobileTab, setMobileTab] = useState<"chat" | "pdf">("chat");
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [activePage, setActivePage] = useState<number>(1);
  const [highlightSnippet, setHighlightSnippet] = useState<string | null>(null);

  const [input, setInput] = useState("");
  const [mode, setMode] = useState<"auto" | "summarize" | "compare" | "quotes" | "bullets">("auto");
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [streamingSources, setStreamingSources] = useState<Citation[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [addPdfOpen, setAddPdfOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadWorkspace = useCallback(async () => {
    try {
      const [cRes, dRes] = await Promise.all([
        apiFetch<{ conversation: ConversationDetail }>(`/api/v1/conversations/${convId}`),
        apiFetch<{ documents: PdfDocument[] }>("/api/v1/documents?status=ready"),
      ]);
      setConv(cRes.conversation);
      setAllDocs(dRes.documents);

      const viewerPool =
        cRes.conversation.scope_mode === "all"
          ? dRes.documents
          : cRes.conversation.documents;
      if (viewerPool.length > 0) {
        setActiveDocId((prev) => prev && viewerPool.some((d) => d.id === prev) ? prev : viewerPool[0].id);
      }
    } catch (err) {
      toast((err as Error).message || "Conversation not found", "error");
      router.replace("/history");
    } finally {
      setLoading(false);
    }
  }, [convId, router, toast]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    if (searchParams.get("prompt") === "compare") {
      setMode("compare");
      setInput("Compare the key concepts, metrics, and differences across these PDFs.");
    }
  }, [searchParams]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [conv?.messages.length, streamingText]);

  const viewerDocs = conv
    ? conv.scope_mode === "all"
      ? allDocs
      : conv.documents
    : [];

  const handleCitationClick = (cit: Citation) => {
    if (cit.document_id) {
      setActiveDocId(cit.document_id);
    } else {
      const match = allDocs.find((d) => d.title === cit.document_name);
      if (match) setActiveDocId(match.id);
    }
    setActivePage(cit.page_number || 1);
    setHighlightSnippet(cit.snippet);
    setShowPdfDesktop(true);
    setMobileTab("pdf");
  };

  const handleSend = async (customText?: string, customMode?: typeof mode) => {
    const text = (customText ?? input).trim();
    if (!text || streaming || !conv) return;
    const useMode = customMode ?? mode;

    setInput("");
    setStreaming(true);
    setStreamingText("");
    setStreamingSources([]);

    const tempUserMsg: ChatMessage = {
      id: `temp-u-${Date.now()}`,
      role: "user",
      content: text,
      mode: useMode,
      followups: [],
      citations: [],
      created_at: new Date().toISOString(),
    };

    setConv((prev) =>
      prev ? { ...prev, messages: [...prev.messages, tempUserMsg] } : prev,
    );

    const controller = new AbortController();
    abortRef.current = controller;
    let accumulated = "";

    try {
      await streamChatMessage(
        conv.id,
        text,
        useMode,
        {
          onUserSaved: (data) => {
            setConv((prev) =>
              prev
                ? {
                    ...prev,
                    title: data.title,
                    messages: prev.messages.map((m) =>
                      m.id === tempUserMsg.id ? { ...m, id: data.message_id } : m,
                    ),
                  }
                : prev,
            );
          },
          onSources: (data) => {
            setStreamingSources(
              data.sources.map((s) => ({
                chunk_id: s.chunk_id,
                document_id: s.document_id,
                document_name: s.document_name,
                page_number: s.page_number,
                section_title: s.section_title,
                snippet: s.snippet,
                citation_num: s.num,
                score: s.score,
              })),
            );
          },
          onToken: (tok) => {
            accumulated += tok;
            setStreamingText(accumulated);
          },
          onDone: (data) => {
            const assistantMsg: ChatMessage = {
              id: data.message_id,
              role: "assistant",
              content: accumulated,
              mode: useMode,
              model_name: data.model_name,
              latency_ms: data.latency_ms,
              followups: data.followups || [],
              citations: data.citations || [],
              created_at: new Date().toISOString(),
            };
            setConv((prev) =>
              prev
                ? { ...prev, title: data.title || prev.title, messages: [...prev.messages, assistantMsg] }
                : prev,
            );
            setStreamingText("");
            setStreamingSources([]);
          },
          onError: (msg) => {
            toast(msg, "error");
          },
        },
        controller.signal,
      );
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        toast((err as Error).message || "Streaming failed", "error");
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const handleTogglePin = async () => {
    if (!conv) return;
    try {
      const res = await apiFetch<{ conversation: ConversationDetail }>(`/api/v1/conversations/${conv.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_pinned: !conv.is_pinned }),
      });
      setConv(res.conversation);
      toast(res.conversation.is_pinned ? "Chat pinned" : "Chat unpinned", "info");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const handleUpdateScopeDocs = async (nextIds: string[]) => {
    if (!conv) return;
    try {
      const res = await apiFetch<{ conversation: ConversationDetail }>(`/api/v1/conversations/${conv.id}`, {
        method: "PATCH",
        body: JSON.stringify({ scope_mode: "selected", document_ids: nextIds }),
      });
      setConv(res.conversation);
      if (nextIds.length > 0 && (!activeDocId || !nextIds.includes(activeDocId))) {
        setActiveDocId(nextIds[0]);
        setActivePage(1);
      }
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const handleBookmark = async (msg: ChatMessage) => {
    try {
      await apiFetch("/api/v1/saved", {
        method: "POST",
        body: JSON.stringify({
          message_id: msg.id,
          title: conv?.title || "Saved RAG Answer",
          content: msg.content,
          citations: msg.citations,
          tags: conv?.documents.slice(0, 2).map((d) => d.title) || [],
        }),
      });
      toast("Saved to Bookmarks", "success");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const handleFeedback = async (msgId: string, val: 1 | -1) => {
    try {
      await apiFetch(`/api/v1/messages/${msgId}/feedback`, {
        method: "PATCH",
        body: JSON.stringify({ feedback: val }),
      });
      setConv((prev) =>
        prev
          ? {
              ...prev,
              messages: prev.messages.map((m) => (m.id === msgId ? { ...m, feedback: val } : m)),
            }
          : prev,
      );
      toast("Thanks for the feedback!", "info");
    } catch {
      // ignore
    }
  };

  const handleExport = async (format: "md" | "txt" | "pdf") => {
    if (!conv) return;
    try {
      const res = await fetch(`/api/v1/conversations/${conv.id}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ format }),
      });
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${conv.title.replace(/[^a-z0-9]+/gi, "_")}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      setExportOpen(false);
      toast(`Exported as .${format}`, "success");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  if (loading || !conv) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[var(--accent)]" />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Top Workspace Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--separator)] ios-glass px-3.5 py-2.5 z-20">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href="/history"
            className="flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-full bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            aria-label="Back to history"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="truncate text-[14.5px] font-semibold leading-tight">{conv.title}</h1>
            <p className="truncate text-[11.5px] text-[var(--text-tertiary)]">
              {conv.scope_mode === "all"
                ? `Searching all ${allDocs.length} PDFs`
                : `${conv.documents.length} PDF${conv.documents.length === 1 ? "" : "s"} in scope`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setShowPdfDesktop((v) => !v)}
            className={cn(
              "hidden lg:flex h-8.5 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold border transition",
              showPdfDesktop
                ? "bg-[var(--accent-soft)] text-[var(--accent)] border-transparent"
                : "bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--separator)]",
            )}
          >
            <PanelLeft className="h-3.5 w-3.5" />
            PDF
          </button>
          <button
            onClick={handleTogglePin}
            className={cn(
              "flex h-8.5 w-8.5 items-center justify-center rounded-full transition",
              conv.is_pinned ? "bg-[var(--warning-soft)] text-[var(--warning)]" : "bg-[var(--bg-secondary)] text-[var(--text-secondary)]",
            )}
            title={conv.is_pinned ? "Unpin" : "Pin conversation"}
          >
            <Pin className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setExportOpen(true)}
            className="flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            title="Export chat"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Mobile iOS Segmented Control: Chat | PDF */}
      <div className="flex lg:hidden justify-center border-b border-[var(--separator)] bg-[var(--bg-surface)] px-4 py-2 shrink-0">
        <SegmentedControl
          className="w-full max-w-xs"
          layoutId="mobile-chat-pdf-toggle"
          value={mobileTab}
          onChange={setMobileTab}
          options={[
            { value: "chat", label: "Chat" },
            { value: "pdf", label: `PDF (${viewerDocs.length})` },
          ]}
        />
      </div>

      {/* Main Split Workspace */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left: Interactive PDF Viewer */}
        <div
          className={cn(
            "min-h-0 border-r border-[var(--separator)] bg-[var(--bg-surface)]",
            mobileTab === "pdf" ? "flex flex-1 flex-col lg:w-[46%] lg:flex-none" : "hidden",
            showPdfDesktop ? "lg:flex lg:w-[46%] lg:flex-col" : "lg:hidden",
          )}
        >
          <PdfViewer
            documents={viewerDocs}
            activeDocId={activeDocId}
            activePage={activePage}
            highlightSnippet={highlightSnippet}
            onChangeDoc={(id) => {
              setActiveDocId(id);
              setHighlightSnippet(null);
            }}
            onChangePage={setActivePage}
            onClearHighlight={() => setHighlightSnippet(null)}
          />
        </div>

        {/* Right: Chat Thread + Scope Chips + Floating Composer */}
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col bg-[var(--bg-canvas)]",
            mobileTab === "pdf" && "hidden lg:flex",
          )}
        >
          {/* Active Multi-PDF Source Chips Bar */}
          <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[var(--separator)] bg-[var(--bg-surface)]/70 px-3.5 py-2">
            {conv.scope_mode === "all" ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[12px] font-semibold text-[var(--accent)]">
                <Sparkles className="h-3 w-3" />
                All Library ({allDocs.length} PDFs)
              </span>
            ) : (
              conv.documents.map((doc) => (
                <span
                  key={doc.id}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] pl-2.5 pr-1.5 py-1 text-[12px] font-semibold text-[var(--accent)]"
                >
                  <button
                    onClick={() => {
                      setActiveDocId(doc.id);
                      setActivePage(1);
                      setShowPdfDesktop(true);
                      setMobileTab("pdf");
                    }}
                    className="max-w-[140px] truncate hover:underline"
                  >
                    {doc.title}
                  </button>
                  <button
                    onClick={() =>
                      handleUpdateScopeDocs(conv.documents.filter((d) => d.id !== doc.id).map((d) => d.id))
                    }
                    className="rounded-full p-0.5 hover:bg-[var(--accent)]/20"
                    aria-label={`Remove ${doc.title}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))
            )}
            <button
              onClick={() => setAddPdfOpen(true)}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--bg-secondary)] px-2.5 py-1 text-[12px] font-semibold text-[var(--text-secondary)] border border-[var(--separator)] hover:text-[var(--accent)]"
            >
              <Plus className="h-3 w-3" />
              PDFs
            </button>
          </div>

          {/* Scrollable Messages */}
          <div className="flex-1 overflow-y-auto px-4 py-5 space-y-5 pb-40 lg:pb-6">
            {conv.messages.length === 0 && !streaming && (
              <div className="mx-auto max-w-md pt-6 text-center space-y-4">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Sparkles className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-[18px] font-bold tracking-tight">Ask anything about your PDFs</h2>
                  <p className="mt-1 text-[13.5px] text-[var(--text-secondary)]">
                    Answers include clickable inline citations that jump straight to the source page.
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {[
                    "Summarize the main points",
                    "Compare metrics across these PDFs",
                    "Show exact quotes with page numbers",
                  ].map((s) => (
                    <button
                      key={s}
                      onClick={() => handleSend(s)}
                      className="rounded-full bg-[var(--bg-surface)] border border-[var(--separator)] px-3.5 py-2 text-[12.5px] font-medium hover:border-[var(--accent)] hover:text-[var(--accent)] transition"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {conv.messages.map((msg) => (
              <div
                key={msg.id}
                className={cn("flex", msg.role === "user" ? "justify-end" : "justify-start")}
              >
                {msg.role === "user" ? (
                  <div className="max-w-[82%] rounded-[20px] rounded-br-[6px] bg-[var(--accent)] px-4 py-2.5 text-[14.5px] leading-relaxed text-white shadow-[0_3px_12px_rgba(0,122,255,0.22)]">
                    {msg.content}
                  </div>
                ) : (
                  <div className="w-full max-w-[92%] space-y-2.5">
                    <div className="ios-card px-4.5 py-3.5">
                      <MessageMarkdown
                        content={msg.content}
                        citations={msg.citations}
                        onCitationClick={handleCitationClick}
                      />

                      {/* Sources Chips */}
                      {msg.citations && msg.citations.length > 0 && (
                        <div className="mt-3.5 flex flex-wrap gap-1.5 border-t border-[var(--separator)] pt-3">
                          {msg.citations.map((cit) => (
                            <button
                              key={`${msg.id}-c-${cit.citation_num}`}
                              onClick={() => handleCitationClick(cit)}
                              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-secondary)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] border border-[var(--separator)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition"
                            >
                              <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent-soft)] px-1 text-[10px] font-bold text-[var(--accent)] tabular-nums">
                                {cit.citation_num}
                              </span>
                              <span className="max-w-[130px] truncate">{cit.document_name}</span>
                              <span className="tabular-nums opacity-70">p.{cit.page_number}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Message Actions */}
                    <div className="flex flex-wrap items-center gap-1.5 px-1 text-[var(--text-tertiary)]">
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(msg.content);
                          setCopiedId(msg.id);
                          toast("Copied answer", "success");
                          setTimeout(() => setCopiedId(null), 1500);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                      >
                        {copiedId === msg.id ? <Check className="h-3.5 w-3.5 text-[var(--success)]" /> : <Copy className="h-3.5 w-3.5" />}
                        Copy
                      </button>
                      <button
                        onClick={() => handleBookmark(msg)}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] hover:bg-[var(--bg-surface)] hover:text-[var(--accent)]"
                      >
                        <Bookmark className="h-3.5 w-3.5" />
                        Save
                      </button>
                      <button
                        onClick={() => handleFeedback(msg.id, 1)}
                        className={cn(
                          "rounded-lg p-1 hover:bg-[var(--bg-surface)]",
                          msg.feedback === 1 && "text-[var(--success)]",
                        )}
                        aria-label="Helpful"
                      >
                        <ThumbsUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => handleFeedback(msg.id, -1)}
                        className={cn(
                          "rounded-lg p-1 hover:bg-[var(--bg-surface)]",
                          msg.feedback === -1 && "text-[var(--danger)]",
                        )}
                        aria-label="Not helpful"
                      >
                        <ThumbsDown className="h-3.5 w-3.5" />
                      </button>
                      {msg.latency_ms != null && (
                        <span className="ml-auto tabular-nums text-[11px]">
                          {msg.model_name === "local-hybrid-rag" ? "Hybrid RAG" : msg.model_name} · {msg.latency_ms}ms
                        </span>
                      )}
                    </div>

                    {/* Suggested Follow-ups */}
                    {msg.followups && msg.followups.length > 0 && msg.id === conv.messages[conv.messages.length - 1]?.id && !streaming && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {msg.followups.map((f) => (
                          <button
                            key={f}
                            onClick={() => handleSend(f)}
                            className="rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white transition"
                          >
                            {f}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {/* Live Streaming Bubble */}
            {streaming && (
              <div className="w-full max-w-[92%] ios-card px-4.5 py-3.5 space-y-2">
                {streamingText ? (
                  <MessageMarkdown
                    content={streamingText}
                    citations={streamingSources}
                    onCitationClick={handleCitationClick}
                  />
                ) : (
                  <div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                    <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                    Searching PDFs with Hybrid RAG...
                  </div>
                )}
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Floating Frosted iOS Composer */}
          <div className="fixed bottom-[64px] left-0 right-0 z-20 px-3 pb-2 lg:static lg:px-4 lg:pb-4 lg:pt-2">
            {/* Mode Chips */}
            <div className="mb-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  className={cn(
                    "shrink-0 rounded-full px-3 py-1 text-[11.5px] font-semibold transition border",
                    mode === m.id
                      ? "bg-[var(--accent)] text-white border-transparent"
                      : "ios-glass text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
              className="ios-glass-strong flex items-end gap-2 rounded-[24px] p-1.5 pl-3.5"
            >
              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder={
                  conv.scope_mode === "all"
                    ? "Ask across all uploaded PDFs..."
                    : `Ask across ${conv.documents.length} selected PDF${conv.documents.length === 1 ? "" : "s"}...`
                }
                className="max-h-28 min-h-[38px] flex-1 resize-none bg-transparent py-2 text-[14.5px] leading-snug outline-none placeholder:text-[var(--text-tertiary)]"
              />
              {streaming ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--danger)] text-white"
                  aria-label="Stop"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim()}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-white transition active:scale-95 disabled:opacity-35"
                  aria-label="Send message"
                >
                  <ArrowUp className="h-4.5 w-4.5 stroke-[2.5]" />
                </button>
              )}
            </form>
          </div>
        </div>
      </div>

      {/* Add / Switch Scoped PDFs Sheet */}
      <ModalSheet
        open={addPdfOpen}
        onClose={() => setAddPdfOpen(false)}
        title="Manage Chat PDFs"
        subtitle="Toggle which PDFs this chat searches."
      >
        <div className="space-y-2">
          <button
            onClick={async () => {
              const res = await apiFetch<{ conversation: ConversationDetail }>(`/api/v1/conversations/${conv.id}`, {
                method: "PATCH",
                body: JSON.stringify({ scope_mode: "all", document_ids: [] }),
              });
              setConv(res.conversation);
              setAddPdfOpen(false);
              toast("Switched to All Library scope", "info");
            }}
            className="flex w-full items-center justify-between rounded-2xl bg-[var(--accent-soft)] px-4 py-3 text-[14px] font-semibold text-[var(--accent)]"
          >
            <span>Search All Library ({allDocs.length} PDFs)</span>
            {conv.scope_mode === "all" && <Check className="h-4 w-4" />}
          </button>

          <div className="divide-y divide-[var(--separator)] rounded-2xl border border-[var(--separator)] overflow-hidden">
            {allDocs.map((doc) => {
              const active = conv.scope_mode === "selected" && conv.documents.some((d) => d.id === doc.id);
              return (
                <button
                  key={doc.id}
                  onClick={() => {
                    const currentIds = conv.scope_mode === "selected" ? conv.documents.map((d) => d.id) : [];
                    const next = active ? currentIds.filter((x) => x !== doc.id) : [...currentIds, doc.id];
                    handleUpdateScopeDocs(next);
                  }}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left text-[13.5px] hover:bg-[var(--bg-secondary)]"
                >
                  <FileText className="h-4 w-4 shrink-0 text-[var(--danger)]" />
                  <span className="flex-1 truncate font-medium">{doc.title}</span>
                  <span className="tabular-nums text-[11.5px] text-[var(--text-tertiary)]">{doc.page_count}p</span>
                  <div
                    className={cn(
                      "flex h-5 w-5 items-center justify-center rounded-full border",
                      active ? "bg-[var(--accent)] border-[var(--accent)] text-white" : "border-[var(--separator)]",
                    )}
                  >
                    {active && <Check className="h-3 w-3 stroke-[3]" />}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </ModalSheet>

      {/* Export Sheet */}
      <ModalSheet open={exportOpen} onClose={() => setExportOpen(false)} title="Export Conversation" maxWidth="max-w-sm">
        <div className="space-y-2">
          {[
            { fmt: "md" as const, label: "Markdown (.md)", desc: "Best for Notion, Obsidian & GitHub" },
            { fmt: "pdf" as const, label: "PDF Document (.pdf)", desc: "Formatted printable report with citations" },
            { fmt: "txt" as const, label: "Plain Text (.txt)", desc: "Lightweight universal transcript" },
          ].map((opt) => (
            <button
              key={opt.fmt}
              onClick={() => handleExport(opt.fmt)}
              className="flex w-full items-center justify-between rounded-2xl bg-[var(--bg-secondary)] px-4 py-3 text-left hover:bg-[var(--accent-soft)] transition"
            >
              <div>
                <p className="text-[14px] font-semibold">{opt.label}</p>
                <p className="text-[12px] text-[var(--text-secondary)]">{opt.desc}</p>
              </div>
              <Download className="h-4 w-4 text-[var(--accent)]" />
            </button>
          ))}
        </div>
      </ModalSheet>
    </div>
  );
}

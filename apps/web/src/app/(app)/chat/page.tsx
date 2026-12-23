"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, FileText, GitCompareArrows, Layers, MessageSquarePlus, Sparkles } from "lucide-react";
import { useToast } from "@/components/providers";
import { SegmentedControl } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type { Collection, PdfDocument } from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";

export default function NewChatLauncherPage() {
  const router = useRouter();
  const { toast } = useToast();
  const [docs, setDocs] = useState<PdfDocument[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [scopeMode, setScopeMode] = useState<"selected" | "collection" | "all">("selected");
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [selectedCollId, setSelectedCollId] = useState<string>("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    Promise.all([
      apiFetch<{ documents: PdfDocument[] }>("/api/v1/documents?status=ready"),
      apiFetch<{ collections: Collection[] }>("/api/v1/collections"),
    ])
      .then(([d, c]) => {
        setDocs(d.documents);
        setCollections(c.collections);
        setSelectedDocIds(d.documents.slice(0, 2).map((x) => x.id));
        if (c.collections[0]) setSelectedCollId(c.collections[0].id);
      })
      .catch(() => {});
  }, []);

  const toggleDoc = (id: string) => {
    setSelectedDocIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  };

  const launch = async (compare = false) => {
    if (scopeMode === "selected" && selectedDocIds.length === 0) {
      toast("Select at least one PDF, or switch scope to All PDFs.", "error");
      return;
    }
    setCreating(true);
    try {
      const res = await apiFetch<{ conversation: { id: string } }>("/api/v1/conversations", {
        method: "POST",
        body: JSON.stringify({
          title: compare ? `Compare ${selectedDocIds.length} PDFs` : undefined,
          scope_mode: scopeMode,
          collection_id: scopeMode === "collection" ? selectedCollId : null,
          document_ids: scopeMode === "selected" ? selectedDocIds : [],
        }),
      });
      router.push(`/chat/${res.conversation.id}`);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6 space-y-6">
      <div className="text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Sparkles className="h-6 w-6" />
        </div>
        <h1 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.025em]">
          Start a Multi-PDF Chat
        </h1>
        <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
          Choose which documents the Hybrid RAG retriever should search.
        </p>
      </div>

      <div className="flex justify-center">
        <SegmentedControl
          layoutId="chat-scope-seg"
          value={scopeMode}
          onChange={setScopeMode}
          options={[
            { value: "selected", label: "Selected PDFs" },
            { value: "collection", label: "Collection" },
            { value: "all", label: "All Library" },
          ]}
        />
      </div>

      {scopeMode === "selected" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {docs.map((doc) => {
            const active = selectedDocIds.includes(doc.id);
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => toggleDoc(doc.id)}
                className={cn(
                  "ios-card flex items-center gap-3 p-4 text-left transition-all",
                  active && "ring-2 ring-[var(--accent)] border-[var(--accent)]",
                )}
              >
                <div
                  className={cn(
                    "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border",
                    active ? "bg-[var(--accent)] border-[var(--accent)] text-white" : "border-[var(--separator)]",
                  )}
                >
                  {active && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                </div>
                <FileText className="h-5 w-5 shrink-0 text-[var(--danger)]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14.5px] font-semibold">{doc.title}</p>
                  <p className="text-[12px] text-[var(--text-tertiary)] tabular-nums">
                    {doc.page_count}p · {formatBytes(doc.size_bytes)}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {scopeMode === "collection" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {collections.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedCollId(c.id)}
              className={cn(
                "ios-card flex items-center gap-3 p-4 text-left transition",
                selectedCollId === c.id && "ring-2 ring-[var(--accent)]",
              )}
            >
              <div
                className="flex h-10 w-10 items-center justify-center rounded-xl"
                style={{ backgroundColor: `${c.color}20`, color: c.color }}
              >
                <Layers className="h-5 w-5" />
              </div>
              <div>
                <p className="text-[15px] font-semibold">{c.name}</p>
                <p className="text-[12px] text-[var(--text-tertiary)]">{c.doc_count} PDFs</p>
              </div>
            </button>
          ))}
        </div>
      )}

      {scopeMode === "all" && (
        <div className="ios-card p-6 text-center">
          <p className="text-[15px] font-semibold">Search across all {docs.length} ready PDFs</p>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            Reciprocal Rank Fusion balances dense semantic similarity and exact keyword matches across your entire library.
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        <button
          disabled={creating}
          onClick={() => launch(false)}
          className="ios-btn-primary inline-flex items-center gap-2 px-6 py-3 text-[15px] shadow-[0_6px_18px_rgba(0,122,255,0.28)]"
        >
          <MessageSquarePlus className="h-4.5 w-4.5" />
          Start RAG Chat
        </button>
        {scopeMode === "selected" && selectedDocIds.length >= 2 && (
          <button
            disabled={creating}
            onClick={() => launch(true)}
            className="ios-btn-secondary inline-flex items-center gap-2 px-5 py-3 text-[14.5px]"
          >
            <GitCompareArrows className="h-4.5 w-4.5 text-[var(--indigo)]" />
            Compare {selectedDocIds.length} PDFs
          </button>
        )}
      </div>
    </div>
  );
}

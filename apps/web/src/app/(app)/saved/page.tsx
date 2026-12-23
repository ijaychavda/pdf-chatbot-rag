"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Bookmark, Search, Trash2 } from "lucide-react";
import { useToast } from "@/components/providers";
import { MessageMarkdown } from "@/components/chat/MessageMarkdown";
import { EmptyState } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type { SavedNote } from "@/lib/types";
import { formatRelativeTime } from "@/lib/utils";

export default function SavedPage() {
  const { toast } = useToast();
  const [notes, setNotes] = useState<SavedNote[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ notes: SavedNote[] }>(
        `/api/v1/saved?q=${encodeURIComponent(query.trim())}`,
      );
      setNotes(res.notes);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setLoading(false);
    }
  }, [query, toast]);

  useEffect(() => {
    const t = setTimeout(load, 120);
    return () => clearTimeout(t);
  }, [load]);

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/v1/saved/${id}`, { method: "DELETE" });
    toast("Bookmark removed", "info");
    load();
  };

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 lg:px-8 space-y-5">
      <div>
        <h1 className="text-[30px] sm:text-[34px] font-bold tracking-[-0.025em] leading-tight">
          Saved Insights
        </h1>
        <p className="mt-0.5 text-[13.5px] text-[var(--text-secondary)]">
          Bookmarked RAG answers with original PDF citations intact.
        </p>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-tertiary)]" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search saved notes..."
          className="ios-input w-full py-2.5 pl-9 pr-3 text-[14px]"
        />
      </div>

      {loading ? (
        <div className="ios-card h-36 animate-pulse" />
      ) : notes.length === 0 ? (
        <EmptyState
          icon={<Bookmark className="h-6 w-6" />}
          title="No saved answers yet"
          description="Tap the Save icon on any assistant answer inside a chat to bookmark key findings here."
        />
      ) : (
        <div className="space-y-4">
          {notes.map((n) => (
            <div key={n.id} className="ios-card p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-[16px] font-semibold tracking-tight">{n.title}</h3>
                  <p className="text-[12px] text-[var(--text-tertiary)]">{formatRelativeTime(n.created_at)}</p>
                </div>
                <button
                  onClick={() => handleDelete(n.id)}
                  className="rounded-lg p-1.5 text-[var(--text-tertiary)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                  title="Remove bookmark"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <MessageMarkdown content={n.content} />
              {(n.tags?.length > 0 || n.citations?.length > 0) && (
                <div className="flex flex-wrap gap-1.5 border-t border-[var(--separator)] pt-3">
                  {n.citations?.map((c, idx) => (
                    <span
                      key={idx}
                      className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]"
                    >
                      {c.document_name} · p.{c.page_number}
                    </span>
                  ))}
                  {n.tags?.map((t) => (
                    <span
                      key={t}
                      className="rounded-full bg-[var(--bg-secondary)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                    >
                      #{t}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

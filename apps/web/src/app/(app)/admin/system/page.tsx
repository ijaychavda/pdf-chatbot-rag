"use client";

import React, { useEffect, useState } from "react";
import { useToast } from "@/components/providers";
import { apiFetch } from "@/lib/api";
import type { AdminSystemData } from "@/lib/types";
import { cn, formatRelativeTime } from "@/lib/utils";

const STATUS_BADGE: Record<string, string> = {
  indexed: "bg-[var(--success-soft)] text-[var(--success)]",
  success: "bg-[var(--success-soft)] text-[var(--success)]",
  blocked: "bg-[var(--danger-soft)] text-[var(--danger)]",
  updated: "bg-[var(--indigo-soft)] text-[var(--indigo)]",
  revoked: "bg-[var(--warning-soft)] text-[var(--warning)]",
};

export default function AdminSystemPage() {
  const { toast } = useToast();
  const [data, setData] = useState<AdminSystemData | null>(null);
  const [maxMb, setMaxMb] = useState(50);
  const [maxPages, setMaxPages] = useState(500);
  const [quotaMb, setQuotaMb] = useState(500);
  const [synthesizer, setSynthesizer] = useState("local-hybrid-rag");

  useEffect(() => {
    apiFetch<AdminSystemData>("/api/v1/admin/system")
      .then((res) => {
        setData(res);
        setMaxMb(res.max_upload_mb);
        setMaxPages(res.max_pages_per_pdf);
        setQuotaMb(res.storage_quota_mb);
        setSynthesizer(res.synthesizer);
      })
      .catch((err) => toast((err as Error).message, "error"));
  }, [toast]);

  const handleSave = async (nextSynth?: string) => {
    try {
      const res = await apiFetch<AdminSystemData>("/api/v1/admin/system", {
        method: "PATCH",
        body: JSON.stringify({
          max_upload_mb: maxMb,
          max_pages_per_pdf: maxPages,
          storage_quota_mb: quotaMb,
          synthesizer: nextSynth ?? synthesizer,
        }),
      });
      setData(res);
      toast("System configuration saved", "success");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-7 lg:px-8 space-y-5">
      <div>
        <h1 className="text-[32px] sm:text-[36px] font-bold tracking-[-0.03em] leading-tight">
          RAG Engine, Storage &amp; Audit
        </h1>
        <p className="mt-0.5 text-[14px] text-[var(--text-secondary)]">
          Choose the synthesizer, verify embeddings &amp; OAuth, tune limits, and inspect security events.
        </p>
      </div>

      {/* Exact Canva Deck 2 Slide 3 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column */}
        <div className="lg:col-span-6 space-y-5">
          <section className="space-y-2">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              AI Synthesizer
            </p>
            <div className="ios-card overflow-hidden divide-y divide-[var(--separator)]">
              {[
                { id: "local-extractive-rag", title: "Local Hybrid RAG", desc: "Zero-key local engine with TF-IDF + FTS5 BM25 retrieval" },
                { id: "gemini:gemini-2.0-flash", title: "Gemini API", desc: "Google cloud model, streamed grounded responses" },
                { id: "openai:gpt-4o-mini", title: "OpenAI API", desc: "OpenAI cloud model, streamed grounded responses" },
              ].map((opt) => {
                const active = synthesizer.startsWith(opt.id.split(":")[0]);
                return (
                  <button
                    key={opt.id}
                    onClick={() => {
                      setSynthesizer(opt.id);
                      handleSave(opt.id);
                    }}
                    className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left hover:bg-[var(--bg-secondary)]/55"
                  >
                    <span className={cn("h-4 w-4 rounded-full border-2 flex items-center justify-center shrink-0", active ? "border-[var(--accent)]" : "border-[var(--separator)]")}>
                      {active && <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-semibold">{opt.title}</p>
                      <p className="text-[12px] text-[var(--text-tertiary)]">{opt.desc}</p>
                    </div>
                    {active && (
                      <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                        Active
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="space-y-2">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              Embedding Engine
            </p>
            <div className="ios-card flex items-center justify-between gap-3 px-4 py-4">
              <div>
                <p className="text-[14.5px] font-semibold">TF-IDF + FTS5 BM25 RRF</p>
                <p className="mt-0.5 text-[12px] text-[var(--text-tertiary)]">
                  Reciprocal Rank Fusion (k=60). Set sentence-transformers in .env for neural vectors.
                </p>
              </div>
              <span className="rounded-full bg-[var(--success-soft)] px-3 py-0.5 text-[11.5px] font-semibold text-[var(--success)]">
                Running
              </span>
            </div>
          </section>

          <section className="space-y-2">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              Google OAuth 2.0
            </p>
            <div className="ios-card flex items-center justify-between gap-3 px-4 py-4">
              <div className="min-w-0">
                <p className="text-[14.5px] font-semibold">Google OAuth 2.0 + PKCE</p>
                <p className="truncate text-[12px] text-[var(--text-tertiary)]">
                  {data?.google_redirect_uri || "http://localhost:3010/api/v1/auth/oauth/google/callback"}
                </p>
              </div>
              <span className={cn(
                "rounded-full px-3 py-0.5 text-[11.5px] font-semibold shrink-0",
                data?.google_oauth_configured ? "bg-[var(--success-soft)] text-[var(--success)]" : "bg-[var(--warning-soft)] text-[var(--warning)]",
              )}>
                {data?.google_oauth_configured ? "Connected" : "Add Keys"}
              </span>
            </div>
          </section>
        </div>

        {/* Right Column */}
        <div className="lg:col-span-6 space-y-5">
          <section className="space-y-2">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              Upload &amp; Storage Limits
            </p>
            <div className="ios-card p-5 space-y-4">
              <div>
                <div className="flex justify-between text-[13.5px] font-semibold">
                  <span>Max file size</span>
                  <span className="text-[var(--accent)] tabular-nums">{maxMb} MB</span>
                </div>
                <input type="range" min={10} max={200} step={10} value={maxMb} onChange={(e) => setMaxMb(Number(e.target.value))} onMouseUp={() => handleSave()} className="mt-2 w-full accent-[#007AFF]" />
              </div>
              <div>
                <div className="flex justify-between text-[13.5px] font-semibold">
                  <span>Max pages per PDF</span>
                  <span className="text-[var(--accent)] tabular-nums">{maxPages} pages</span>
                </div>
                <input type="range" min={50} max={1000} step={50} value={maxPages} onChange={(e) => setMaxPages(Number(e.target.value))} onMouseUp={() => handleSave()} className="mt-2 w-full accent-[#007AFF]" />
              </div>
              <div>
                <div className="flex justify-between text-[13.5px] font-semibold">
                  <span>Storage per user</span>
                  <span className="text-[var(--accent)] tabular-nums">{quotaMb} MB</span>
                </div>
                <input type="range" min={100} max={2000} step={50} value={quotaMb} onChange={(e) => setQuotaMb(Number(e.target.value))} onMouseUp={() => handleSave()} className="mt-2 w-full accent-[#007AFF]" />
              </div>
              <button onClick={() => handleSave()} className="ios-btn-primary rounded-full px-4 py-1.5 text-[12.5px]">
                Save Limits
              </button>
            </div>
          </section>

          <section className="space-y-2">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              Security &amp; Tenant Audit Log
            </p>
            <div className="ios-card overflow-hidden divide-y divide-[var(--separator)]">
              {(data?.audit_logs || []).slice(0, 6).map((log) => (
                <div key={log.id} className="flex items-center gap-3 px-4 py-3 text-[12.5px]">
                  <span className="w-16 shrink-0 text-[11px] text-[var(--text-tertiary)] tabular-nums">
                    {formatRelativeTime(log.created_at)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{log.action}</p>
                    {log.target && <p className="truncate text-[11px] text-[var(--text-tertiary)]">{log.target}</p>}
                  </div>
                  <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold capitalize", STATUS_BADGE[log.status] || "bg-[var(--bg-secondary)] text-[var(--text-secondary)]")}>
                    {log.status}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

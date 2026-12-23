"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { useAuth, useTheme, useToast } from "@/components/providers";
import { SegmentedControl, ToggleSwitch } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type { SessionInfo, User } from "@/lib/types";
import { formatRelativeTime, getInitials } from "@/lib/utils";

export default function SettingsPage() {
  const { user, system, setUser, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const { toast } = useToast();
  const router = useRouter();

  const [strictGrounding, setStrictGrounding] = useState(user?.preferences?.strict_grounding ?? true);
  const [inlineCitations, setInlineCitations] = useState(user?.preferences?.inline_citations ?? true);
  const [topK, setTopK] = useState(user?.preferences?.top_k ?? 6);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);

  useEffect(() => {
    if (user) {
      setStrictGrounding(user.preferences?.strict_grounding ?? true);
      setInlineCitations(user.preferences?.inline_citations ?? true);
      setTopK(user.preferences?.top_k ?? 6);
    }
    apiFetch<{ sessions: SessionInfo[] }>("/api/v1/me/sessions")
      .then((res) => setSessions(res.sessions))
      .catch(() => {});
  }, [user]);

  const savePrefs = async (patch: Record<string, unknown>) => {
    try {
      const res = await apiFetch<{ user: User }>("/api/v1/me", {
        method: "PATCH",
        body: JSON.stringify({ preferences: patch }),
      });
      setUser(res.user);
      toast("Preferences saved", "success");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const revokeSession = async (id: string) => {
    await apiFetch(`/api/v1/me/sessions/${id}`, { method: "DELETE" });
    setSessions((p) => p.filter((s) => s.id !== id));
    toast("Session revoked", "info");
  };

  const handleDeleteAccount = async () => {
    if (!confirm("Delete your account, all PDFs, vectors, and chat history permanently?")) return;
    await apiFetch("/api/v1/me", { method: "DELETE" });
    setUser(null);
    router.replace("/login");
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-7 lg:px-8 space-y-6">
      <div>
        <h1 className="text-[32px] sm:text-[36px] font-bold tracking-[-0.03em] leading-tight">
          Profile &amp; Settings
        </h1>
        <p className="mt-0.5 text-[14px] text-[var(--text-secondary)]">
          Native grouped settings, active devices, and RAG study preferences.
        </p>
      </div>

      {/* Exact Canva Deck 2 Slide 4 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column */}
        <div className="lg:col-span-6 space-y-5">
          <div className="ios-card flex items-center gap-4 p-5">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[22px] font-bold text-white shadow-[0_6px_18px_rgba(0,122,255,0.28)]">
              {user ? getInitials(user.full_name) : "U"}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[19px] font-bold tracking-tight">{user?.full_name}</p>
              <p className="truncate text-[13px] text-[var(--text-secondary)]">{user?.email}</p>
              <p className="mt-0.5 text-[11.5px] font-semibold text-[var(--accent)] capitalize">
                {user?.role === "admin" ? "Administrator · Full Access" : "Standard Workspace"}
              </p>
            </div>
            <ChevronRight className="h-4.5 w-4.5 text-[var(--text-tertiary)]" />
          </div>

          <section className="space-y-2">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              Appearance
            </p>
            <div className="ios-card p-3">
              <SegmentedControl
                className="w-full"
                layoutId="settings-theme-match"
                value={theme}
                onChange={(m) => {
                  setTheme(m);
                  savePrefs({ theme: m });
                }}
                options={[
                  { value: "light", label: "Light" },
                  { value: "dark", label: "Dark" },
                  { value: "system", label: "System" },
                ]}
              />
            </div>
          </section>

          <section className="space-y-2">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              AI &amp; RAG Study Preferences
            </p>
            <div className="ios-card overflow-hidden divide-y divide-[var(--separator)]">
              <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <p className="text-[14.5px] font-semibold">Strict Grounding</p>
                  <p className="text-[12px] text-[var(--text-tertiary)]">Answers come only from your PDFs</p>
                </div>
                <ToggleSwitch
                  checked={strictGrounding}
                  onChange={(v) => { setStrictGrounding(v); savePrefs({ strict_grounding: v }); }}
                />
              </div>

              <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <p className="text-[14.5px] font-semibold">Top-K Chunks</p>
                  <p className="text-[12px] text-[var(--text-tertiary)]">Passages retrieved per question</p>
                </div>
                <select
                  value={topK}
                  onChange={(e) => { const n = Number(e.target.value); setTopK(n); savePrefs({ top_k: n }); }}
                  className="rounded-lg bg-transparent text-[14px] font-semibold text-[var(--accent)] outline-none cursor-pointer"
                >
                  {[4, 6, 8, 10].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>

              <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <p className="text-[14.5px] font-semibold">Inline Citations</p>
                  <p className="text-[12px] text-[var(--text-tertiary)]">Show [1] markers beside each claim</p>
                </div>
                <ToggleSwitch
                  checked={inlineCitations}
                  onChange={(v) => { setInlineCitations(v); savePrefs({ inline_citations: v }); }}
                />
              </div>
            </div>
          </section>
        </div>

        {/* Right Column */}
        <div className="lg:col-span-6 space-y-5">
          <section className="space-y-2">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              Account
            </p>
            <div className="ios-card overflow-hidden divide-y divide-[var(--separator)]">
              <div className="flex items-center justify-between px-4 py-3.5">
                <div>
                  <p className="text-[14.5px] font-semibold">Google Account</p>
                  <p className="text-[12px] text-[var(--text-tertiary)]">{user?.email}</p>
                </div>
                <span className={system?.google_oauth_configured ? "rounded-full bg-[var(--success-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--success)]" : "rounded-full bg-[var(--warning-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--warning)]"}>
                  {system?.google_oauth_configured ? "Connected" : "Setup Pending"}
                </span>
              </div>
              <div className="flex items-center justify-between px-4 py-3.5 text-[14px]">
                <span className="font-semibold">Sign-in method</span>
                <span className="text-[var(--text-secondary)]">
                  {user?.auth_provider === "google" ? "Google OAuth 2.0" : "Email & Password"}
                </span>
              </div>
            </div>
          </section>

          <section className="space-y-2">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              Active Devices
            </p>
            <div className="ios-card overflow-hidden divide-y divide-[var(--separator)]">
              {sessions.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-semibold">{s.device_label}</p>
                    <p className="text-[12px] text-[var(--text-tertiary)]">
                      Active {formatRelativeTime(s.last_active_at)}
                    </p>
                  </div>
                  {s.is_current ? (
                    <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                      Current
                    </span>
                  ) : (
                    <button onClick={() => revokeSession(s.id)} className="text-[12.5px] font-semibold text-[var(--danger)] hover:underline">
                      Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          <div className="ios-card overflow-hidden divide-y divide-[var(--separator)]">
            <button
              onClick={async () => { await logout(); router.replace("/login"); }}
              className="w-full py-3.5 text-center text-[14.5px] font-semibold text-[var(--accent)] hover:bg-[var(--bg-secondary)]"
            >
              Sign Out
            </button>
            <button
              onClick={handleDeleteAccount}
              className="w-full py-3.5 text-center text-[14.5px] font-semibold text-[var(--danger)] hover:bg-[var(--danger-soft)]/50"
            >
              Delete All Data
            </button>
          </div>
          <p className="px-1 text-[11.5px] text-[var(--text-tertiary)]">
            Deleting data removes all PDFs, Q&amp;A banks, quizzes, chats, and quotas permanently.
          </p>
        </div>
      </div>
    </div>
  );
}

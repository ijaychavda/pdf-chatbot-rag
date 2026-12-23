"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Search } from "lucide-react";
import { useToast } from "@/components/providers";
import { ModalSheet } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type { AdminUserRow } from "@/lib/types";
import { cn, formatBytes, getInitials } from "@/lib/utils";

const AVATAR_BG = ["#5856D6", "#007AFF", "#FF3B30", "#34C759", "#FF9500"];

export default function AdminUsersPage() {
  const { toast } = useToast();
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [q, setQ] = useState("");
  const [filterBy, setFilterBy] = useState("all");
  const [editUser, setEditUser] = useState<AdminUserRow | null>(null);
  const [quotaMb, setQuotaMb] = useState(500);
  const [role, setRole] = useState<"user" | "admin">("user");

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ users: AdminUserRow[] }>(
        `/api/v1/admin/users?q=${encodeURIComponent(q.trim())}&filter_by=${filterBy}`,
      );
      setUsers(res.users);
    } catch (err) {
      toast((err as Error).message, "error");
    }
  }, [q, filterBy, toast]);

  useEffect(() => {
    const t = setTimeout(load, 120);
    return () => clearTimeout(t);
  }, [load]);

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editUser) return;
    await apiFetch(`/api/v1/admin/users/${editUser.id}`, {
      method: "PATCH",
      body: JSON.stringify({ role, storage_quota_mb: quotaMb }),
    });
    toast("Updated user quota & role", "success");
    setEditUser(null);
    load();
  };

  const handleToggleSuspend = async (u: AdminUserRow) => {
    const next = u.status === "suspended" ? "active" : "suspended";
    await apiFetch(`/api/v1/admin/users/${u.id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: next }),
    });
    toast(`${u.full_name} is now ${next}`, "info");
    load();
  };

  const handleRevoke = async (u: AdminUserRow) => {
    await apiFetch(`/api/v1/admin/users/${u.id}/revoke-sessions`, { method: "POST" });
    toast(`Revoked sessions for ${u.email}`, "info");
    load();
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-7 lg:px-8 space-y-5">
      <div>
        <h1 className="text-[32px] sm:text-[36px] font-bold tracking-[-0.03em] leading-tight">
          Users &amp; Quotas
        </h1>
        <p className="mt-0.5 text-[14px] text-[var(--text-secondary)]">
          Manage accounts, storage quotas per tenant, roles, and active sessions.
        </p>
      </div>

      {/* Filter Bar (EXACT Canva Deck 2 Slide 2) */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-tertiary)]" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, email or domain"
            className="ios-input rounded-full w-full py-2 pl-9 pr-3 text-[13.5px]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: "all", label: "All" },
            { id: "users", label: "Users" },
            { id: "admins", label: "Admins" },
            { id: "google", label: "Google OAuth" },
            { id: "suspended", label: "Suspended" },
          ].map((f) => (
            <button
              key={f.id}
              onClick={() => setFilterBy(f.id)}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition border",
                filterBy === f.id ? "bg-[var(--accent)] text-white border-transparent" : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--separator)]",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Clean Apple Data Table */}
      <div className="ios-card overflow-x-auto">
        <table className="w-full min-w-[780px] text-left">
          <thead>
            <tr className="border-b border-[var(--separator)] text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              <th className="px-4 py-3">User</th>
              <th className="px-3 py-3">Auth</th>
              <th className="px-3 py-3">PDFs</th>
              <th className="px-3 py-3">Storage</th>
              <th className="px-3 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--separator)] text-[13.5px]">
            {users.map((u, idx) => {
              const pct = Math.min(100, Math.round((u.storage_used_b / Math.max(1, u.storage_quota_b)) * 100));
              return (
                <tr key={u.id} className="hover:bg-[var(--bg-secondary)]/45">
                  <td className="px-4 py-3.5">
                    <div className="flex items-center gap-3">
                      <div
                        className="flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-full text-[11.5px] font-bold text-white"
                        style={{ backgroundColor: AVATAR_BG[idx % AVATAR_BG.length] }}
                      >
                        {getInitials(u.full_name)}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-semibold leading-tight">{u.full_name}</p>
                        <p className="truncate text-[11.5px] text-[var(--text-tertiary)]">{u.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3.5">
                    <span className={cn(
                      "rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                      u.auth_provider === "google" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--bg-secondary)] text-[var(--text-secondary)]",
                    )}>
                      {u.auth_provider === "google" ? "Google" : "Email"}
                    </span>
                  </td>
                  <td className="px-3 py-3.5 font-semibold tabular-nums">{u.doc_count}</td>
                  <td className="px-3 py-3.5 w-44">
                    <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-secondary)]">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${Math.max(pct, u.storage_used_b > 0 ? 4 : 0)}%`, backgroundColor: pct > 80 ? "var(--warning)" : "var(--accent)" }}
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--text-tertiary)] tabular-nums">
                      {formatBytes(u.storage_used_b)} / {formatBytes(u.storage_quota_b)}
                    </p>
                  </td>
                  <td className="px-3 py-3.5">
                    <span className={cn(
                      "rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                      u.status === "active" ? "bg-[var(--success-soft)] text-[var(--success)]" : "bg-[var(--danger-soft)] text-[var(--danger)]",
                    )}>
                      {u.status === "active" ? "Active" : "Suspended"}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 text-right whitespace-nowrap space-x-3 text-[12px] font-semibold">
                    <button
                      onClick={() => {
                        setEditUser(u);
                        setQuotaMb(Math.round(u.storage_quota_b / (1024 * 1024)));
                        setRole(u.role);
                      }}
                      className="text-[var(--accent)] hover:underline"
                    >
                      Edit Quota
                    </button>
                    <button onClick={() => handleToggleSuspend(u)} className="text-[var(--accent)] hover:underline">
                      {u.status === "suspended" ? "Activate" : "Suspend"}
                    </button>
                    <button onClick={() => handleRevoke(u)} className="text-[var(--danger)] hover:underline">
                      Revoke Sessions
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ModalSheet open={!!editUser} onClose={() => setEditUser(null)} title={`Edit ${editUser?.full_name || ""}`} maxWidth="max-w-md">
        <form onSubmit={handleSaveUser} className="space-y-4">
          <div>
            <label className="mb-1 block text-[12.5px] font-semibold text-[var(--text-secondary)]">Role</label>
            <select value={role} onChange={(e) => setRole(e.target.value as "user" | "admin")} className="ios-input w-full px-3.5 py-2.5 text-[14.5px]">
              <option value="user">User</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[12.5px] font-semibold text-[var(--text-secondary)]">
              Storage Quota: {quotaMb} MB
            </label>
            <input type="range" min={100} max={2000} step={50} value={quotaMb} onChange={(e) => setQuotaMb(Number(e.target.value))} className="w-full accent-[#007AFF]" />
          </div>
          <button type="submit" className="ios-btn-primary w-full rounded-full py-2.5 text-[14.5px]">Save Changes</button>
        </form>
      </ModalSheet>
    </div>
  );
}

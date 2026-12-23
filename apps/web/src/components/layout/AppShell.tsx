"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  Bell,
  Bookmark,
  BrainCircuit,
  Clock,
  Cpu,
  Files,
  Folder,
  HelpCircle,
  Home,
  LogOut,
  MessageSquarePlus,
  MessageSquareText,
  Moon,
  Plus,
  Search,
  Settings,
  Shield,
  Sun,
  Users,
  X,
} from "lucide-react";
import { useAuth, useTheme, useToast } from "@/components/providers";
import { BrandMark } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type { ActivityItem, Collection, ConversationSummary, PdfDocument } from "@/lib/types";
import { cn, formatRelativeTime, getInitials } from "@/lib/utils";

const USER_NAV = [
  { href: "/dashboard", label: "Home", icon: Home },
  { href: "/library", label: "Library", icon: Files },
  { href: "/chat", label: "Chat", icon: MessageSquareText },
  { href: "/qa", label: "All Q&A", icon: HelpCircle },
  { href: "/quiz", label: "Quiz", icon: BrainCircuit },
  { href: "/history", label: "History", icon: Clock },
  { href: "/saved", label: "Saved", icon: Bookmark },
  { href: "/settings", label: "Settings", icon: Settings },
];

const ADMIN_NAV = [
  { href: "/admin", label: "Overview", icon: Activity, exact: true },
  { href: "/admin/users", label: "Users & Quotas", icon: Users, exact: false },
  { href: "/admin/system", label: "RAG Engine & Audit", icon: Cpu, exact: false },
];

const MOBILE_TABS = [
  { href: "/dashboard", label: "Home", icon: Home },
  { href: "/library", label: "PDFs", icon: Files },
  { href: "/chat", label: "Chat", icon: MessageSquareText },
  { href: "/quiz", label: "Quiz", icon: BrainCircuit },
  { href: "/history", label: "History", icon: Clock },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();
  const { resolvedTheme, setTheme } = useTheme();
  const { toast } = useToast();

  const [collections, setCollections] = useState<Collection[]>([]);
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [showNotif, setShowNotif] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [cmdDocs, setCmdDocs] = useState<PdfDocument[]>([]);
  const [cmdChats, setCmdChats] = useState<ConversationSummary[]>([]);

  const unreadCount = useMemo(() => activities.filter((a) => !a.is_read).length, [activities]);
  const isAdmin = user?.role === "admin";
  const inAdminArea = pathname.startsWith("/admin");

  useEffect(() => {
    let mounted = true;
    const loadShellData = async () => {
      try {
        const dash = await apiFetch<{
          collections: Collection[];
          activities: ActivityItem[];
        }>("/api/v1/dashboard/summary");
        if (!mounted) return;
        setCollections(dash.collections);
        setActivities(dash.activities);
      } catch {
        // ignore if unauthorized
      }
    };
    if (user) loadShellData();
    return () => {
      mounted = false;
    };
  }, [user, pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      } else if (e.key === "Escape") {
        setCmdOpen(false);
        setShowNotif(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!cmdOpen) return;
    let cancelled = false;
    const load = async () => {
      try {
        const [dRes, cRes] = await Promise.all([
          apiFetch<{ documents: PdfDocument[] }>(`/api/v1/documents?q=${encodeURIComponent(cmdQuery)}`),
          apiFetch<{ conversations: ConversationSummary[] }>(`/api/v1/conversations?q=${encodeURIComponent(cmdQuery)}`),
        ]);
        if (!cancelled) {
          setCmdDocs(dRes.documents.slice(0, 4));
          setCmdChats(cRes.conversations.slice(0, 4));
        }
      } catch {
        // ignore
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [cmdOpen, cmdQuery]);

  const handleMarkAllRead = async () => {
    try {
      await apiFetch("/api/v1/activities/read-all", { method: "POST" });
      setActivities((prev) => prev.map((a) => ({ ...a, is_read: true })));
    } catch {
      // ignore
    }
  };

  const handleLogout = async () => {
    await logout();
    toast("Signed out", "info");
    router.replace("/login");
  };

  const handleQuickNewChat = async () => {
    try {
      const res = await apiFetch<{ conversation: { id: string } }>("/api/v1/conversations", {
        method: "POST",
        body: JSON.stringify({ scope_mode: "all", document_ids: [] }),
      });
      setCmdOpen(false);
      router.push(`/chat/${res.conversation.id}`);
    } catch (err) {
      toast((err as Error).message || "Could not create chat", "error");
    }
  };

  const isChatRoom = /^\/chat\/[^/]+/.test(pathname);

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Apple Translucent Sidebar (matches Canva Deck 1 Slide 3 & Deck 2 Slide 1) */}
      <aside className="hidden lg:flex w-[244px] shrink-0 flex-col border-r border-[var(--separator)] ios-glass px-3 py-4">
        {/* Subtle macOS window dots accent */}
        <div className="mb-3 flex items-center justify-between px-2">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]" />
          </div>
          {isAdmin && (
            <Link
              href={inAdminArea ? "/dashboard" : "/admin"}
              className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white transition"
            >
              {inAdminArea ? "User View" : "Admin"}
            </Link>
          )}
        </div>

        <Link href="/dashboard" className="flex items-center gap-2.5 px-2 py-1">
          <BrandMark size={32} />
          <div className="min-w-0">
            <p className="truncate text-[14.5px] font-bold tracking-tight leading-tight">PDF Chatbot</p>
            <p className="text-[10.5px] font-medium text-[var(--text-tertiary)]">
              {inAdminArea ? "Admin Console" : "Apple HIG · RAG"}
            </p>
          </div>
        </Link>

        <button
          onClick={() => setCmdOpen(true)}
          className="mt-3.5 flex w-full items-center gap-2 rounded-[11px] bg-[var(--bg-secondary)] px-2.5 py-1.5 text-[12.5px] text-[var(--text-tertiary)] border border-[var(--separator)] hover:text-[var(--text-secondary)] transition"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="flex-1 text-left">Search...</span>
          <kbd className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-semibold border border-[var(--separator)]">
            ⌘K
          </kbd>
        </button>

        <nav className="mt-4 flex-1 overflow-y-auto space-y-0.5">
          {!inAdminArea ? (
            <>
              {USER_NAV.map((item) => {
                const Icon = item.icon;
                const active =
                  item.href === "/dashboard"
                    ? pathname === "/dashboard"
                    : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      "flex items-center gap-2.5 rounded-[11px] px-2.5 py-2 text-[13.5px] font-medium transition-colors",
                      active
                        ? "bg-[var(--accent)] text-white shadow-[0_3px_10px_rgba(0,122,255,0.25)] font-semibold"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]",
                    )}
                  >
                    <Icon className="h-[16px] w-[16px] stroke-[2.1]" />
                    {item.label}
                  </Link>
                );
              })}

              {collections.length > 0 && (
                <div className="pt-4">
                  <div className="flex items-center justify-between px-2.5 pb-1">
                    <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                      Collections
                    </p>
                    <Link href="/library?newCollection=1" className="text-[var(--text-tertiary)] hover:text-[var(--accent)]" title="New collection">
                      <Plus className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                  {collections.map((c) => (
                    <Link
                      key={c.id}
                      href={`/library?collection=${c.id}`}
                      className="flex items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)] transition"
                    >
                      <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                      <span className="flex-1 truncate">{c.name}</span>
                      <span className="tabular-nums text-[11px] text-[var(--text-tertiary)]">{c.doc_count}</span>
                    </Link>
                  ))}
                </div>
              )}

              {isAdmin && (
                <div className="pt-4">
                  <p className="px-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                    Admin Console
                  </p>
                  <Link
                    href="/admin"
                    className="flex items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <Shield className="h-4 w-4 text-[var(--indigo)]" />
                    Open Admin Panel
                  </Link>
                </div>
              )}
            </>
          ) : (
            <>
              <p className="px-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                Admin Console
              </p>
              {ADMIN_NAV.map((item) => {
                const Icon = item.icon;
                const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      "flex items-center gap-2.5 rounded-[11px] px-2.5 py-2 text-[13.5px] font-medium transition-colors",
                      active
                        ? "bg-[var(--accent)] text-white shadow-[0_3px_10px_rgba(0,122,255,0.25)] font-semibold"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]",
                    )}
                  >
                    <Icon className="h-[16px] w-[16px] stroke-[2.1]" />
                    {item.label}
                  </Link>
                );
              })}

              <div className="pt-5">
                <p className="px-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                  Switch App
                </p>
                <Link
                  href="/dashboard"
                  className="flex items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]"
                >
                  <Home className="h-4 w-4" />
                  Back to User App
                </Link>
              </div>
            </>
          )}
        </nav>

        <div className="mt-2.5 space-y-1.5 border-t border-[var(--separator)] pt-2.5">
          <div className="flex items-center justify-between px-1">
            <button
              onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
              className="flex items-center gap-1.5 rounded-[10px] px-2 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]"
              aria-label="Toggle theme"
            >
              {resolvedTheme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              {resolvedTheme === "dark" ? "Light" : "Dark"}
            </button>
            <button
              onClick={() => setShowNotif((v) => !v)}
              className="relative flex h-8 w-8 items-center justify-center rounded-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]"
              title="Activity"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[var(--danger)] ring-2 ring-[var(--bg-surface)]" />
              )}
            </button>
          </div>

          {user && (
            <div className="flex items-center gap-2.5 rounded-[13px] bg-[var(--bg-secondary)]/85 px-2.5 py-2">
              {user.avatar_url ? (
                <img src={user.avatar_url} alt={user.full_name} className="h-8 w-8 rounded-full object-cover" />
              ) : (
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#007AFF] to-[#5856D6] text-[11.5px] font-bold text-white">
                  {getInitials(user.full_name)}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] font-semibold leading-tight">{user.full_name}</p>
                <p className="truncate text-[10.5px] text-[var(--text-tertiary)]">{user.email}</p>
              </div>
              <button
                onClick={handleLogout}
                className="rounded-lg p-1 text-[var(--text-tertiary)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="relative flex flex-1 flex-col min-w-0 overflow-hidden">
        {!isChatRoom && (
          <header className="flex lg:hidden items-center justify-between gap-3 border-b border-[var(--separator)] ios-glass px-4 py-2.5 shrink-0 z-20">
            <Link href="/dashboard" className="flex items-center gap-2">
              <BrandMark size={28} />
              <span className="text-[15px] font-bold tracking-tight">PDF Chatbot</span>
            </Link>
            <div className="flex items-center gap-1.5">
              {isAdmin && (
                <Link
                  href={inAdminArea ? "/dashboard" : "/admin"}
                  className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)]"
                >
                  {inAdminArea ? "App" : "Admin"}
                </Link>
              )}
              <button
                onClick={() => setCmdOpen(true)}
                className="flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--bg-secondary)] text-[var(--text-secondary)]"
                aria-label="Search"
              >
                <Search className="h-4 w-4" />
              </button>
              <Link
                href="/settings"
                className="flex h-8.5 w-8.5 items-center justify-center rounded-full bg-gradient-to-br from-[#007AFF] to-[#5856D6] text-[11px] font-bold text-white"
                aria-label="Settings"
              >
                {user ? getInitials(user.full_name) : "U"}
              </Link>
            </div>
          </header>
        )}

        <main className={cn("flex-1 min-h-0", isChatRoom ? "overflow-hidden" : "overflow-y-auto pb-24 lg:pb-8")}>
          {children}
        </main>

        {/* Mobile iOS 5-Tab Bottom Bar (matches Canva Deck 2 Slide 5: Home, PDFs, Chat, Quiz, History) */}
        <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 border-t border-[var(--separator)] ios-glass safe-bottom">
          <div className="grid grid-cols-5 px-2 pt-1.5 pb-1">
            {MOBILE_TABS.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === "/dashboard"
                  ? pathname === "/dashboard"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[10.5px] font-medium transition-colors min-h-[44px]",
                    active ? "text-[var(--accent)]" : "text-[var(--text-tertiary)]",
                  )}
                >
                  <Icon className={cn("h-5 w-5", active ? "stroke-[2.4]" : "stroke-[1.9]")} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      </div>

      {/* Activity Popover */}
      <AnimatePresence>
        {showNotif && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setShowNotif(false)} />
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.96 }}
              transition={{ type: "spring", stiffness: 420, damping: 32 }}
              className="fixed bottom-16 left-4 z-50 w-[320px] ios-glass-strong rounded-[22px] overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-[var(--separator)] px-4 py-3">
                <span className="text-[14px] font-semibold">Activity</span>
                {unreadCount > 0 && (
                  <button onClick={handleMarkAllRead} className="text-[12px] font-medium text-[var(--accent)]">
                    Mark all read
                  </button>
                )}
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-[var(--separator)]">
                {activities.length === 0 ? (
                  <p className="px-4 py-6 text-center text-[13px] text-[var(--text-tertiary)]">No activity yet.</p>
                ) : (
                  activities.map((a) => (
                    <div key={a.id} className="px-4 py-3 text-[13px]">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-medium leading-snug">{a.title}</p>
                        <span className="shrink-0 text-[11px] text-[var(--text-tertiary)]">
                          {formatRelativeTime(a.created_at)}
                        </span>
                      </div>
                      {a.detail && <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{a.detail}</p>}
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Command Palette (Cmd+K) */}
      <AnimatePresence>
        {cmdOpen && (
          <div className="fixed inset-0 z-[70] flex items-start justify-center pt-[12vh] px-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setCmdOpen(false)}
              className="absolute inset-0 bg-black/35 backdrop-blur-[4px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: -12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: -8 }}
              transition={{ type: "spring", stiffness: 420, damping: 32 }}
              className="relative z-10 w-full max-w-xl ios-glass-strong rounded-[24px] overflow-hidden"
            >
              <div className="flex items-center gap-3 border-b border-[var(--separator)] px-4 py-3.5">
                <Search className="h-4.5 w-4.5 text-[var(--text-tertiary)]" />
                <input
                  autoFocus
                  value={cmdQuery}
                  onChange={(e) => setCmdQuery(e.target.value)}
                  placeholder="Jump to PDF, Q&A bank, quiz, chat, or admin..."
                  className="flex-1 bg-transparent text-[15px] outline-none placeholder:text-[var(--text-tertiary)]"
                />
                <button onClick={() => setCmdOpen(false)} className="rounded-full p-1 text-[var(--text-tertiary)] hover:bg-[var(--bg-secondary)]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="max-h-[60vh] overflow-y-auto p-2 space-y-2">
                <div className="px-2 pt-1 space-y-0.5">
                  <p className="px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                    Quick Actions
                  </p>
                  <button
                    onClick={handleQuickNewChat}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] font-medium hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                  >
                    <MessageSquarePlus className="h-4 w-4" />
                    New Chat across all PDFs
                  </button>
                  <button
                    onClick={() => { setCmdOpen(false); router.push("/qa"); }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] font-medium hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                  >
                    <HelpCircle className="h-4 w-4" />
                    Extract All Q&amp;As from PDF
                  </button>
                  <button
                    onClick={() => { setCmdOpen(false); router.push("/quiz"); }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] font-medium hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                  >
                    <BrainCircuit className="h-4 w-4" />
                    Create Interactive Quiz
                  </button>
                  {isAdmin && (
                    <button
                      onClick={() => { setCmdOpen(false); router.push("/admin"); }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] font-medium hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                    >
                      <Folder className="h-4 w-4" />
                      Open Admin Console
                    </button>
                  )}
                </div>

                {cmdDocs.length > 0 && (
                  <div className="px-2">
                    <p className="px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">PDFs</p>
                    {cmdDocs.map((d) => (
                      <button
                        key={d.id}
                        onClick={async () => {
                          setCmdOpen(false);
                          const res = await apiFetch<{ conversation: { id: string } }>("/api/v1/conversations", {
                            method: "POST",
                            body: JSON.stringify({ scope_mode: "selected", document_ids: [d.id], title: d.title }),
                          });
                          router.push(`/chat/${res.conversation.id}`);
                        }}
                        className="flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-left text-[13.5px] hover:bg-[var(--bg-secondary)]"
                      >
                        <span className="truncate font-medium">{d.title}</span>
                        <span className="text-[11.5px] text-[var(--text-tertiary)]">{d.page_count}p</span>
                      </button>
                    ))}
                  </div>
                )}

                {cmdChats.length > 0 && (
                  <div className="px-2 pb-2">
                    <p className="px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">Chats</p>
                    {cmdChats.map((c) => (
                      <button
                        key={c.id}
                        onClick={() => { setCmdOpen(false); router.push(`/chat/${c.id}`); }}
                        className="flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-left text-[13.5px] hover:bg-[var(--bg-secondary)]"
                      >
                        <span className="truncate font-medium">{c.title}</span>
                        <span className="text-[11.5px] text-[var(--text-tertiary)]">{formatRelativeTime(c.last_msg_at)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

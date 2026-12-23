"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useAuth, useToast } from "@/components/providers";
import { BrandMark } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type { User } from "@/lib/types";

export default function SignupPage() {
  const router = useRouter();
  const { setUser, refreshUser } = useAuth();
  const { toast } = useToast();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const strength = useMemo(() => {
    let score = 0;
    if (password.length >= 8) score++;
    if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++;
    if (/\d/.test(password)) score++;
    if (/[^A-Za-z0-9]/.test(password)) score++;
    return score;
  }, [password]);

  const strengthLabel = ["Too short", "Weak", "Fair", "Good", "Strong"][strength];
  const strengthColor = ["#8E8E93", "#FF3B30", "#FF9500", "#007AFF", "#34C759"][strength];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: User }>("/api/v1/auth/register", {
        method: "POST",
        body: JSON.stringify({ full_name: fullName, email, password, remember: true }),
      });
      setUser(res.user);
      await refreshUser();
      toast("Account created!", "success");
      router.replace("/dashboard");
    } catch (err) {
      setError((err as Error).message || "Registration failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center auth-ambient px-4 py-10">
      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 360, damping: 32 }}
        className="w-full max-w-[420px] ios-glass-strong rounded-[28px] p-7 sm:p-8"
      >
        <div className="flex flex-col items-center text-center">
          <BrandMark size={50} />
          <h1 className="mt-4 text-[25px] font-bold tracking-tight">Create Account</h1>
          <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
            Start chatting with your own private PDF library.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-3.5">
          <div>
            <label className="mb-1.5 block text-[12.5px] font-semibold text-[var(--text-secondary)]">
              Full Name
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Alex Rivera"
              className="ios-input w-full px-3.5 py-2.5 text-[15px]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[12.5px] font-semibold text-[var(--text-secondary)]">
              Email
            </label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="ios-input w-full px-3.5 py-2.5 text-[15px]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[12.5px] font-semibold text-[var(--text-secondary)]">
              Password
            </label>
            <div className="relative">
              <input
                type={showPw ? "text" : "password"}
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="ios-input w-full px-3.5 py-2.5 pr-11 text-[15px]"
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[var(--text-tertiary)]"
                aria-label="Toggle password"
              >
                {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {password.length > 0 && (
              <div className="mt-2">
                <div className="flex gap-1">
                  {[1, 2, 3, 4].map((step) => (
                    <div
                      key={step}
                      className="h-1 flex-1 rounded-full transition-colors"
                      style={{
                        backgroundColor: strength >= step ? strengthColor : "var(--separator)",
                      }}
                    />
                  ))}
                </div>
                <p className="mt-1 text-[11.5px] font-medium" style={{ color: strengthColor }}>
                  {strengthLabel}
                </p>
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-xl bg-[var(--danger-soft)] px-3.5 py-2.5 text-[13px] font-medium text-[var(--danger)]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="ios-btn-primary mt-2 flex w-full items-center justify-center gap-2 px-4 py-3 text-[15px] shadow-[0_6px_18px_rgba(0,122,255,0.28)]"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            Create Account
          </button>
        </form>

        <p className="mt-6 text-center text-[13.5px] text-[var(--text-secondary)]">
          Already have an account?{" "}
          <Link href="/login" className="font-semibold text-[var(--accent)] hover:underline">
            Sign In
          </Link>
        </p>
      </motion.div>
    </div>
  );
}

"use client";

import React, { useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowLeft, CheckCircle2, Loader2 } from "lucide-react";
import { BrandMark } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [step, setStep] = useState<"request" | "reset" | "done">("request");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ message: string; dev_reset_token?: string }>(
        "/api/v1/auth/forgot-password",
        { method: "POST", body: JSON.stringify({ email }) },
      );
      setMessage(res.message);
      if (res.dev_reset_token) {
        setToken(res.dev_reset_token);
        setStep("reset");
      } else {
        setStep("reset");
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await apiFetch("/api/v1/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token, new_password: newPassword }),
      });
      setStep("done");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center auth-ambient px-4 py-10">
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-[420px] ios-glass-strong rounded-[28px] p-7 sm:p-8"
      >
        <Link href="/login" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--accent)] hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Sign In
        </Link>

        <div className="mt-4 flex flex-col items-center text-center">
          <BrandMark size={46} />
          <h1 className="mt-3 text-[23px] font-bold tracking-tight">Reset Password</h1>
        </div>

        {step === "request" && (
          <form onSubmit={handleRequest} className="mt-6 space-y-4">
            <p className="text-center text-[13.5px] text-[var(--text-secondary)]">
              Enter your email to generate a secure password reset token.
            </p>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="ios-input w-full px-3.5 py-2.5 text-[15px]"
            />
            {error && <p className="text-[13px] text-[var(--danger)]">{error}</p>}
            <button type="submit" disabled={loading} className="ios-btn-primary flex w-full items-center justify-center gap-2 py-3 text-[15px]">
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              Continue
            </button>
          </form>
        )}

        {step === "reset" && (
          <form onSubmit={handleReset} className="mt-6 space-y-3.5">
            {message && (
              <div className="rounded-xl bg-[var(--accent-soft)] px-3.5 py-2.5 text-[12.5px] text-[var(--accent)]">
                {message}
              </div>
            )}
            <input
              type="text"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Reset token"
              className="ios-input w-full px-3.5 py-2.5 text-[13.5px] font-mono"
            />
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (8+ characters)"
              className="ios-input w-full px-3.5 py-2.5 text-[15px]"
            />
            {error && <p className="text-[13px] text-[var(--danger)]">{error}</p>}
            <button type="submit" disabled={loading} className="ios-btn-primary flex w-full items-center justify-center gap-2 py-3 text-[15px]">
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              Update Password
            </button>
          </form>
        )}

        {step === "done" && (
          <div className="mt-6 text-center space-y-4">
            <CheckCircle2 className="mx-auto h-12 w-12 text-[var(--success)]" />
            <p className="text-[14px] text-[var(--text-secondary)]">
              Your password has been updated. Sign in with your new password.
            </p>
            <Link href="/login" className="ios-btn-primary block w-full py-3 text-[15px]">
              Go to Sign In
            </Link>
          </div>
        )}
      </motion.div>
    </div>
  );
}

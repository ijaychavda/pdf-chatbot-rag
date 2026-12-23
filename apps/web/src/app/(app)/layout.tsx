"use client";

import React, { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/providers";
import { AppShell } from "@/components/layout/AppShell";
import { BrandMark } from "@/components/ui/primitives";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login");
    }
  }, [user, loading, router]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)]">
        <div className="flex flex-col items-center gap-3">
          <BrandMark size={46} />
          <p className="text-[13.5px] font-medium text-[var(--text-secondary)]">Loading workspace...</p>
        </div>
      </div>
    );
  }

  return <AppShell>{children}</AppShell>;
}

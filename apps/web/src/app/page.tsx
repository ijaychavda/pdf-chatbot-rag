"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/providers";
import { BrandMark } from "@/components/ui/primitives";

export default function HomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading) {
      router.replace(user ? "/dashboard" : "/login");
    }
  }, [user, loading, router]);

  return (
    <div className="flex min-h-screen items-center justify-center auth-ambient">
      <div className="flex flex-col items-center gap-3">
        <BrandMark size={52} />
        <p className="text-[14px] font-medium text-[var(--text-secondary)]">Loading workspace...</p>
      </div>
    </div>
  );
}

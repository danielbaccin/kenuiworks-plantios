"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    let active = true;
    fetch("/api/backend/auth/me", { cache: "no-store" })
      .then((response) => {
        if (!active) return;
        router.replace(response.ok ? "/dashboard" : "/login");
      })
      .catch(() => {
        if (active) router.replace("/login");
      });
    return () => { active = false; };
  }, [router]);

  return <main className="loading-screen"><span className="brand-mark">K</span><p>Preparando seu espaço de plantio...</p></main>;
}

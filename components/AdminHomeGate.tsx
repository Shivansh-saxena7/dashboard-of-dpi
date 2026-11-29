"use client";
// Which Admin Home to show when admin_home_mode allows it (2026-11-29): v3 ("control room"). Flag off / missing /
// unknown / failed / slow = the old dashboard (app/admin/page.tsx, unchanged rule). Preview / local only (never the
// live domain): ?home=a1 shows the previous Admin Home and ?home=v3 the new one, remembered for the tab.
import { useEffect, useState } from "react";
import AdminHomeA1 from "@/components/AdminHomeA1";
import AdminHomeV3 from "@/components/AdminHomeV3";
import { ADMIN_HOME_VARIANT_KEY, adminHomeVariantFromUrl } from "@/lib/adminHomeV3";

export default function AdminHomeGate({ employeeId }: { employeeId: string }) {
  // Decided once on the first effect (one frame), so the two Homes never mount one after the other.
  const [variant, setVariant] = useState<"v3" | "a1" | null>(null);
  useEffect(() => {
    let remembered: string | null = null;
    try {
      remembered = sessionStorage.getItem(ADMIN_HOME_VARIANT_KEY);
    } catch {
      // private mode
    }
    const v = adminHomeVariantFromUrl(window.location.search, window.location.hostname, remembered);
    if (v !== "v3" || remembered) {
      try {
        sessionStorage.setItem(ADMIN_HOME_VARIANT_KEY, v);
      } catch {
        // ignore
      }
    }
    setVariant(v);
  }, []);
  if (variant === null) return null;
  return variant === "a1" ? <AdminHomeA1 employeeId={employeeId} /> : <AdminHomeV3 employeeId={employeeId} />;
}

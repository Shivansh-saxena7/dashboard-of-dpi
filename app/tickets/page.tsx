"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { getCurrentUser } from "@/lib/currentUser";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import EmployeeTabBar from "@/components/EmployeeTabBar";
import TicketsView from "@/components/TicketsView";

// Tickets' own top-level route — mirrors app/data/page.tsx exactly
// (same inline auth-check block; no shared employee layout exists yet
// for just a few pages). Unlike /leads, /data, /leaderboard, there is
// NO department redirect here — Tickets is deliberately universal
// (every department can raise one), the one employee-facing module
// that isn't Sales-gated.
export default function TicketsPage() {

  const router = useRouter();

  const [employee, setEmployee] = useState<any>(null);
  const [authChecked, setAuthChecked] = useState(false);

  useEffect(() => {
    async function getLoggedInEmployee() {

      const user = await getCurrentUser();

      if (!user) {
        router.replace("/login");
        return;
      }

      const { data, error } = await supabase
        .from("employees")
        .select("*")
        .eq("auth_user_id", user.id)
        .single();

      if (error || !data) {
        console.error("Employee not found");
        return;
      }

      if (!data.is_active) {
        await supabase.auth.signOut();
        router.replace("/login");
        return;
      }

      if (data.role === "admin") {
        router.replace("/admin");
        return;
      }

      setEmployee(data);
      setAuthChecked(true);
    }

    getLoggedInEmployee();
  }, []);

  if (!authChecked) {
    return <div className="min-h-screen bg-transparent" />;
  }

  return (
    <main className="min-h-screen supports-[height:100dvh]:min-h-dvh bg-transparent flex flex-col">
      <Header />
      <EmployeeTabBar role={employee?.role} department={employee?.department} />
      <div className="px-4 mt-4">
        <TicketsView myEmployeeId={employee?.id ?? null} />
      </div>
      <Footer />
    </main>
  );
}

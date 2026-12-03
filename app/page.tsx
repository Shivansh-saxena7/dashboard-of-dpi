"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { getCurrentUser } from "@/lib/currentUser";
import Footer from "@/components/Footer";

import Header from "@/components/Header";
import StartShiftCard from "@/components/StartShiftCard";
import EmployeeTabBar from "@/components/EmployeeTabBar";
import PostsTrackingView from "@/components/PostsTrackingView";
import ResumeCallStrip from "@/components/ResumeCallStrip";
import { takeColdStartResume } from "@/lib/activeCall";
import { rememberEmployeeId } from "@/lib/clientIdentity";
import EmployeeHomeGate from "@/components/EmployeeHomeGate";
import { useEmployeeHomeMode } from "@/lib/useEmployeeHomeMode";

export default function Page() {

const router = useRouter();

const [employee,setEmployee]=useState<any>(null);
const [authChecked,setAuthChecked]=useState(false);
// Employee Home Phase 1 (2026-11-18): the old Home renders at once; the flag is read in the background
// (lib/useEmployeeHomeMode.ts) and the new Home replaces the social posts card only when the flag is on.
const newHome = useEmployeeHomeMode(employee?.id);
// E4 (2026-11-19): the new Home is a lead-work screen, so only for Sales - the same isNonSales rule as Start Shift and
// EmployeeTabBar (department set and not "sales"). Marketing, Accounts, HR, Other keep the old Home, flag or not.
const showNewHome = newHome && !(employee?.department && employee.department !== "sales");


// ✅ AUTH CHECK
useEffect(()=>{

async function getLoggedInEmployee(){

const user = await getCurrentUser();

if(!user){

router.replace("/login");
return;

}

const {data,error}=await supabase

.from("employees")

.select("*")

.eq("auth_user_id",user.id)

.single();

if(error || !data){

console.error("Employee not found");
return;

}
if (!data.is_active) {

  await supabase.auth.signOut();

  router.replace("/login");

  return;

}

if (data.role === "admin" || data.role === "super_admin") {

  router.replace("/admin");

  return;

}

if (data.role === "sales_coordinator") {

  router.replace("/coordinator");

  return;

}

if (data.role === "hr") {

  router.replace("/hr/attendance");

  return;

}

if (data.role === "payroll") {

  router.replace("/payroll");

  return;

}

// Call-return (2026-11-13): an app started again during a call goes straight back to that lead (lib/activeCall.ts).
rememberEmployeeId(data.id);
const resumePath = takeColdStartResume(data.id);
if (resumePath) {

  router.replace(resumePath);

  return;

}

setEmployee(data);

setAuthChecked(true);

}

getLoggedInEmployee();

},[]);


if(!authChecked){
  return (
    <div className="min-h-screen bg-transparent" />
  );
}

return(

<main className="
min-h-screen supports-[height:100dvh]:min-h-dvh
bg-transparent
flex
flex-col
">

<Header />

<EmployeeTabBar role={employee?.role} department={employee?.department} />

<ResumeCallStrip employeeId={employee?.id} />

{/* GPS shift-start is a Sales/field concern -- same isNonSales rule
    EmployeeTabBar already uses (department set and not "sales"), so
    pre-existing employees with no department value set keep seeing
    Start Shift exactly as before, and it's hidden for every non-Sales
    department (Marketing, Other, Accounts, HR) consistently. */}
{/* Home v3 (2026-11-29): with the new Home on, EmployeeHomeGate renders the shift block itself (the same compact card
    for the previous Home, the hero status for v3), so it is not repeated here. */}
{employee?.id && !(employee?.department && employee.department !== "sales") && !showNewHome && (
  <StartShiftCard employeeId={employee.id} compactWhenIdle={showNewHome} />
)}

{showNewHome && employee?.id ? (
  <EmployeeHomeGate employeeId={employee.id} employeeName={employee?.name} role={employee?.role} teamId={employee?.team_id} />
) : (
  <PostsTrackingView employeeId={employee?.id} employeeName={employee?.name} />
)}

<Footer />
{/* Room for the new Home sticky "Start with next lead" button. */}
{showNewHome && <div aria-hidden className="h-24" />}
</main>

);

}

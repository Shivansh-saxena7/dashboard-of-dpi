"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { supabase } from "@/lib/supabase";
import { authedFetch } from "@/lib/authedFetch";
import toast, { Toast } from "react-hot-toast";

import PageHeader from "@/components/PageHeader";
import ScrollHintRow from "@/components/ScrollHintRow";
import CallQualitySettingsCard from "@/components/CallQualitySettingsCard";
const SETTINGS_SECTIONS = [{"id":"credentials","label":"Login"},{"id":"admins","label":"Admins"},{"id":"geofence","label":"Geofence"},{"id":"sla","label":"Lead SLA"},{"id":"shift","label":"Shift"},{"id":"report","label":"Work Report"},{"id":"quality","label":"Call Quality"}] as const;

export default function SettingsPage() {
  const [employees, setEmployees] = useState<any[]>([]);

  const [selectedEmployee, setSelectedEmployee] = useState("");

  const [email, setEmail] = useState("");

  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [mobileSection, setMobileSection] = useState("credentials");

  // ✅ Multi Admin section state
  const [selectedAdminEmployee, setSelectedAdminEmployee] = useState("");
  const [adminActionLoading, setAdminActionLoading] = useState<"make" | "remove" | null>(null);

  // ✅ Geofence settings state (V2 — Attendance / Shift Gate)
  const [geoLat, setGeoLat] = useState("");
  const [geoLng, setGeoLng] = useState("");
  const [geoRadius, setGeoRadius] = useState("");
  const [geoLoading, setGeoLoading] = useState(false);
  const [locating, setLocating] = useState(false);

  // ✅ Lead SLA working-hours state (V2 — working-hours-aware 2h
  // first-contact timer). Deliberately its own dedicated
  // lead_engine_settings columns, not the attendance-shift ones
  // above — those are a different concern with a different owner.
  const [slaOfficeStart, setSlaOfficeStart] = useState("");
  const [slaOfficeEnd, setSlaOfficeEnd] = useState("");
  const [slaWeeklyOffDay, setSlaWeeklyOffDay] = useState("1");
  const [slaFirstContactMinutes, setSlaFirstContactMinutes] = useState("120");
  const [slaHoursLoading, setSlaHoursLoading] = useState(false);

  const WEEKDAY_OPTIONS = [
    { value: "0", label: "Sunday" },
    { value: "1", label: "Monday" },
    { value: "2", label: "Tuesday" },
    { value: "3", label: "Wednesday" },
    { value: "4", label: "Thursday" },
    { value: "5", label: "Friday" },
    { value: "6", label: "Saturday" }
  ];

  // ✅ Shift Timing state (Attendance start/end-shift window gates —
  // start-shift/end-shift Edge Functions). Only the 6 lead_engine_
  // settings columns actual code reads are exposed here — 2 more
  // (shift_day_end_time, start_shift_grace_minutes) exist as columns
  // but no consuming code reads them yet, so they're deliberately
  // left out of this form rather than shown as if they did something.
  const [firstHalfStart, setFirstHalfStart] = useState("");
  const [firstHalfWindowEnd, setFirstHalfWindowEnd] = useState("");
  const [halfDayBoundary, setHalfDayBoundary] = useState("");
  const [secondHalfWindowEnd, setSecondHalfWindowEnd] = useState("");
  const [firstHalfMinEnd, setFirstHalfMinEnd] = useState("");
  const [secondHalfMinEnd, setSecondHalfMinEnd] = useState("");
  const [shiftTimingLoading, setShiftTimingLoading] = useState(false);

  // ✅ Work Report — WhatsApp group reminder (Point 4, 2026-08-19).
  // Purely a descriptive on-screen label ("Post this in: <label>"),
  // NOT a real link target — WhatsApp has no way to pre-target a
  // specific group via URL, see WorkReportView.tsx's own comment.
  const [workReportGroupLabel, setWorkReportGroupLabel] = useState("");
  const [workReportLoading, setWorkReportLoading] = useState(false);

  useEffect(() => {
    loadEmployees();
  }, []);

  useEffect(() => {
    loadGeofenceSettings();
    loadSlaOfficeHours();
    loadShiftTiming();
    loadWorkReportSettings();
  }, []);

  async function loadGeofenceSettings() {
    const { data } = await supabase
      .from("lead_engine_settings")
      .select("office_lat, office_lng, geofence_radius_meters")
      .eq("id", 1)
      .single();

    if (data) {
      setGeoLat(data.office_lat !== null ? String(data.office_lat) : "");
      setGeoLng(data.office_lng !== null ? String(data.office_lng) : "");
      setGeoRadius(String(data.geofence_radius_meters ?? 35));
    }
  }

  async function loadSlaOfficeHours() {
    const { data } = await supabase
      .from("lead_engine_settings")
      .select("sla_office_start_time, sla_office_end_time, sla_weekly_off_day, sla_first_contact_minutes")
      .eq("id", 1)
      .single();

    if (data) {
      // Postgres `time` comes back as "HH:MM:SS" — <input type="time">
      // wants "HH:MM".
      setSlaOfficeStart((data.sla_office_start_time || "").slice(0, 5));
      setSlaOfficeEnd((data.sla_office_end_time || "").slice(0, 5));
      setSlaWeeklyOffDay(String(data.sla_weekly_off_day ?? 1));
      setSlaFirstContactMinutes(String(data.sla_first_contact_minutes ?? 120));
    }
  }

  async function saveSlaOfficeHours() {
    if (!slaOfficeStart || !slaOfficeEnd) {
      toast.error("Enter both office start and end times.");
      return;
    }

    const firstContactMinutes = parseInt(slaFirstContactMinutes, 10);
    if (!Number.isInteger(firstContactMinutes) || firstContactMinutes <= 0) {
      toast.error("First-contact SLA must be a whole number of minutes greater than 0.");
      return;
    }

    setSlaHoursLoading(true);

    try {
      const res = await authedFetch("/api/admin/update-sla-office-hours", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          sla_office_start_time: slaOfficeStart,
          sla_office_end_time: slaOfficeEnd,
          sla_weekly_off_day: parseInt(slaWeeklyOffDay, 10),
          sla_first_contact_minutes: firstContactMinutes
        })
      });

      const result = await res.json();

      if (!res.ok) {
        toast.error(result.error || "Failed to update SLA office-hours.");
        return;
      }

      toast.success("SLA office-hours updated successfully");
    } catch (err) {
      console.log(err);
      toast.error("Something went wrong.");
    } finally {
      setSlaHoursLoading(false);
    }
  }

  async function loadShiftTiming() {
    const { data } = await supabase
      .from("lead_engine_settings")
      .select(
        "first_half_start_time, first_half_start_window_end, half_day_boundary_time, second_half_start_window_end, first_half_min_end_time, second_half_min_end_time"
      )
      .eq("id", 1)
      .single();

    if (data) {
      setFirstHalfStart((data.first_half_start_time || "").slice(0, 5));
      setFirstHalfWindowEnd((data.first_half_start_window_end || "").slice(0, 5));
      setHalfDayBoundary((data.half_day_boundary_time || "").slice(0, 5));
      setSecondHalfWindowEnd((data.second_half_start_window_end || "").slice(0, 5));
      setFirstHalfMinEnd((data.first_half_min_end_time || "").slice(0, 5));
      setSecondHalfMinEnd((data.second_half_min_end_time || "").slice(0, 5));
    }
  }

  async function saveShiftTiming() {
    if (
      !firstHalfStart ||
      !firstHalfWindowEnd ||
      !halfDayBoundary ||
      !secondHalfWindowEnd ||
      !firstHalfMinEnd ||
      !secondHalfMinEnd
    ) {
      toast.error("Enter all six shift-timing fields.");
      return;
    }

    setShiftTimingLoading(true);

    try {
      const res = await authedFetch("/api/admin/update-shift-timing", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          first_half_start_time: firstHalfStart,
          first_half_start_window_end: firstHalfWindowEnd,
          half_day_boundary_time: halfDayBoundary,
          second_half_start_window_end: secondHalfWindowEnd,
          first_half_min_end_time: firstHalfMinEnd,
          second_half_min_end_time: secondHalfMinEnd
        })
      });

      const result = await res.json();

      if (!res.ok) {
        toast.error(result.error || "Failed to update shift timing.");
        return;
      }

      toast.success("Shift timing updated successfully");
    } catch (err) {
      console.log(err);
      toast.error("Something went wrong.");
    } finally {
      setShiftTimingLoading(false);
    }
  }

  async function loadWorkReportSettings() {
    const { data } = await supabase
      .from("lead_engine_settings")
      .select("work_report_whatsapp_group_label")
      .eq("id", 1)
      .single();

    if (data) {
      setWorkReportGroupLabel(data.work_report_whatsapp_group_label || "");
    }
  }

  async function saveWorkReportSettings() {
    setWorkReportLoading(true);

    try {
      const res = await authedFetch("/api/admin/update-work-report-settings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          work_report_whatsapp_group_label: workReportGroupLabel
        })
      });

      const result = await res.json();

      if (!res.ok) {
        toast.error(result.error || "Failed to update Work Report settings.");
        return;
      }

      toast.success("Work Report settings updated successfully");
    } catch (err) {
      console.log(err);
      toast.error("Something went wrong.");
    } finally {
      setWorkReportLoading(false);
    }
  }

  function useMyLocation() {
    if (!navigator.geolocation) {
      toast.error("Location isn't available on this device/browser.");
      return;
    }

    setLocating(true);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setGeoLat(String(position.coords.latitude));
        setGeoLng(String(position.coords.longitude));
        const accuracy = Math.round(position.coords.accuracy);
        toast.success(
          accuracy > 50
            ? `Location captured (±${accuracy}m accuracy — on the lower side; consider retrying near a window, or capture from a couple of spots and average). Review and Save below.`
            : `Location captured (±${accuracy}m accuracy) — review and Save below.`
        );
        setLocating(false);
      },
      (err) => {
        console.log(err);
        toast.error("Couldn't get your location. Please allow location access and try again.");
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 15000 }
    );
  }

  async function saveGeofenceSettings() {
    const lat = parseFloat(geoLat);
    const lng = parseFloat(geoLng);
    const radius = parseInt(geoRadius, 10);

    if (Number.isNaN(lat) || Number.isNaN(lng) || Number.isNaN(radius)) {
      toast.error("Enter a valid latitude, longitude, and radius.");
      return;
    }

    setGeoLoading(true);

    try {
      const res = await authedFetch("/api/admin/update-lead-engine-settings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          office_lat: lat,
          office_lng: lng,
          geofence_radius_meters: radius
        })
      });

      const result = await res.json();

      if (!res.ok) {
        toast.error(result.error || "Failed to update geofence settings.");
        return;
      }

      toast.success("Geofence settings updated successfully");
    } catch (err) {
      console.log(err);
      toast.error("Something went wrong.");
    } finally {
      setGeoLoading(false);
    }
  }

  async function loadEmployees() {
    const { data } = await supabase.from("employees").select("id,name,email,role,auth_user_id").order("name");

    setEmployees(data || []);
  }

  async function updateCredentials() {
    if (!selectedEmployee) {
      alert("Select Employee");
      return;
    }

    setLoading(true);

    try {
      const employee = employees.find((x: any) => x.id === selectedEmployee);

      if (!employee) {
        toast.error("Please select an employee.");
        return;
      }

      const res = await authedFetch("/api/admin/update-user", {
        method: "POST",

        headers: {
          "Content-Type": "application/json"
        },

        body: JSON.stringify({
          auth_user_id: employee.auth_user_id,

          email,

          password
        })
      });

      const result = await res.json();

      if (!res.ok) {
        toast.error(result.error);
        setLoading(false);
        return;
      }

      toast.success("Credentials Updated Successfully");

      setPassword("");

      loadEmployees();
    } catch (err) {
      console.log(err);

      toast.error("Something went wrong.");
    }

    setLoading(false);
  }

  // ✅ selected employee object for the Multi Admin section
  const selectedAdminEmployeeData = employees.find((x: any) => x.id === selectedAdminEmployee);

  async function makeAdmin() {
    if (!selectedAdminEmployee) {
      toast.error("Please select an employee.");
      return;
    }

    if (selectedAdminEmployeeData?.role === "admin") {
      toast.error("This employee is already an admin.");
      return;
    }

    setAdminActionLoading("make");

    try {
      const { error } = await supabase
        .from("employees")
        .update({ role: "admin" })
        .eq("id", selectedAdminEmployee);

      if (error) {
        console.log(error);
        toast.error("Failed to update role.");
        return;
      }

      toast.success(`${selectedAdminEmployeeData?.name} is now an Admin`);

      setSelectedAdminEmployee("");

      loadEmployees();
    } catch (err) {
      console.log(err);
      toast.error("Something went wrong.");
    } finally {
      setAdminActionLoading(null);
    }
  }

  async function removeAdmin() {
    if (!selectedAdminEmployee) {
      toast.error("Please select an employee.");
      return;
    }

    if (selectedAdminEmployeeData?.role !== "admin") {
      toast.error("This employee is not an admin.");
      return;
    }

    setAdminActionLoading("remove");

    try {
      const { error } = await supabase
        .from("employees")
        .update({ role: "employee" })
        .eq("id", selectedAdminEmployee);

      if (error) {
        console.log(error);
        toast.error("Failed to update role.");
        return;
      }

      toast.success(`${selectedAdminEmployeeData?.name} is no longer an Admin`);

      setSelectedAdminEmployee("");

      loadEmployees();
    } catch (err) {
      console.log(err);
      toast.error("Something went wrong.");
    } finally {
      setAdminActionLoading(null);
    }
  }

  // 2026-12-09 (admin UI fix 3): on phones the long page is split into tabs (one section at a time); on wide screens
  // every section shows as before. Only visibility changes — every field and save button is the same.
  const sectionClass = (id: string) => (mobileSection === id ? "" : "hidden lg:block");

  return (
    <div className="space-y-6">
      <PageHeader
  eyebrow="System"
  title="Settings"
  description="Manage application settings"
      />

      <div className="lg:hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm">
        <ScrollHintRow fade="white" className="gap-1.5">
          {SETTINGS_SECTIONS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setMobileSection(t.id)}
              aria-pressed={mobileSection === t.id}
              className={`h-11 shrink-0 whitespace-nowrap rounded-xl px-4 text-sm font-bold transition ${
                mobileSection === t.id ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-[#F3ECDA]/60"
              }`}
            >
              {t.label}
            </button>
          ))}
        </ScrollHintRow>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className={`${sectionClass("credentials")}
bg-white
rounded-[24px]
border
border-slate-100
shadow-md
p-6
`}
      >
        <h2
          className="
text-xl
font-bold
text-slate-800
mb-5
"
        >
          🔐 Login Credentials
        </h2>

        <div className="space-y-4">
          <select
            value={selectedEmployee}
            onChange={(e) => {
              setSelectedEmployee(e.target.value);

              const emp = employees.find((x: any) => x.id === e.target.value);

              if (emp) {
                setEmail(emp.email);
              }
            }}
            className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
          >
            <option value="">Select Employee</option>

            {employees.map((emp: any) => (
              <option key={emp.id} value={emp.id}>
                {emp.name}
              </option>
            ))}
          </select>

          <input
            type="email"
            placeholder="Employee Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
          />

          <input
            type="password"
            placeholder="New Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
          />
          <button
            onClick={updateCredentials}
            disabled={loading}
            className="
w-full sm:w-auto sm:min-w-[220px] px-6
h-12
rounded-xl
font-semibold
text-white
bg-slate-900
hover:bg-slate-800
disabled:opacity-60
"
          >
            {loading ? "Updating..." : "Update Credentials"}
          </button>
        </div>
      </motion.div>
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className={`${sectionClass("admins")}
bg-white
rounded-[24px]
border
border-slate-100
shadow-md
p-6
`}
      >
        <h2
          className="
text-xl
font-bold
text-slate-800
mb-5
"
        >
          👑 Multi Admin
        </h2>

        <div className="space-y-4">
          <select
            value={selectedAdminEmployee}
            onChange={(e) => setSelectedAdminEmployee(e.target.value)}
            className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
          >
            <option value="">Select Employee</option>

            {employees.map((emp: any) => (
              <option key={emp.id} value={emp.id}>
                {emp.name} {emp.role === "admin" ? "(Admin)" : ""}
              </option>
            ))}
          </select>

          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={makeAdmin}
              disabled={
                !selectedAdminEmployee ||
                selectedAdminEmployeeData?.role === "admin" ||
                adminActionLoading !== null
              }
              className="
h-12
rounded-xl
font-semibold
text-white
bg-slate-900
hover:bg-slate-800
disabled:opacity-50
"
            >
              {adminActionLoading === "make" ? "Updating..." : "Make Admin"}
            </button>

            <button
              onClick={removeAdmin}
              disabled={
                !selectedAdminEmployee ||
                selectedAdminEmployeeData?.role !== "admin" ||
                adminActionLoading !== null
              }
              className="
h-12
rounded-xl
font-semibold
text-red-600
bg-white
border
border-red-200
hover:bg-red-50
disabled:opacity-50
"
            >
              {adminActionLoading === "remove" ? "Updating..." : "Remove Admin"}
            </button>
          </div>
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className={`${sectionClass("geofence")}
bg-white
rounded-[24px]
border
border-slate-100
shadow-md
p-6
`}
      >
        <h2
          className="
text-xl
font-bold
text-slate-800
mb-5
"
        >
          📍 Geofence Settings
        </h2>

        <p className="text-sm text-slate-500 mb-4">
          Employees must be within this radius of the office to start their shift and unlock new lead assignment. This never affects social media post access.
        </p>

        <div className="space-y-4">
          <button
            onClick={useMyLocation}
            disabled={locating}
            className="
w-full sm:w-auto sm:min-w-[220px] px-6
h-12
rounded-xl
font-semibold
text-white
bg-slate-900
hover:bg-slate-800
disabled:opacity-60
"
          >
            {locating ? "Locating..." : "📍 Use My Current Location"}
          </button>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="number"
              step="any"
              placeholder="Office Latitude"
              value={geoLat}
              onChange={(e) => setGeoLat(e.target.value)}
              className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
            />

            <input
              type="number"
              step="any"
              placeholder="Office Longitude"
              value={geoLng}
              onChange={(e) => setGeoLng(e.target.value)}
              className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
            />
          </div>

          <input
            type="number"
            placeholder="Geofence Radius (meters)"
            value={geoRadius}
            onChange={(e) => setGeoRadius(e.target.value)}
            className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
          />

          <p className="text-xs text-slate-400">
            Manual entry also works — the location button just fills these in for convenience.
          </p>

          <button
            onClick={saveGeofenceSettings}
            disabled={geoLoading}
            className="
w-full sm:w-auto sm:min-w-[220px] px-6
h-12
rounded-xl
font-semibold
text-white
bg-slate-900
hover:bg-slate-800
disabled:opacity-60
"
          >
            {geoLoading ? "Saving..." : "Save Geofence Settings"}
          </button>
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className={`${sectionClass("sla")}
bg-white
rounded-[24px]
border
border-slate-100
shadow-md
p-6
`}
      >
        <h2
          className="
text-xl
font-bold
text-slate-800
mb-5
"
        >
          🕐 Lead SLA — Working Hours
        </h2>

        <p className="text-sm text-slate-500 mb-4">
          The {slaFirstContactMinutes || "…"}-minute first-contact SLA timer only counts minutes inside this window, and skips the weekly off-day below entirely. A lead assigned outside it, or with time left over at closing, carries the remainder into the next working day. Changing the SLA minutes below only affects leads assigned from that point on — it never moves the deadline already set on a currently-active lead.
        </p>

        <div className="space-y-4">
          <div>
            <label className="text-xs font-semibold text-slate-500 mb-1 block">First-Contact SLA (minutes)</label>
            <input
              type="number"
              min={1}
              step={1}
              value={slaFirstContactMinutes}
              onChange={(e) => setSlaFirstContactMinutes(e.target.value)}
              className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
            />
          </div>

          <div className="grid grid-cols-2 gap-3 items-end">
            <div>
              <label className="text-xs font-semibold text-slate-500 mb-1 block">Office Start</label>
              <input
                type="time"
                value={slaOfficeStart}
                onChange={(e) => setSlaOfficeStart(e.target.value)}
                className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-500 mb-1 block">Office End</label>
              <input
                type="time"
                value={slaOfficeEnd}
                onChange={(e) => setSlaOfficeEnd(e.target.value)}
                className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-500 mb-1 block">Weekly Off</label>
            <select
              value={slaWeeklyOffDay}
              onChange={(e) => setSlaWeeklyOffDay(e.target.value)}
              className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
            >
              {WEEKDAY_OPTIONS.map((day) => (
                <option key={day.value} value={day.value}>
                  {day.label}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={saveSlaOfficeHours}
            disabled={slaHoursLoading}
            className="
w-full sm:w-auto sm:min-w-[220px] px-6
h-12
rounded-xl
font-semibold
text-white
bg-slate-900
hover:bg-slate-800
disabled:opacity-60
"
          >
            {slaHoursLoading ? "Saving..." : "Save Working Hours"}
          </button>
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className={`${sectionClass("shift")}
bg-white
rounded-[24px]
border
border-slate-100
shadow-md
p-6
`}
      >
        <h2
          className="
text-xl
font-bold
text-slate-800
mb-5
"
        >
          ⏰ Shift Timing
        </h2>

        <p className="text-sm text-slate-500 mb-4">
          Controls the Start Shift / End Shift window gates employees see. First-Half and Second-Half are the two shifts a day is split into.
        </p>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 items-end">
            <div>
              <label className="text-xs font-semibold text-slate-500 mb-1 block">First-Half Start</label>
              <input
                type="time"
                value={firstHalfStart}
                onChange={(e) => setFirstHalfStart(e.target.value)}
                className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-500 mb-1 block">First-Half On-Time Until</label>
              <input
                type="time"
                value={firstHalfWindowEnd}
                onChange={(e) => setFirstHalfWindowEnd(e.target.value)}
                className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 items-end">
            <div>
              <label className="text-xs font-semibold text-slate-500 mb-1 block">Half-Day Boundary</label>
              <input
                type="time"
                value={halfDayBoundary}
                onChange={(e) => setHalfDayBoundary(e.target.value)}
                className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-500 mb-1 block">Second-Half On-Time Until</label>
              <input
                type="time"
                value={secondHalfWindowEnd}
                onChange={(e) => setSecondHalfWindowEnd(e.target.value)}
                className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 items-end">
            <div>
              <label className="text-xs font-semibold text-slate-500 mb-1 block">First-Half Min. End Time</label>
              <input
                type="time"
                value={firstHalfMinEnd}
                onChange={(e) => setFirstHalfMinEnd(e.target.value)}
                className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-500 mb-1 block">Second-Half Min. End Time</label>
              <input
                type="time"
                value={secondHalfMinEnd}
                onChange={(e) => setSecondHalfMinEnd(e.target.value)}
                className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
              />
            </div>
          </div>

          <button
            onClick={saveShiftTiming}
            disabled={shiftTimingLoading}
            className="
w-full sm:w-auto sm:min-w-[220px] px-6
h-12
rounded-xl
font-semibold
text-white
bg-slate-900
hover:bg-slate-800
disabled:opacity-60
"
          >
            {shiftTimingLoading ? "Saving..." : "Save Shift Timing"}
          </button>
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className={`${sectionClass("report")}
bg-white
rounded-[24px]
border
border-slate-100
shadow-md
p-6
`}
      >
        <h2
          className="
text-xl
font-bold
text-slate-800
mb-5
"
        >
          📋 Work Report
        </h2>

        <div className="space-y-4">
          <div>
            <label className="text-xs font-semibold text-slate-500 mb-1 block">
              WhatsApp Group Reminder (optional)
            </label>
            <input
              type="text"
              value={workReportGroupLabel}
              onChange={(e) => setWorkReportGroupLabel(e.target.value)}
              placeholder="e.g. Sales Team Group"
              className="
w-full
h-12
rounded-xl
bg-slate-50
border
border-slate-200
px-4
outline-none
"
            />
            <p className="text-xs text-slate-400 mt-1.5">
              Only an on-screen reminder ("Post this in: ..."). WhatsApp does not let an app pick a specific
              group automatically, so the employee chooses the group from their chat list.
            </p>
          </div>

          <button
            onClick={saveWorkReportSettings}
            disabled={workReportLoading}
            className="
w-full sm:w-auto sm:min-w-[220px] px-6
h-12
rounded-xl
font-semibold
text-white
bg-slate-900
hover:bg-slate-800
disabled:opacity-60
"
          >
            {workReportLoading ? "Saving..." : "Save Work Report Settings"}
          </button>
        </div>
      </motion.div>

      <div className={sectionClass("quality")}>
        <CallQualitySettingsCard />
      </div>
    </div>
  );
}
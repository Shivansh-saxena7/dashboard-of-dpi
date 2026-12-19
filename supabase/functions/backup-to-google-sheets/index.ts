// @ts-nocheck

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createMonitoredClient, withMonitoring } from "../_shared/monitoring.ts";
import { runLogged, type RunOutcome } from "../_shared/loggedRun.ts";
import { refuseBackupCaller } from "../_shared/backupCaller.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.0";

// Free-tier disaster-recovery backup — Supabase's free plan has no
// automatic daily backups, so this mirrors every lead into a Google
// Sheet once a day (pg_cron, matching mark-missed-posts-daily/
// recycle-stale-leads-15min's exact pattern: no CORS, no caller-
// identity resolution, a system job never invoked from the browser).
//
// One tab per active employee (name = tab title), one synthetic
// "Unassigned - Reserved" tab for leads with no current_owner_id yet
// (reserved-to-a-team but not yet distributed) — every lead lands
// somewhere, none silently dropped from the backup. Plus three GLOBAL
// tabs (2026-09-20, part B) — "Lead History", "Lead Notes", "Site
// Visits" — covering the FULL audit trail (every lead_history/
// lead_notes/site_visits row ever, not just each lead's current
// derived summary column). Deliberately NOT per-employee: a
// reassignment away from someone, or a note from a past owner, doesn't
// cleanly belong to any one person's tab the way a current-state
// snapshot does.
//
// Design is a full snapshot (clear + rewrite each tab), not an
// incremental diff — deliberately: a daily disaster-recovery backup
// doesn't need real-time freshness, and a full rewrite is self-
// healing (a failed run just gets fully corrected by tomorrow's,
// no partial-state/drift bookkeeping to get wrong). Every sync does
// AT MOST 4 Google API calls total regardless of employee count
// (get tabs, add any missing tabs, batchClear, batchUpdate) — nowhere
// near the 300/min-per-project, 60/min-per-user quota even at 50x
// today's headcount.
//
// Auth: Google's service-account JWT-bearer flow, signed with Deno's
// native Web Crypto API (RS256) — no google-auth-library or other
// heavy SDK, matching this codebase's existing raw-fetch Edge
// Function style. Credentials come from Deno.env (supabase secrets
// set GOOGLE_SERVICE_ACCOUNT_KEY / GOOGLE_SHEET_ID), never committed
// to the repo.
//
// Coverage, confirmed precisely 2026-09-20 (verified against code and
// live data, not assumed):
// - The `leads` query below has NO lead_type filter anywhere — both
//   'LEAD' and 'DATA' rows (and legacy NULL, treated as 'LEAD') are
//   already included and already carry an explicit Type column in the
//   Sheet.
// - This design is genuinely future-proof for the `leads` table
//   itself: the query is unconditional on entry-method/source, so ANY
//   future feature that inserts a row into `leads` (e.g. a planned
//   Manual WhatsApp Lead Entry) is automatically picked up on the next
//   run with zero code changes here, purely because the query has no
//   opinion on how a row got there.
// - Confirmed gap, fixed by part B (2026-09-20): site_visits genuinely
//   allows multiple rows per lead — no unique constraint on lead_id,
//   and event_type's own CHECK constraint includes 'REVISIT' alongside
//   'VISIT'/'BOOKED' (3 real leads already had 2 rows each in
//   production at the time this was found). visitStatusByLead below
//   still collapses every row for a lead into one derived status
//   string for the per-employee snapshot tabs (a fine quick-glance
//   summary), but the new "Site Visits" global tab now carries every
//   individual row's own event/timestamp/who-logged-it detail, so a
//   revisit is no longer lost from the backup.

const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const HEADER_ROW = [
  "Type", "Name", "Mobile", "Project", "Source", "Status", "Board Stage",
  "Last Contact Date", "Follow-up Notes", "Visit Status", "Booking Status"
];

// Part B (2026-09-20) global audit tabs — see their own build comments
// further down for what each row represents.
const HISTORY_HEADER_ROW = [
  "Lead Name", "Mobile", "Employee", "Assigned By Type", "Assigned By", "Is Active",
  "Call Count", "First Call At", "First WhatsApp At", "Outcome", "Outcome At",
  "Ended Reason", "Reassign Note", "Recycle Reason", "Paused Until", "Pause Reason", "Pause Note"
];
const NOTES_HEADER_ROW = ["Lead Name", "Mobile", "Employee", "Note", "Created At"];
const VISITS_HEADER_ROW = [
  "Lead Name", "Mobile", "Employee", "Event Type", "Created At",
  "Verified At", "Verified By", "Denied At", "Denied By", "Deny Reason"
];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Root-caused 2026-08-18: the 2 AM IST run failed with a genuine Google
// Sheets API 503 ("The service is currently unavailable") on the very
// first Sheets call — our own OAuth exchange had already succeeded, so
// this was Google's side, not ours. The function correctly caught it
// and returned HTTP 500, but nothing ever surfaced that failure to a
// human — a disaster-recovery backup that fails silently defeats its
// own purpose. Fix is two-part: (1) retry transient failures here so a
// single Google-side blip doesn't cost us the whole night's backup,
// (2) notify Admins on any run that still fails after retrying (below).
//
// Only retries 429 (rate limit) and 5xx (server-side) — a 4xx like 401/
// 403 means a real auth/permission problem that retrying won't fix, so
// those fail fast instead of wasting the function's time budget.
async function fetchWithRetry(url: string, init: RequestInit, maxAttempts = 3): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.ok || (res.status < 500 && res.status !== 429)) return res;
      lastError = new Error(`HTTP ${res.status}: ${await res.text()}`);
    } catch (err) {
      lastError = err;
    }
    if (attempt < maxAttempts) await sleep(1000 * attempt); // 1s, 2s backoff
  }
  throw lastError;
}

// Root-caused 2026-08-27: the nightly run failed when all 5 of the
// initial Supabase reads below hit PGRST303 ("JWT issued at future")
// simultaneously -- a transient clock-skew mismatch between Supabase's
// Auth layer and the PostgREST instance serving this request (a known
// class of Supabase-infra issue -- this function's service_role key is
// static, read from a secret, never a JWT we mint or timestamp
// ourselves, so this isn't something our own code causes). fetchWithRetry
// above already covered this function's Google Sheets/OAuth half, but
// never this Supabase-read half -- that gap is exactly what let this
// run fail outright instead of quietly succeeding on a retry.
//
// Unconditional retry-on-any-error (no status-code distinction like
// fetchWithRetry's 4xx/5xx split above) is deliberately safe here: all
// 5 calls this wraps are plain reads with no side effects, so retrying
// blindly can never double-apply anything, unlike the Sheets writes
// further down which do need that distinction.
async function withRetry(fn: () => any, maxAttempts = 3) {
  let last: { data: any; error: any } = { data: null, error: null };
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    last = await fn();
    if (!last.error) return last;
    if (attempt < maxAttempts) await sleep(1000 * attempt); // 1s, 2s backoff
  }
  return last;
}

// Root-caused 2026-09-20 — the exact same bug class just fixed in
// app/admin/leads/page.tsx: PostgREST enforces a default ~1000-row cap
// per request regardless of any .limit()/.range() call being present,
// applying equally to the service-role key this function uses. None of
// leads/lead_history/lead_notes below had a .range() call, so each was
// silently capped at 1000 rows out of 2,000+ actual rows — this
// disaster-recovery backup was backing up barely half the real data
// every single night while still reporting `status: "SUCCESS"`, since
// the existing discrepancy-detection (further down) only compares
// "rows intended to write" against "rows Google confirmed writing" —
// it has no visibility into the SOURCE read already being truncated
// before that comparison ever happens.
//
// queryBuilder must be a FRESH, unexecuted query on every call (a
// supabase-js query object is single-use), since a new .range() needs
// to be chained onto it for every page — same reason
// fetchAllMatching in app/admin/leads/page.tsx takes a builder
// function, not a built query. Each page goes through the existing
// withRetry above, so a transient failure on page 3 of 3 doesn't
// waste the two pages already fetched.
async function fetchAllRows(queryBuilder: () => any, pageSize = 1000): Promise<{ data: any[]; error: any }> {
  let all: any[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await withRetry(() => queryBuilder().range(from, from + pageSize - 1));
    if (error) return { data: all, error };
    if (!data || data.length === 0) break;

    all = all.concat(data);

    if (data.length < pageSize) break;
    from += pageSize;
  }

  return { data: all, error: null };
}

function base64url(input: string | ArrayBuffer): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getGoogleAccessToken(serviceAccountKey: any): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claim = {
    iss: serviceAccountKey.client_email,
    scope: SHEETS_SCOPE,
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now
  };

  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claim))}`;

  const pemContents = serviceAccountKey.private_key
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s/g, "");
  const binaryDer = Uint8Array.from(atob(pemContents), (c) => c.charCodeAt(0));

  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    binaryDer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(unsigned)
  );

  const jwt = `${unsigned}.${base64url(signature)}`;

  const tokenRes = await fetchWithRetry("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt
    })
  });

  const tokenJson = await tokenRes.json();
  if (!tokenRes.ok) {
    throw new Error(`Google token exchange failed: ${JSON.stringify(tokenJson)}`);
  }
  return tokenJson.access_token;
}

// Sheets tab names can't contain / \ ? * [ ] : and max out at 100
// chars. Collisions (two employees with the same display name) get a
// short suffix from their employee id so no tab is ever silently
// overwritten by another employee's data.
function buildTabNames(employees: { id: string; name: string }[]): Map<string, string> {
  const used = new Set<string>();
  const result = new Map<string, string>();
  for (const e of employees) {
    let base = (e.name || "Unnamed").replace(/[\/\\?*\[\]:]/g, "").trim().slice(0, 90) || "Unnamed";
    let candidate = base;
    if (used.has(candidate)) {
      candidate = `${base} (${e.id.slice(0, 4)})`;
    }
    used.add(candidate);
    result.set(e.id, candidate);
  }
  return result;
}

// ---- Parts (2026-12-07) ------------------------------------------------------------------------------------------
// Root cause of the 6 Dec -> 7 Dec failures: Supabase kills an invocation after ~2 s of CPU ("CPU Time exceeded",
// 546 WORKER_RESOURCE_LIMIT). One run did everything, and formatDate used toLocaleString, which builds a new Intl
// formatter on EVERY call (~130k calls a night). Now: one formatter built once (same output), and the work is split
// into 3 parts, each its own invocation (its own CPU budget) and its own cron job:
//   part 1 (02:00 IST, body {} or {"part":1}): the per-employee lead tabs + "Unassigned - Reserved"
//   part 2 (02:06 IST, {"part":2}): "Lead History"
//   part 3 (02:12 IST, {"part":3}): "Lead Notes" + "Site Visits"
// Each part clears and rewrites only its own tabs. {"measure":true,"part":n} reads and builds part n without writing
// to Sheets and returns per-step timings (used to find the heavy step).

const DATE_OPTS: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" };
const DATE_FMT = new Intl.DateTimeFormat("en-IN", DATE_OPTS);

function formatDate(iso: string | null): string {
  if (!iso) return "";
  // the cached formatter puts U+202F (narrow no-break space) before am/pm; toLocaleString here gave a plain space
  return DATE_FMT.format(new Date(iso)).replace(" ", " ");
}

// The old formatter, kept only for measure mode (to show what it cost).
function slowFormatDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-IN", DATE_OPTS);
}

// Wall-clock per step. Synchronous steps (cpu) are pure compute; awaited steps (io) are mostly network wait, which
// does not count against the CPU limit (their JSON parsing does, and is listed with them).
class Steps {
  cpuMs: Record<string, number> = {};
  ioMs: Record<string, number> = {};
  cpu<T>(label: string, fn: () => T): T {
    const t = performance.now();
    try {
      return fn();
    } finally {
      this.cpuMs[label] = Math.round((this.cpuMs[label] ?? 0) + performance.now() - t);
    }
  }
  async io<T>(label: string, p: () => Promise<T>): Promise<T> {
    const t = performance.now();
    try {
      return await p();
    } finally {
      this.ioMs[label] = Math.round((this.ioMs[label] ?? 0) + performance.now() - t);
    }
  }
  cpuTotal(): number {
    return Object.values(this.cpuMs).reduce((a, b) => a + b, 0);
  }
}

const HISTORY_TAB = "Lead History";
const NOTES_TAB = "Lead Notes";
const VISITS_TAB = "Site Visits";
const UNASSIGNED_TAB = "Unassigned - Reserved";
const PART_TABS_LABEL: Record<number, string> = { 1: "employee lead tabs", 2: "Lead History", 3: "Lead Notes + Site Visits" };

type Built = { tabs: Map<string, { header: string[]; rows: string[][] }>; leadsCount: number | null; samples: number };

function check(results: { error: any }[], what: string) {
  const bad = results.filter((r) => r.error).map((r) => r.error);
  if (bad.length) throw new Error(`Data fetch failed (${what}): ${JSON.stringify(bad).slice(0, 500)}`);
}

async function buildPart(part: number, st: Steps): Promise<Built> {
  const supabase = createMonitoredClient("backup-to-google-sheets");
  const tabs = new Map<string, { header: string[]; rows: string[][] }>();

  if (part === 1) {
    const r = await st.io("db_read", () =>
      Promise.all([
        withRetry(() => supabase.from("employees").select("id, name").eq("is_active", true).order("id")),
        fetchAllRows(() => supabase.from("leads").select("id, name, mobile, project, source, status, board_stage, current_owner_id, lead_type").order("id")),
        // only the active assignment of each lead is needed here (its last contact)
        fetchAllRows(() => supabase.from("lead_history").select("lead_id, last_activity_at").eq("is_active", true).order("id")),
        fetchAllRows(() => supabase.from("lead_notes").select("lead_id, note").order("created_at", { ascending: false }).order("id")),
        fetchAllRows(() => supabase.from("site_visits").select("lead_id, verified_at, denied_at").order("id"))
      ])
    );
    check(r, "part 1");
    const [{ data: employees }, { data: leads }, { data: active }, { data: notes }, { data: visits }] = r as any[];
    st.cpu("transform", () => {
      const lastContactByLead = new Map<string, string>();
      for (const h of active) if (h.last_activity_at) lastContactByLead.set(h.lead_id, h.last_activity_at);
      const latestNoteByLead = new Map<string, string>();
      for (const n of notes) if (!latestNoteByLead.has(n.lead_id)) latestNoteByLead.set(n.lead_id, n.note);
      const visitStatusByLead = new Map<string, string>();
      for (const v of visits) {
        const existing = visitStatusByLead.get(v.lead_id);
        let status = "Visited (Pending Verification)";
        if (v.denied_at) status = "Visit Denied";
        else if (v.verified_at) status = "Visit Verified";
        if (!existing || status !== "Visited (Pending Verification)") visitStatusByLead.set(v.lead_id, status);
      }
      const tabNameByEmployeeId = buildTabNames(employees);
      for (const name of tabNameByEmployeeId.values()) tabs.set(name, { header: HEADER_ROW, rows: [] });
      tabs.set(UNASSIGNED_TAB, { header: HEADER_ROW, rows: [] });
      for (const lead of leads) {
        const tabName = (lead.current_owner_id && tabNameByEmployeeId.get(lead.current_owner_id)) || UNASSIGNED_TAB;
        tabs.get(tabName)!.rows.push([
          lead.lead_type === "DATA" ? "Data" : "Lead",
          lead.name || "",
          lead.mobile || "",
          lead.project || "",
          lead.source || "",
          lead.status || "",
          lead.board_stage || "",
          formatDate(lastContactByLead.get(lead.id) || null),
          latestNoteByLead.get(lead.id) || "",
          visitStatusByLead.get(lead.id) || "No Visit",
          lead.board_stage === "BOOKING" ? "Booked" : "Not Booked"
        ]);
      }
    });
    return { tabs, leadsCount: leads.length, samples: leads.length };
  }

  const common = [
    withRetry(() => supabase.from("employees").select("id, name").order("id")),
    fetchAllRows(() => supabase.from("leads").select("id, name, mobile").order("id"))
  ];
  if (part === 2) {
    const r = await st.io("db_read", () =>
      Promise.all([
        ...common,
        fetchAllRows(() =>
          supabase
            .from("lead_history")
            .select("lead_id, employee_id, is_active, outcome, outcome_at, ended_reason, reassign_note, recycle_reason, call_count, first_call_at, first_whatsapp_at, assigned_by_type, assigned_by_employee_id, paused_until, pause_reason, pause_note")
            .order("id")
        )
      ])
    );
    check(r, "part 2");
    const [{ data: allEmployees }, { data: leads }, { data: history }] = r as any[];
    st.cpu("transform", () => {
      const leadInfo = new Map<string, any>();
      for (const l of leads) leadInfo.set(l.id, l);
      const emp = new Map<string, string>();
      for (const e of allEmployees) emp.set(e.id, e.name || "");
      const rows: string[][] = new Array(history.length);
      for (let i = 0; i < history.length; i++) {
        const h = history[i];
        const lead = leadInfo.get(h.lead_id);
        rows[i] = [
          lead?.name || "",
          lead?.mobile || "",
          emp.get(h.employee_id) || "",
          h.assigned_by_type || "",
          h.assigned_by_employee_id ? emp.get(h.assigned_by_employee_id) || "" : "",
          h.is_active ? "Yes" : "No",
          String(h.call_count ?? 0),
          formatDate(h.first_call_at),
          formatDate(h.first_whatsapp_at),
          h.outcome || "",
          formatDate(h.outcome_at),
          h.ended_reason || "",
          h.reassign_note || "",
          h.recycle_reason || "",
          formatDate(h.paused_until),
          h.pause_reason || "",
          h.pause_note || ""
        ];
      }
      tabs.set(HISTORY_TAB, { header: HISTORY_HEADER_ROW, rows });
    });
    return { tabs, leadsCount: null, samples: history.length };
  }

  const r = await st.io("db_read", () =>
    Promise.all([
      ...common,
      fetchAllRows(() => supabase.from("lead_notes").select("lead_id, employee_id, note, created_at").order("created_at", { ascending: false }).order("id")),
      fetchAllRows(() =>
        supabase.from("site_visits").select("lead_id, employee_id, event_type, created_at, verified_at, verified_by, denied_at, denied_by, deny_reason").order("id")
      )
    ])
  );
  check(r, "part 3");
  const [{ data: allEmployees }, { data: leads }, { data: notes }, { data: visits }] = r as any[];
  st.cpu("transform", () => {
    const leadInfo = new Map<string, any>();
    for (const l of leads) leadInfo.set(l.id, l);
    const emp = new Map<string, string>();
    for (const e of allEmployees) emp.set(e.id, e.name || "");
    const noteRows: string[][] = new Array(notes.length);
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const lead = leadInfo.get(n.lead_id);
      noteRows[i] = [lead?.name || "", lead?.mobile || "", emp.get(n.employee_id) || "", n.note || "", formatDate(n.created_at)];
    }
    const visitRows: string[][] = visits.map((v: any) => {
      const lead = leadInfo.get(v.lead_id);
      return [
        lead?.name || "",
        lead?.mobile || "",
        emp.get(v.employee_id) || "",
        v.event_type || "",
        formatDate(v.created_at),
        formatDate(v.verified_at),
        v.verified_by ? emp.get(v.verified_by) || "" : "",
        formatDate(v.denied_at),
        v.denied_by ? emp.get(v.denied_by) || "" : "",
        v.deny_reason || ""
      ];
    });
    tabs.set(NOTES_TAB, { header: NOTES_HEADER_ROW, rows: noteRows });
    tabs.set(VISITS_TAB, { header: VISITS_HEADER_ROW, rows: visitRows });
  });
  return { tabs, leadsCount: null, samples: notes.length };
}

// Clear + rewrite this part's tabs only; per-tab updatedRows checked (values:batchUpdate is not atomic per range).
async function writePart(built: Built, st: Steps) {
  const sheetId = Deno.env.get("GOOGLE_SHEET_ID")!;
  const serviceAccountKey = st.cpu("auth_key_parse", () => JSON.parse(Deno.env.get("GOOGLE_SERVICE_ACCOUNT_KEY")!));
  const accessToken = await st.io("auth_token (incl. RSA sign)", () => getGoogleAccessToken(serviceAccountKey));
  const tabNames = Array.from(built.tabs.keys());
  const auth = { Authorization: `Bearer ${accessToken}` };

  const meta = await st.io("sheets_meta", async () => {
    const res = await fetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties.title`, { headers: auth });
    const json = await res.json();
    if (!res.ok) throw new Error(`Sheet metadata fetch failed: ${JSON.stringify(json)}`);
    return json;
  });
  const existing = new Set((meta.sheets || []).map((s: any) => s.properties.title));
  const missing = tabNames.filter((t) => !existing.has(t));
  if (missing.length > 0) {
    await st.io("sheets_add_tabs", async () => {
      const res = await fetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}:batchUpdate`, {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ requests: missing.map((title) => ({ addSheet: { properties: { title } } })) })
      });
      if (!res.ok) throw new Error(`Adding tabs failed: ${JSON.stringify(await res.json())}`);
    });
  }
  const q = (tab: string) => `'${tab.replace(/'/g, "''")}'`;
  await st.io("sheets_clear", async () => {
    const res = await fetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchClear`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ ranges: tabNames.map((t) => `${q(t)}!A1:Z100000`) })
    });
    if (!res.ok) throw new Error(`Clearing tabs failed: ${JSON.stringify(await res.json())}`);
  });
  const body = st.cpu("json_stringify", () =>
    JSON.stringify({
      valueInputOption: "RAW",
      data: tabNames.map((t) => ({ range: `${q(t)}!A1`, values: [built.tabs.get(t)!.header, ...built.tabs.get(t)!.rows] }))
    })
  );
  const writeJson = await st.io("sheets_write", async () => {
    const res = await fetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchUpdate`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`Writing snapshot failed: ${JSON.stringify(json).slice(0, 500)}`);
    return json;
  });
  const responses = writeJson.responses || [];
  const discrepancies: { tab: string; expectedRows: number; actualRows: number }[] = [];
  tabNames.forEach((tab, i) => {
    const expectedRows = 1 + built.tabs.get(tab)!.rows.length;
    const actualRows = responses[i]?.updatedRows ?? 0;
    if (actualRows !== expectedRows) discrepancies.push({ tab, expectedRows, actualRows });
  });
  const rows: Record<string, number> = {};
  for (const t of tabNames) rows[t] = built.tabs.get(t)!.rows.length;
  return { tabNames, missing, discrepancies, bodyBytes: body.length, rows };
}

// The last result of one part, kept for the HTTP response (timings and row counts).
let lastReport: Record<string, unknown> = {};

async function backupPart(part: number): Promise<RunOutcome> {
  const st = new Steps();
  try {
    const built = await buildPart(part, st);
    const w = await writePart(built, st);
    lastReport = { part, cpu_ms_total: st.cpuTotal(), cpu_ms: st.cpuMs, io_ms: st.ioMs, body_bytes: w.bodyBytes, rows: w.rows };
    console.log(`backup-to-google-sheets part ${part}: ${JSON.stringify(lastReport)}`);
    if (w.discrepancies.length > 0) {
      try {
        const db = createMonitoredClient("backup-to-google-sheets");
        const { data: admins } = await db.from("employees").select("id, name").in("role", ["admin", "super_admin"]).eq("is_active", true);
        const tabList = w.discrepancies.map((d) => `${d.tab} (expected ${d.expectedRows} rows, got ${d.actualRows})`).join(", ");
        for (const a of admins || []) {
          await db.from("notification").insert({
            employee_id: a.id,
            employee_name: a.name || "",
            title: "Google Sheets backup — discrepancy found",
            message: `Tonight's backup (part ${part} of 3) completed but ${w.discrepancies.length} tab(s) didn't get the rows they should have: ${tabList}`,
            type: "BACKUP_PARTIAL_FAILURE",
            is_read: false
          });
        }
      } catch (e: any) {
        console.error("backup-to-google-sheets: discrepancy notify failed:", e.message);
      }
    }
    return {
      status: w.discrepancies.length > 0 ? "PARTIAL_FAILURE" : "SUCCESS",
      fields: {
        tabs_written: w.tabNames.length,
        tabs_created: w.missing.length,
        total_leads_backed_up: built.leadsCount,
        discrepancies: w.discrepancies.length > 0 ? w.discrepancies : null
      }
    };
  } catch (error: any) {
    lastReport = { part, cpu_ms_total: st.cpuTotal(), cpu_ms: st.cpuMs, io_ms: st.ioMs };
    console.error(`backup-to-google-sheets part ${part} attempt failed:`, error.message);
    return { status: "FAILED", fields: {}, error: String(error.message).slice(0, 1000) };
  }
}

// Measure mode: read + build one part, no Sheets write; also times the OLD formatter on a sample and extrapolates.
async function measurePart(part: number) {
  const st = new Steps();
  const built = await buildPart(part, st);
  const all: string[] = [];
  for (const t of built.tabs.values()) for (const r of t.rows) all.push(r.join(""));
  const stamps: string[] = [];
  const base = Date.parse("2026-12-06T20:30:00Z");
  for (let i = 0; i < 2000; i++) stamps.push(new Date(base - i * 61_000).toISOString());
  const slow = st.cpu("old_formatter_2000_calls", () => stamps.map(slowFormatDate));
  const fast = st.cpu("new_formatter_2000_calls", () => stamps.map(formatDate));
  const same = slow.every((s, i) => s === fast[i]);
  const body = st.cpu("json_stringify", () =>
    JSON.stringify({ data: Array.from(built.tabs.values()).map((t) => ({ values: [t.header, ...t.rows] })) })
  );
  const rows: Record<string, number> = {};
  for (const [k, v] of built.tabs) rows[`tab${Object.keys(rows).length + 1}`] = v.rows.length; // no employee names in the response
  const diff = slow.map((s, i) => [s, fast[i]]).filter(([a, b]) => a !== b).slice(0, 2).map(([a, b]) => [JSON.stringify(a), JSON.stringify(b)]);
  return { part, measure: true, formatter_output_identical: same, diff, cpu_ms: st.cpuMs, io_ms: st.ioMs, body_bytes: body.length, tabs: built.tabs.size, rows_total: all.length, rows };
}

// A FAILED part tells Admin + Super Admin today. Best-effort, never masks the run-log row.
async function notifyFailed(part: number, message: string) {
  try {
    const supabase = createMonitoredClient("backup-to-google-sheets");
    const { data: activeAdmins } = await supabase.from("employees").select("id, name").in("role", ["admin", "super_admin"]).eq("is_active", true);
    for (const admin of activeAdmins || []) {
      await supabase.from("notification").insert({
        employee_id: admin.id,
        employee_name: admin.name || "",
        title: "Google Sheets backup failed",
        message: `Tonight's disaster-recovery backup to Google Sheets (part ${part} of 3: ${PART_TABS_LABEL[part]}) did not complete: ${message}`,
        type: "BACKUP_FAILED",
        is_read: false
      });
    }
  } catch (notifyError: any) {
    console.error("backup-to-google-sheets: also failed to send failure notification:", notifyError.message);
  }
}

// pg_cron -> pg_net (100 s timeout for part 1's job) -> here. Synchronous: runLogged writes this part's STARTED row,
// runs it (one retry if time allows), writes the final row; Admin + Super Admin are told on FAILED. The heartbeat is
// written only by part 3, and only when parts 1, 2 and 3 of this night all ended SUCCESS (within the last 45 min).
serve(withMonitoring("backup-to-google-sheets", async (req: Request) => {
  // First thing: pg_cron's service key or a logged-in Admin / Super Admin, else 401 / 403 (2026-12-19).
  const refused = await refuseBackupCaller(req, () => createMonitoredClient("backup-to-google-sheets"), (name) => Deno.env.get(name));
  if (refused) return refused;

  let body: { part?: number; measure?: boolean } = {};
  try {
    body = await req.json();
  } catch {
    // empty body (the original 02:00 cron call sends {}) = part 1
  }
  const part = body.part === 2 || body.part === 3 ? body.part : 1;
  if (body.measure) {
    return new Response(JSON.stringify(await measurePart(part)), { headers: { "Content-Type": "application/json" } });
  }
  const db = createMonitoredClient("backup-to-google-sheets");
  const startedAt = new Date().toISOString();
  const outcome = await runLogged(() => backupPart(part), {
    insertStarted: async () => {
      const { data, error } = await db.from("backup_run_log").insert({ status: "STARTED", part }).select("id").single();
      if (error) throw new Error(error.message);
      return data.id;
    },
    finish: async (id, o) => {
      const row = { status: o.status, error: o.error ?? null, finished_at: new Date().toISOString(), part, ...o.fields };
      if (id) {
        const { error } = await db.from("backup_run_log").update(row).eq("id", id);
        if (error) throw new Error(error.message);
      } else {
        const { error } = await db.from("backup_run_log").insert(row);
        if (error) throw new Error(error.message);
      }
      if (o.status === "FAILED") await notifyFailed(part, o.error ?? "unknown error");
    },
    heartbeat: async () => {
      if (part !== 3) return;
      const since = new Date(Date.now() - 45 * 60 * 1000).toISOString();
      const { data, error } = await db.from("backup_run_log").select("part, status").gte("run_at", since).in("part", [1, 2, 3]).limit(50);
      if (error) throw new Error(error.message);
      const ok = (p: number) => (data || []).some((r: any) => r.part === p && r.status === "SUCCESS");
      if (!(ok(1) && ok(2) && ok(3))) return;
      const { error: hbError } = await db.from("cron_heartbeats").update({ last_succeeded_at: new Date().toISOString() }).eq("function_name", "backup-to-google-sheets");
      if (hbError) throw new Error(hbError.message);
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
    log: (m) => console.error(`backup-to-google-sheets part ${part}: ${m}`)
  });
  return new Response(JSON.stringify({ status: outcome.status, started_at: startedAt, ...lastReport, error: outcome.error ?? null }), {
    headers: { "Content-Type": "application/json" },
    status: outcome.status === "FAILED" ? 500 : 200
  });
}));

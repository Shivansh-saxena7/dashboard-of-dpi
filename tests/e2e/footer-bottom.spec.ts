// Sticky footer spec: built from the Admin Home v3 fake-data setup (same helpers), plus employee pages and HR.
import fs from "fs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { FAKE_SUPABASE, mockSupabase, type MockState } from "./mockSupabase";

// Admin Home v3 round 2 (2026-11-29), premium control room: hero with 5 KPI tiles, Needs your action (priority
// inbox), Team live board (filters, sort, expandable rows), Lead engine (segmented bar + extra tiles), Visits &
// bookings, System, Quick links, Social (only when opened). Team numbers from get_admin_team_today (mocked here, fake
// data); when it is missing or refused the board shows shift + workload and "—". Hero KPIs = sums of the board rows.
// No polling. Fixed clock: Fri 20 Nov 2026, 14:00 IST (same fake data as admin-home-a5). Desktop 1366x768 / 1920x1080,
// Pixel 7, iPhone 14.

const SHOTS = "C:/work/reports/admin_home_v3";
fs.mkdirSync(SHOTS, { recursive: true });
const NOW = Date.parse("2026-11-20T14:00:00+05:30");
const iso = (ms: number) => new Date(ms).toISOString();
const IST = (s: string) => iso(Date.parse(`${s}+05:30`));
const MIN = 60000;
const DAY = 86400e3;
let state: MockState;

async function setup(context: BrowserContext, page: Page, role: "admin" | "super_admin" = "admin") {
  await page.clock.setFixedTime(new Date(NOW));
  state = await mockSupabase(context);
  state.employee.role = role;
  state.employee.department = null;
  Object.assign(state.settings, {
    admin_home_mode: "on", auto_junk_enabled: true, auto_recycle_enabled: true, positive_junk_guard_mode: "enforce", restore_hold_mode: "enforce",
    reminder_hold_mode: "shadow", recycle_sibling_guard_mode: "shadow", given_lead_context_mode: "on", given_lead_context_pilot_ids: [], call_quality_enforced: false
  });
  state.heartbeats = [
    { function_name: "recycle-stale-leads", max_silence_minutes: 30, last_succeeded_at: iso(NOW - 5 * MIN) },
    { function_name: "check-lead-reminders", max_silence_minutes: 120, last_succeeded_at: iso(NOW - 40 * MIN) },
    { function_name: "db-backup", max_silence_minutes: 1560, last_succeeded_at: iso(NOW - 300 * MIN) },
    { function_name: "backup-to-google-sheets", max_silence_minutes: 1500, last_succeeded_at: iso(NOW - 500 * MIN) }
  ];
  state.backups = [{ run_at: iso(NOW - 500 * MIN), status: "SUCCESS" }];
  state.anomalyRows = [];
  state.staff = [
    { id: "e-on", name: "Olivia", is_active: true, role: "employee", department: "sales", created_at: "2026-09-01T05:00:00Z" },
    { id: "e-late", name: "Liam", is_active: true, role: "employee", department: "sales", created_at: "2026-09-01T05:00:00Z" },
    { id: "e-leave", name: "Leah", is_active: true, role: "employee", department: "sales", created_at: "2026-09-01T05:00:00Z" },
    { id: String(state.employee.id), name: "Admin", is_active: true, role, department: null, created_at: "2026-09-01T05:00:00Z" }
  ];
  state.attendanceByDate = [
    { employee_id: "e-on", date: "2026-11-20", shift_start_at: IST("2026-11-20T10:31:00"), shift_end_at: null, attendance_type: "FULL_DAY" },
    { employee_id: "e-late", date: "2026-11-20", shift_start_at: IST("2026-11-20T10:52:00"), shift_end_at: null, attendance_type: "FULL_DAY" },
    // Earlier working days (Tue 17 is the weekly off), so nobody trips the 3-working-day no-shift check.
    ...["2026-11-19", "2026-11-18", "2026-11-16"].flatMap((d) =>
      ["e-on", "e-late"].map((id) => ({ employee_id: id, date: d, shift_start_at: IST(`${d}T10:30:00`), shift_end_at: IST(`${d}T18:35:00`), attendance_type: "FULL_DAY" }))
    )
  ];
  state.attendanceRows = [
    { employee_id: "e-on", date: "2026-11-20" },
    { employee_id: "e-late", date: "2026-11-20" },
    ...["2026-11-19", "2026-11-18", "2026-11-16"].flatMap((d) => ["e-on", "e-late"].map((id) => ({ employee_id: id, date: d })))
  ];
  state.leave = [{ employee_id: "e-leave", start_date: "2026-11-18", end_date: "2026-11-24" }];
  state.cqAll = { estimated: false, employees: [{ employee_id: "e-on", by_card_type: { LEAD: { dial_clicks: 40, genuine_score: 86 }, DATA: { dial_clicks: 0, genuine_score: null } } }] };
  state.clicks = [{ clicked_at: iso(NOW - 10 * MIN), click_type: "CALL" }, { clicked_at: iso(NOW - DAY - 10 * MIN), click_type: "CALL" }];
  state.activities = [{ created_at: iso(NOW - 12 * MIN), activity_type: "STATUS_UPDATE" }];
  state.recycles = [iso(NOW - 30 * MIN)];
  state.visits = [{ created_at: iso(NOW - 50 * MIN), event_type: "VISIT" }];
}

function needsAction() {
  state.heartbeats[0].last_succeeded_at = iso(NOW - 35 * MIN); // sweep late: red
  state.anomalyRows = [{ source: "page:/leads", severity: "warning" }];
  state.transfers = [{ id: "t1" }];
}


const json = (b: unknown, status = 200) => ({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(b) });
const TEAM = {
  me: "Fake Admin Person",
  members: [
    { employee_id: "e-on", calls: [12, 9], results: [9, 6], pending: 2, missed: 1 },
    { employee_id: "e-late", calls: [3, 5], results: [1, 4], pending: 1 },
    { employee_id: "e-leave", calls: [0, 0], results: [0, 0], pending: 0 }
  ],
  engine: { added: [14, 11], assigned: [20, 18], unowned: 3 },
  to_verify: { visits: 1, bookings: 0 }
};
async function teamRpc(context: BrowserContext, mode: "ok" | "missing" | "refused") {
  await context.route(`${FAKE_SUPABASE}/rest/v1/rpc/get_admin_team_today`, (route) =>
    route.fulfill(mode === "ok" ? json(TEAM) : mode === "missing" ? json({ code: "PGRST202", message: "Could not find the function" }, 404) : json({ code: "42501", message: "not allowed" }, 403))
  );
}
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);


// ---- Sticky footer (2026-11-30): short content -> the footer sits at the bottom of the screen; long content -> after
// the content, at the very end. Never fixed, never covering anything, no side scroll. Fake data. ----
const FSHOTS = "C:/work/reports/footer_bottom";
fs.mkdirSync(FSHOTS, { recursive: true });
const FSIZES = { "desktop-chromium": [[1366, 768]], other: [[375, 667], [390, 844]] } as const;

async function footerChecks(page: Page, name: string, project: string, expectShort: boolean | null) {
  const sizes = project === "desktop-chromium" ? FSIZES["desktop-chromium"] : FSIZES.other;
  for (const [w, h] of sizes) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(500);
    const f = page.getByTestId("app-footer").first();
    await expect(f).toBeAttached();
    const m = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="app-footer"]') as HTMLElement;
      const r = el.getBoundingClientRect();
      // an aria-hidden spacer after the footer (room for a floating button) is allowed
      const spacer = Array.from(document.querySelectorAll("[aria-hidden=true]")).filter((e) => e.getBoundingClientRect().top + window.scrollY >= r.bottom + window.scrollY - 1 && getComputedStyle(e).position !== "fixed" && !e.closest("[data-testid=app-backdrop]")).reduce((n, e) => n + e.getBoundingClientRect().height, 0);
      const docH = document.documentElement.scrollHeight - Math.round(spacer);
      return { pos: getComputedStyle(el).position, bottom: Math.round(r.bottom + window.scrollY), docH, vh: window.innerHeight, sideScroll: document.documentElement.scrollWidth > window.innerWidth + 1, after: Array.from(document.querySelectorAll("body *")).filter((e) => { const q = e.getBoundingClientRect(); return q.height > 0 && q.bottom + window.scrollY > r.bottom + window.scrollY + 2 && getComputedStyle(e).position !== "fixed" && !e.closest("[data-testid=app-backdrop]") && !e.closest("[aria-hidden=true]") && !e.querySelector("[data-testid=app-footer]"); }).slice(0, 3).map((e) => e.tagName + "." + String((e as HTMLElement).className).slice(0, 60) + ":" + Math.round(e.getBoundingClientRect().bottom + window.scrollY)).join(" | ") };
    });
    expect(m.pos, `${name} ${w}x${h}`).not.toBe("fixed");
    expect(m.sideScroll, `${name} ${w}x${h} side scroll`).toBe(false);
    expect(Math.abs(m.docH - m.bottom), `${name} ${w}x${h}: footer is the last thing on the page (page ${m.docH}, footer ends ${m.bottom}, after: ${m.after})`).toBeLessThanOrEqual(2);
    const short = m.docH <= m.vh + 2;
    if (expectShort !== null) expect(short, `${name} ${w}x${h}: ${expectShort ? "short" : "long"} content`).toBe(expectShort);
    if (short) expect(Math.abs(m.bottom - m.vh), `${name} ${w}x${h}: footer at the bottom of the screen`).toBeLessThanOrEqual(2);
    // nothing sits on top of the footer once it is in view
    await f.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    const covered = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="app-footer"]') as HTMLElement;
      const r = el.getBoundingClientRect();
      const y = Math.min(window.innerHeight - 2, r.top + r.height / 2);
      const hit = document.elementFromPoint(r.left + r.width / 2, y);
      return !!hit && !el.contains(hit) && !hit.contains(el);
    });
    expect(covered, `${name} ${w}x${h}: footer not covered`).toBe(false);
    // short page: the whole page; long page: the screen at the end of the page (footer in view)
    await page.screenshot({ path: `${FSHOTS}/${name}-${w}x${h}.png`, fullPage: m.docH < 12000 });
  }
}
async function employeePage(context: BrowserContext, page: Page, path: string, tweak?: (s: MockState) => void) {
  const st = await mockSupabase(context);
  tweak?.(st);
  await page.goto(path);
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" }).catch(() => undefined);
  await page.waitForTimeout(2000);
  return st;
}

test("footer: Admin Home (long)", async ({ page, context }, info) => {
  await setup(context, page);
  needsAction();
  await teamRpc(context, "ok");
  await page.goto("/admin");
  await expect(page.getByTestId("admin-home-v3")).toBeVisible();
  await page.waitForTimeout(1500);
  await footerChecks(page, "admin-home-long", info.project.name, false);
});
test("footer: Employee Home (long)", async ({ page, context }, info) => {
  await employeePage(context, page, "/", (s) => { s.settings.employee_home_mode = "on"; });
  await expect(page.getByTestId("home3")).toBeVisible();
  await footerChecks(page, "employee-home-long", info.project.name, false);
});
test("footer: leads list long and empty", async ({ page, context }, info) => {
  await employeePage(context, page, "/leads");
  await expect(page.locator("#lead-card-lead-01")).toBeVisible();
  await footerChecks(page, "leads-long", info.project.name, false);
});
test("footer: leads list empty (short)", async ({ page, context }, info) => {
  await employeePage(context, page, "/leads", (s) => { s.leads.length = 0; });
  await footerChecks(page, "leads-empty", info.project.name, null);
});
test("footer: data list long and empty", async ({ page, context }, info) => {
  await employeePage(context, page, "/data");
  await expect(page.locator("#data-card-data-01")).toBeVisible();
  await footerChecks(page, "data-long", info.project.name, false);
});
test("footer: data list empty (short)", async ({ page, context }, info) => {
  await employeePage(context, page, "/data", (s) => { s.data.length = 0; });
  await footerChecks(page, "data-empty", info.project.name, null);
});
test("footer: HR page", async ({ page, context }, info) => {
  await employeePage(context, page, "/hr", (s) => { s.employee.role = "hr"; });
  await footerChecks(page, "hr", info.project.name, null);
});
test("footer: tickets (short page)", async ({ page, context }, info) => {
  await employeePage(context, page, "/tickets");
  await footerChecks(page, "tickets", info.project.name, null);
});

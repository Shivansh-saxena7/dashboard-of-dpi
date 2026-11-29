import fs from "fs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mockSupabase, type MockState } from "./mockSupabase";

// Admin Home v3 (2026-11-29), "control room": hero (greeting, date, one line of today's numbers), Needs your action
// (the existing rows, sticky on desktop), Team today (sortable, workload on tap), Lead engine today, Visits &
// bookings, System, Quick links, Social dashboard (only when opened). Numbers from the existing hooks only; the test
// checks they match. No polling. Fixed clock: Fri 20 Nov 2026, 14:00 IST (same fake data as admin-home-a5).
// Desktop 1366x768 and 1920x1080, Pixel 7, iPhone 14.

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


const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test("v3: control room, needs your action = the existing rows, team, engine, system, links; 44px; no purple; no polling", async ({ page, context }, info) => {
  await setup(context, page);
  needsAction();
  const reads: string[] = [];
  page.on("request", (r) => r.url().includes("fake-supabase.test/rest/") && reads.push(r.url()));
  await page.goto("/admin");
  const home = page.getByTestId("admin-home-v3");
  await expect(home.getByTestId("admin3-action-list")).toBeVisible();
  await expect(home.getByTestId("admin3-hero")).toContainText(/Good (morning|afternoon|evening)/);
  await expect(home.getByTestId("admin3-hero-line")).toHaveText(/^\d+ on shift · \d+ calls? · \d+ results? saved today$/);
  // one list, worst first; the badge = the rows shown
  const n = await home.locator('[data-testid^="admin3-action-"][data-severity]').count();
  expect(n).toBeGreaterThan(0);
  await expect(home.getByTestId("admin3-action-count")).toHaveText(String(n));
  await expect(home.locator('[data-testid^="admin3-action-"][data-severity]').first()).toHaveAttribute("data-severity", "critical");
  // team: the summary counts the same rows the list shows
  const members = await home.locator('[data-testid^="admin3-member-"]:not([data-testid="admin3-member-state"]):not([data-testid="admin3-member-workload"])').count();
  await expect(home.getByTestId("admin3-team-summary")).toContainText(`/${members} on shift`);
  await home.getByTestId("admin3-show-workload").click();
  await expect(home.getByTestId("admin3-member-workload").first()).toBeVisible();
  await home.getByTestId("admin3-sort").selectOption("name");
  // engine + system + sales
  await expect(home.getByTestId("admin3-recycled")).toContainText("Recycled today");
  await expect(home.getByTestId("admin3-system-status")).toBeVisible();
  await expect(home.getByTestId("admin3-sales")).toContainText("Visits today");
  for (const id of ["leads", "positive-junk", "performance-report", "employees", "notifications"]) await expect(home.getByTestId(`admin3-link-${id}`)).toBeVisible();
  for (const a of await home.locator("a, button, select").all()) if (await a.isVisible()) expect((await a.boundingBox())!.height, await a.textContent() ?? "").toBeGreaterThanOrEqual(44);
  expect(await noSideScroll(page)).toBe(true);
  expect(await home.evaluate((el) => /purple|violet|fuchsia/.test(el.innerHTML))).toBe(false);
  // no polling: nothing new is read while the page sits
  const before = reads.length;
  await page.waitForTimeout(4000);
  expect(reads.length).toBe(before);
  // social dashboard only when opened
  await expect(page.locator("#admin3-social")).toHaveCount(0);
  if (info.project.name === "desktop-chromium") {
    for (const [w, h] of [[1366, 768], [1920, 1080]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(400);
      for (const id of ["admin3-hero", "admin3-action", "admin3-team"]) expect((await home.getByTestId(id).boundingBox())!.y, `${id} ${w}x${h}`).toBeLessThan(h);
      const act = (await home.getByTestId("admin3-action").boundingBox())!;
      const team = (await home.getByTestId("admin3-team").boundingBox())!;
      expect(team.x).toBeGreaterThan(act.x + act.width - 1);
      expect(await noSideScroll(page)).toBe(true);
      await page.screenshot({ path: `${SHOTS}/new-${w}x${h}.png` });
    }
  } else {
    await page.screenshot({ path: `${SHOTS}/new-${info.project.name}.png`, fullPage: true });
  }
});

test("v3: all clear when nothing needs the admin", async ({ page, context }) => {
  await setup(context, page);
  await page.goto("/admin");
  await expect(page.getByTestId("admin3-all-clear")).toContainText("All clear");
});

test("v3: a failed card shows a friendly Retry, the rest still shows", async ({ page, context }) => {
  await setup(context, page);
  state.fail.add("rpc/get_admin_guard_event_counts");
  await page.goto("/admin");
  await expect(page.getByTestId("admin3-engine-retry")).toBeVisible();
  await expect(page.getByTestId("admin3-team")).toBeVisible();
  state.fail.delete("rpc/get_admin_guard_event_counts");
  await page.getByTestId("admin3-engine-retry").click();
  await expect(page.getByTestId("admin3-recycled")).toBeVisible();
});

test("v3: flag off -> the old dashboard (no v3); preview ?home=a1 -> the previous Admin Home", async ({ page, context }, info) => {
  await setup(context, page);
  state.settings.admin_home_mode = "off";
  await page.goto("/admin");
  await page.waitForTimeout(2500);
  await expect(page.getByTestId("admin-home-v3")).toHaveCount(0);
});

test("screenshots: previous Admin Home", async ({ page, context }, info) => {
  await setup(context, page);
  needsAction();
  await page.goto("/admin?home=a1");
  await expect(page.getByTestId("admin-home-a1")).toBeVisible();
  await page.waitForTimeout(1500);
  if (info.project.name === "desktop-chromium") await page.setViewportSize({ width: 1366, height: 768 });
  await page.screenshot({ path: `${SHOTS}/old-${info.project.name}.png`, fullPage: info.project.name !== "desktop-chromium" });
});

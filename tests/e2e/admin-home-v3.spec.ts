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

test("v3 round 2: KPIs = board sums, priority inbox, team board filters + expand, engine, links; 44px; no purple; no polling", async ({ page, context }, info) => {
  await setup(context, page);
  needsAction();
  await teamRpc(context, "ok");
  const reads: string[] = [];
  page.on("request", (r) => r.url().includes("fake-supabase.test/rest/") && reads.push(r.url()));
  await page.goto("/admin");
  const home = page.getByTestId("admin-home-v3");
  await expect(home.getByTestId("admin3-greeting")).toHaveText(/^Good (morning|afternoon|evening), Fake$/);
  // KPIs: calls / results / pending are the sums of the board rows (team members only)
  await expect(home.getByTestId("admin3-kpi-calls-value").locator("[data-value]")).toHaveAttribute("data-value", "15");
  await expect(home.getByTestId("admin3-kpi-results-value").locator("[data-value]")).toHaveAttribute("data-value", "10");
  await expect(home.getByTestId("admin3-kpi-pending-value").locator("[data-value]")).toHaveAttribute("data-value", "3");
  await expect(home.getByTestId("admin3-kpi-calls")).toContainText("vs yesterday");
  // round 4: default filter All, donut, tinted cards, system banner
  await expect(home.getByTestId("admin3-filter-all")).toHaveAttribute("aria-pressed", "true");
  await expect(home.getByTestId("admin3-donut")).toBeVisible();
  await expect(home.getByTestId("admin3-system-banner")).toBeVisible();
  for (const [id, tint] of [["admin3-action", "amber"], ["admin3-team", "gold"], ["admin3-engine", "green"], ["admin3-sales", "champagne"], ["admin3-links", "champagne"]] as const) await expect(home.getByTestId(id)).toHaveAttribute("data-tint", tint);
  // priority inbox: worst first, badge = rows
  const actions = home.locator('[data-testid^="admin3-action-"][data-severity]');
  await expect(actions.first()).toHaveAttribute("data-severity", "critical");
  await expect(home.getByTestId("admin3-action-count")).toHaveText(String(await actions.count()));
  // team board: numbers per row, attention first, filters, expand
  const rowOn = home.getByTestId("admin3-row-e-on");
  await expect(rowOn.getByTestId("admin3-row-numbers")).toContainText("12 calls");
  await expect(rowOn.getByTestId("admin3-row-numbers")).toContainText("2 pending");
  const rows = home.locator('[data-testid^="admin3-row-e-"][data-attention]');
  const flags = await rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-attention")));
  expect(flags.indexOf("0") === -1 || flags.lastIndexOf("1") < flags.indexOf("0")).toBe(true); // attention rows first
  // on shift = started (on time + late): tile, header and chip agree
  await expect(home.getByTestId("admin3-kpi-on_shift-value").locator("[data-value]")).toHaveAttribute("data-value", "2");
  await expect(home.getByTestId("admin3-team-summary")).toContainText("2/3 on shift");
  await expect(home.getByTestId("admin3-filter-on_shift")).toContainText("2");
  await expect(home.getByTestId("admin3-kpi-missed-value").locator("[data-value]")).toHaveAttribute("data-value", "1");
  await expect(rowOn.getByTestId("admin3-row-numbers")).toContainText("1 missed");
  for (const [f, n] of [["on_shift", 2], ["late", 1], ["on_leave", 1], ["all", 3]] as const) {
    await home.getByTestId(`admin3-filter-${f}`).click();
    await expect(rows).toHaveCount(n);
  }
  await home.getByTestId("admin3-row-toggle-e-on").click();
  await expect(home.getByTestId("admin3-row-detail-e-on")).toContainText("Open leads");
  // engine extras from the same call
  await expect(home.getByTestId("admin3-engine-extra")).toContainText("Added today");
  await expect(home.getByTestId("admin3-to-verify")).toContainText("To verify: 1 visit · 0 bookings");
  for (const id of ["leads", "positive-junk", "performance-report", "employees", "notifications"]) await expect(home.getByTestId(`admin3-link-${id}`)).toBeVisible();
  for (const a of await home.locator("a, button, select").all()) if (await a.isVisible()) expect((await a.boundingBox())!.height, (await a.textContent()) ?? "").toBeGreaterThanOrEqual(44);
  expect(await noSideScroll(page)).toBe(true);
  expect(await home.evaluate((el) => /purple|violet|fuchsia/.test(el.innerHTML))).toBe(false);
  // no polling
  await page.waitForTimeout(1500);
  const before = reads.length;
  await page.waitForTimeout(4000);
  expect(reads.length).toBe(before);
  await expect(page.locator("#admin3-social")).toHaveCount(0);
  await home.getByTestId("admin3-row-toggle-e-on").click();
  if (info.project.name === "desktop-chromium") {
    for (const [w, h] of [[1366, 768], [1920, 1080]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(500);
      for (const id of ["admin3-hero", "admin3-action", "admin3-team"]) expect((await home.getByTestId(id).boundingBox())!.y, `${id} ${w}x${h}`).toBeLessThan(h);
      const act = (await home.getByTestId("admin3-action").boundingBox())!;
      const team = (await home.getByTestId("admin3-team").boundingBox())!;
      expect(team.x).toBeGreaterThan(act.x + act.width - 1);
      expect(Math.abs(team.height - act.height)).toBeLessThan(4); // equal-height cards in a row
      expect(await noSideScroll(page)).toBe(true);
      await page.screenshot({ path: `${SHOTS}/r4-${w}x${h}.png` });
      await page.screenshot({ path: `${SHOTS}/r4-${w}x${h}-full.png`, fullPage: true });
    }
  } else {
    await page.screenshot({ path: `${SHOTS}/r4-${info.project.name}.png`, fullPage: true });
  }
});

for (const mode of ["missing", "refused"] as const) {
  test(`v3 round 2: team numbers ${mode} -> shift + workload with "—", nothing breaks`, async ({ page, context }) => {
    await setup(context, page);
    await teamRpc(context, mode);
    await page.goto("/admin");
    const home = page.getByTestId("admin-home-v3");
    await expect(home.getByTestId("admin3-numbers-off")).toBeVisible();
    // no empty metrics: no pending tile, no calls/pending chips, no results/calls bar, no "—"
    for (const k of ["calls", "results", "pending", "missed"]) await expect(home.getByTestId(`admin3-kpi-${k}`)).toHaveCount(0); // hidden, never a wrong 0
    await expect(home.getByTestId("admin3-kpi-on_shift")).toBeVisible();
    await expect(home.getByTestId("admin3-row-e-on").getByTestId("admin3-row-numbers")).toContainText("overdue");
    await expect(home.getByTestId("admin3-row-e-on").getByTestId("admin3-row-numbers")).not.toContainText("calls");
    await expect(home.getByTestId("admin3-row-e-on").getByTestId("admin3-row-numbers")).not.toContainText("missed");
    await expect(home.getByTestId("admin3-team")).not.toContainText("—");
    await expect(home.getByTestId("admin3-team")).not.toContainText("Results / calls");
    await expect(home.getByTestId("admin3-row-e-on").getByTestId("admin3-row-state")).toBeVisible();
    await expect(home.getByTestId("admin3-greeting")).toHaveText(/^Good (morning|afternoon|evening)$/);
    await expect(home.getByTestId("admin3-engine-extra")).toHaveCount(0);
  });
}

test("v3: all clear when nothing needs the admin", async ({ page, context }) => {
  await setup(context, page);
  await teamRpc(context, "ok");
  await page.goto("/admin");
  await expect(page.getByTestId("admin3-all-clear")).toContainText("All clear");
});

test("v3: a failed card shows a friendly Retry, the rest still shows", async ({ page, context }) => {
  await setup(context, page);
  await teamRpc(context, "ok");
  state.fail.add("rpc/get_admin_guard_event_counts");
  await page.goto("/admin");
  await expect(page.getByTestId("admin3-engine-retry")).toBeVisible();
  await expect(page.getByTestId("admin3-team")).toBeVisible();
  state.fail.delete("rpc/get_admin_guard_event_counts");
  await page.getByTestId("admin3-engine-retry").click();
  await expect(page.getByTestId("admin3-recycled")).toBeVisible();
});

test("v3: flag off -> the old dashboard (no v3)", async ({ page, context }) => {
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

for (const [w, h] of [[375, 667], [390, 844]] as const) {
  test(`phone ${w}x${h}: KPIs 2 columns, filter chips one scrollable row, no empty metrics on leave, no side scroll, 44px`, async ({ page, context }, info) => {
    test.skip(info.project.name === "desktop-chromium", "phone sizes");
    await setup(context, page);
    needsAction();
    await teamRpc(context, "ok");
    await page.setViewportSize({ width: w, height: h });
    await page.goto("/admin");
    const home = page.getByTestId("admin-home-v3");
    await expect(home.getByTestId("admin3-kpi-pending-value").locator("[data-value]")).toHaveAttribute("data-value", "3");
    await expect(home.getByTestId("admin3-row-e-on").getByTestId("admin3-row-numbers")).toContainText("12 calls");
    const tiles = await home.locator('[data-testid^="admin3-kpi-"]:not([data-testid$="-value"])').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: Math.round(r.x), w: Math.round(r.width) })));
    expect(new Set(tiles.slice(0, 4).map((t) => t.x)).size).toBe(2); // 2 columns
    if (tiles.length % 2 === 1) expect(tiles[tiles.length - 1].w).toBeGreaterThan(tiles[0].w * 1.8); // lone last tile full width
    const chipYs = await home.locator('[data-testid^="admin3-filter-"]:not([data-testid="admin3-filters"])').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().y)));
    expect(new Set(chipYs).size).toBe(1); // one row
    const sortBox = (await home.getByTestId("admin3-sort").boundingBox())!;
    expect(Math.abs(sortBox.y - chipYs[0])).toBeLessThan(6); // sort sits on the same row
    await expect(home.getByTestId("admin3-row-e-leave").getByTestId("admin3-row-numbers")).toHaveCount(0);
    await expect(home.getByTestId("admin3-row-e-leave")).not.toContainText("calls");
    for (const a of await home.locator("a, button, select").all()) if (await a.isVisible()) expect((await a.boundingBox())!.height, (await a.textContent()) ?? "").toBeGreaterThanOrEqual(44);
    expect(await noSideScroll(page)).toBe(true);
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${SHOTS}/r4-${info.project.name}-${w}x${h}.png`, fullPage: true });
  });
}

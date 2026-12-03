// Admin notification WhatsApp spec: built from the Admin Home v3 fake-data setup (same helpers).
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


// ---- Admin notification WhatsApp (2026-12-03): Open + WhatsApp per row, preview sheet, wa.me link, Add number,
// combined message + queue, number validation on the Employees page, role check. Fake data only. ----
const WSHOTS = "C:/work/reports/admin_notification_whatsapp";
fs.mkdirSync(WSHOTS, { recursive: true });
const E_A = "11111111-1111-4111-8111-111111111111";
const E_B = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";
const at = (minAgo: number) => iso(NOW - minAgo * MIN);
const ROWS = [
  { id: 101, employee_id: E_A, employee_name: "Fake Alpha Person", type: "LEAD_ASSIGNED", title: "New lead", message: "A lead was assigned", created_at: at(5), is_read: false, related_lead_id: LEAD },
  { id: 102, employee_id: E_A, employee_name: "Fake Alpha Person", type: "CALL_OUTCOME_MISSING", title: "Result missing", message: "Save the result", created_at: at(15), is_read: false, related_lead_id: null },
  { id: 103, employee_id: E_A, employee_name: "Fake Alpha Person", type: "CALL_OUTCOME_MISSING", title: "Result missing", message: "Save the result", created_at: at(25), is_read: false, related_lead_id: null },
  { id: 104, employee_id: E_B, employee_name: "Fake Beta Person", type: "RECYCLE_TOMORROW", title: "Recycle tomorrow", message: "Leads recycle tomorrow", created_at: at(35), is_read: true, related_lead_id: null }
];
async function waMocks(context: BrowserContext, mode: "ok" | "missing", numbers: Record<string, string> = { [E_A]: "919876543210" }) {
  const sets: unknown[] = [];
  await context.route(`${FAKE_SUPABASE}/rest/v1/notification*`, (route) => {
    if (route.request().method() === "HEAD") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-range": `0-0/${ROWS.length}` }, body: "" });
    return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*", "content-range": `0-${ROWS.length - 1}/${ROWS.length}` }, body: JSON.stringify(ROWS) });
  });
  await context.route(`${FAKE_SUPABASE}/rest/v1/rpc/get_admin_employee_whatsapp`, (route) =>
    route.fulfill(mode === "ok" ? json(Object.entries(numbers).map(([employee_id, whatsapp_number]) => ({ employee_id, whatsapp_number }))) : json({ code: "PGRST202", message: "Could not find the function" }, 404))
  );
  await context.route(`${FAKE_SUPABASE}/rest/v1/rpc/set_admin_employee_whatsapp`, (route) => {
    sets.push(route.request().postDataJSON());
    return route.fulfill(json(1));
  });
  return sets;
}
const noSide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test("WhatsApp: row buttons, preview with name + number + editable message, wa.me link, Copy, opened mark; 44px; no side scroll", async ({ page, context }, info) => {
  await setup(context, page);
  await waMocks(context, "ok");
  await page.goto("/admin/notifications");
  const btn = page.getByTestId("wa-btn-101");
  await expect(btn).toHaveText(/WhatsApp/);
  await expect(page.getByTestId("wa-btn-104")).toHaveText(/Add number/);
  await expect(page.getByTestId("wa-open-item-101")).toBeVisible();
  await btn.click();
  const sheet = page.getByTestId("wa-sheet");
  await expect(sheet.getByTestId("wa-name")).toHaveText("Fake Alpha Person");
  await expect(sheet.getByTestId("wa-number")).toHaveText("+91 98765 43210");
  const text = await sheet.getByTestId("wa-text").inputValue();
  expect(text).toContain("Hi Fake,");
  expect(text).toContain("1 new lead assigned to you");
  expect(text).toContain(`https://dashboard.divyapadma.com/leads?openLead=${LEAD}`);
  expect(text).not.toMatch(/Fake Lead|9000\d{6}/); // never a customer's name or number
  await sheet.getByTestId("wa-text").fill(text + "\nThanks");
  const href = await sheet.getByTestId("wa-open").getAttribute("href");
  expect(href).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
  expect(decodeURIComponent(href!.split("text=")[1])).toContain("Thanks");
  for (const b of await sheet.locator("a, button").all()) if (await b.isVisible()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: `${WSHOTS}/preview-${info.project.name}.png` });
  await context.route("https://wa.me/**", (r) => r.fulfill({ status: 200, body: "ok" }));
  const popup = page.waitForEvent("popup").catch(() => null);
  await sheet.getByTestId("wa-open").click();
  await (await popup)?.close();
  await page.getByTestId("wa-sheet").getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByTestId("wa-opened-101")).toContainText("WhatsApp opened ✓");
  // called-no-result: two of them today -> count 2, list link
  await page.getByTestId("wa-btn-102").click();
  const t2 = await page.getByTestId("wa-text").inputValue();
  expect(t2).toContain("2 calls have no result saved");
  expect(t2).toContain("https://dashboard.divyapadma.com/leads?filter=pending-result");
  await page.getByTestId("wa-sheet").getByRole("button", { name: "Close", exact: true }).click();
  expect(await noSide(page)).toBe(true);
  await page.screenshot({ path: `${WSHOTS}/list-${info.project.name}.png`, fullPage: true });
});

test("WhatsApp: no number -> Add number; a wrong number shows a clear error; a right one saves with +91 and opens the preview", async ({ page, context }) => {
  await setup(context, page);
  const sets = await waMocks(context, "ok");
  await page.goto("/admin/notifications");
  await page.getByTestId("wa-btn-104").click();
  const sheet = page.getByTestId("wa-sheet");
  await sheet.getByTestId("wa-add-input").fill("51234");
  await sheet.getByTestId("wa-add-save").click();
  await expect(sheet.getByTestId("wa-add-error")).toHaveText("Enter a 10-digit mobile number starting with 6, 7, 8 or 9.");
  expect(sets.length).toBe(0);
  await sheet.getByTestId("wa-add-input").fill("70000 11111");
  await sheet.getByTestId("wa-add-save").click();
  await expect(sheet.getByTestId("wa-number")).toHaveText("+91 70000 11111");
  expect(sets).toEqual([{ p_items: [{ employee_id: E_B, number: "917000011111" }] }]);
  const t = await sheet.getByTestId("wa-text").inputValue();
  expect(t).toContain("1 lead goes back to the pool tomorrow");
  expect(t).toContain("https://dashboard.divyapadma.com/leads?filter=recycling-tomorrow");
});

test("WhatsApp: Send all = one combined message per employee; queue moves with Next", async ({ page, context }, info) => {
  await setup(context, page);
  await waMocks(context, "ok", { [E_A]: "919876543210", [E_B]: "917000011111" });
  await page.goto("/admin/notifications");
  await page.getByTestId("wa-queue-start").click();
  const sheet = page.getByTestId("wa-sheet");
  await expect(sheet.getByTestId("wa-name")).toHaveText("Fake Alpha Person");
  const t = await sheet.getByTestId("wa-text").inputValue();
  expect(t).toContain("today's updates:");
  expect(t).toContain("2 calls have no result saved");
  expect(t).toContain("1 new lead assigned to you");
  expect(t.indexOf("no result")).toBeLessThan(t.indexOf("new lead")); // worst first
  await page.screenshot({ path: `${WSHOTS}/combined-${info.project.name}.png` });
  await sheet.getByTestId("wa-next").click();
  await expect(sheet.getByTestId("wa-name")).toHaveText("Fake Beta Person");
  await expect(sheet.getByTestId("wa-next")).toHaveCount(0);
});

test("WhatsApp: functions not in the database -> buttons disabled with a clear message, page still works", async ({ page, context }) => {
  await setup(context, page);
  await waMocks(context, "missing");
  await page.goto("/admin/notifications");
  await expect(page.getByTestId("wa-bar-off")).toHaveText("WhatsApp numbers are not set up yet.");
  await expect(page.getByTestId("wa-btn-101")).toBeDisabled();
  await expect(page.getByTestId("wa-open-item-101")).toBeEnabled();
});

test("Employees page: WhatsApp numbers box, wrong number error, Save all with +91", async ({ page, context }, info) => {
  await setup(context, page);
  state.staff = [
    { id: E_A, name: "Fake Alpha Person", is_active: true, role: "employee", department: "sales", created_at: "2026-09-01T05:00:00Z" },
    { id: E_B, name: "Fake Beta Person", is_active: true, role: "employee", department: "sales", created_at: "2026-09-01T05:00:00Z" }
  ] as never;
  const sets = await waMocks(context, "ok");
  await page.goto("/admin/employees");
  await page.getByTestId("wa-numbers-toggle").click();
  await expect(page.getByTestId(`wa-num-input-${E_A}`)).toHaveValue("9876543210");
  await page.getByTestId(`wa-num-input-${E_B}`).fill("12345");
  await page.getByTestId("wa-num-save-all").click();
  await expect(page.getByTestId(`wa-num-error-${E_B}`)).toHaveText("Enter a 10-digit mobile number starting with 6, 7, 8 or 9.");
  expect(sets.length).toBe(0);
  await page.getByTestId(`wa-num-input-${E_B}`).fill("+91 80000 22222");
  await page.getByTestId(`wa-num-input-${E_A}`).fill("9000033333");
  await page.getByTestId("wa-num-save-all").click();
  await expect(page.getByTestId("wa-num-note")).toHaveText("Saved 2 numbers.");
  expect(sets).toEqual([{ p_items: [{ employee_id: E_A, number: "919000033333" }, { employee_id: E_B, number: "918000022222" }] }]);
  expect(await noSide(page)).toBe(true);
  await page.screenshot({ path: `${WSHOTS}/employees-${info.project.name}.png` });
});

test("role check: a non-admin never sees the WhatsApp tools", async ({ page, context }) => {
  await setup(context, page);
  (state.employee as Record<string, unknown>).role = "employee";
  await waMocks(context, "ok");
  await page.goto("/admin/notifications");
  await page.waitForTimeout(2500);
  await expect(page.getByTestId("wa-bar")).toHaveCount(0);
  await expect(page.getByTestId("wa-btn-101")).toHaveCount(0);
});

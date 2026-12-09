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


// ---- Admin notification WhatsApp (2026-12-03, v3: live counts). Every message comes from the mocked
// get_admin_employee_pending (fake data), never from notification rows. Fake data only. ----
const WSHOTS = "C:/work/reports/admin_notification_whatsapp";
fs.mkdirSync(WSHOTS, { recursive: true });
const E_A = "11111111-1111-4111-8111-111111111111";
const E_B = "22222222-2222-4222-8222-222222222222";
const E_C = "55555555-5555-4555-8555-555555555555";
const LEAD = "33333333-3333-4333-8333-333333333333";
const DATA = "66666666-6666-4666-8666-666666666666";
const DIV = "━".repeat(18);
const at = (minAgo: number) => iso(NOW - minAgo * MIN);
// Notification rows: their own text / counts are deliberately different from the live counts below.
const ROWS = [
  { id: 101, employee_id: E_A, employee_name: "Fake Alpha Person", type: "LEAD_ASSIGNED", title: "New lead", message: "5 leads were assigned", created_at: at(5), is_read: false, related_lead_id: LEAD },
  { id: 102, employee_id: E_A, employee_name: "Fake Alpha Person", type: "CALL_OUTCOME_MISSING", title: "Result missing", message: "Save the result", created_at: at(15), is_read: true, related_lead_id: null },
  { id: 104, employee_id: E_B, employee_name: "Fake Beta Person", type: "RECYCLE_TOMORROW", title: "Recycle tomorrow", message: "Leads recycle tomorrow", created_at: at(35), is_read: true, related_lead_id: null },
  { id: 105, employee_id: E_C, employee_name: "Fake Gamma Person", type: "LEAD_REMINDER", title: "Reminder", message: "Call back", created_at: at(45), is_read: false, related_lead_id: null }
];
// "calls need a result" comes from the sla rows (the page runs the Employee Home helpers): a lead called after its last result.
const pendingRow = (id: string) => [id, "CONNECTED", "FOLLOW_UP", null, 0, false, null, iso(NOW - 60 * MIN), null, iso(NOW - 2880 * MIN), iso(NOW - 180 * MIN), 1, iso(NOW - 60 * MIN), iso(NOW - 2880 * MIN), null];
// an untouched new lead the Employee Home queue calls "New"
const newRow = (id: string) => [id, "NEW", "LEADS", iso(NOW + 300 * MIN), 0, false, null, null, null, iso(NOW - 120 * MIN), null, 0, null, null, null];
const member = (id: string, name: string, o: Record<string, unknown> = {}) => ({
  employee_id: id, name, on_leave: false, not_called_again: [] as string[], new_data: [] as string[], due: [] as unknown[], missed: [] as string[], reminded: [] as string[], snooze: [] as string[], visits: [] as string[], sla: [] as unknown[], ...o
});
const LIVE = [
  member(E_A, "Fake Alpha Person", { not_called_again: ["99999999-9999-4999-8999-999999999991", "99999999-9999-4999-8999-999999999992"], sla: [pendingRow("77777777-7777-4777-8777-777777777771"), pendingRow("77777777-7777-4777-8777-777777777772"), newRow(LEAD)] }),
  member(E_B, "Fake Beta Person", { new_data: [DATA] }),
  member(E_C, "Fake Gamma Person")
];
async function waMocks(context: BrowserContext, mode: "ok" | "missing" | "live-off", numbers: Record<string, string> = { [E_A]: "919876543210" }, live: unknown[] = LIVE, rows: unknown[] = ROWS) {
  const sets: unknown[] = [];
  await context.route(`${FAKE_SUPABASE}/rest/v1/notification*`, (route) => {
    if (route.request().method() === "HEAD") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-range": `0-0/${rows.length}` }, body: "" });
    return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*", "content-range": `0-${rows.length - 1}/${rows.length}` }, body: JSON.stringify(rows) });
  });
  await context.route(`${FAKE_SUPABASE}/rest/v1/rpc/get_admin_employee_whatsapp`, (route) =>
    route.fulfill(mode === "missing" ? json({ code: "PGRST202", message: "Could not find the function" }, 404) : json(Object.entries(numbers).map(([employee_id, whatsapp_number]) => ({ employee_id, whatsapp_number }))))
  );
  await context.route(`${FAKE_SUPABASE}/rest/v1/rpc/get_admin_employee_pending`, (route) =>
    route.fulfill(mode === "ok" ? json({ generated_at: iso(NOW), members: live }) : json({ code: "PGRST202", message: "Could not find the function" }, 404))
  );
  await context.route(`${FAKE_SUPABASE}/rest/v1/rpc/set_admin_employee_whatsapp`, (route) => {
    sets.push(route.request().postDataJSON());
    return route.fulfill(json(1));
  });
  return sets;
}
const noSide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const words = (t: string) => t.split("\n").filter((l) => !l.startsWith("👉 ")).join("\n");

test("WhatsApp: a row opens the employee's LIVE message (not the notification's text); branded format; wa.me; Copy; opened mark; 44px", async ({ page, context }, info) => {
  await setup(context, page);
  await waMocks(context, "ok");
  await page.goto("/admin/notifications");
  const btn = page.getByTestId("wa-btn-102"); // a read, older row: still the live message
  await expect(btn).toHaveText(/WhatsApp/);
  await expect(page.getByTestId("wa-btn-104")).toHaveText(/Add number/);
  await expect(page.getByTestId("wa-btn-105")).toHaveText(/Nothing pending/);
  await expect(page.getByTestId("wa-btn-105")).toBeDisabled();
  await expect(page.getByTestId("wa-open-item-101")).toBeVisible();
  await btn.click();
  const sheet = page.getByTestId("wa-sheet");
  await expect(sheet.getByTestId("wa-name")).toHaveText("Fake Alpha Person");
  await expect(sheet.getByTestId("wa-number")).toHaveText("+91 98765 43210");
  const text = await sheet.getByTestId("wa-text").inputValue();
  const lines = text.split("\n");
  expect(lines.slice(0, 5)).toEqual(["🏡 *Divya Padma Infosystem LLP*", DIV, "Good afternoon, Fake 👋", "Your pending work as of *2:00 PM*", ""]);
  expect(lines.slice(5, 9)).toEqual(["📞 *2 calls need a result*", "Please save the result", "👉 https://dashboard.divyapadma.com/leads?filter=pending-result", ""]);
  expect(lines.slice(9, 13)).toEqual(["🔁 *2 leads not called again*", "These were not connected 3+ days ago. Please call again", "👉 https://dashboard.divyapadma.com/leads?filter=not-called-again", ""]);
  expect(lines.slice(13, 16)).toEqual(["🆕 *1 new lead*", "Please call this lead", `👉 https://dashboard.divyapadma.com/leads?openLead=${LEAD}`]);
  expect(lines.slice(-2)).toEqual([DIV, "Thank you, DPI CRM 🙏"]);
  expect(text).not.toContain("5 leads"); // nothing from the notification's own text
  expect(text).not.toContain("data record"); // count 0 -> no block
  expect(words(text)).not.toMatch(/today/i);
  expect(text).not.toMatch(/Fake Lead|9000\d{6}/);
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
  await expect(page.getByTestId("wa-opened-102")).toContainText("WhatsApp opened ✓");
  expect(await noSide(page)).toBe(true);
  await page.screenshot({ path: `${WSHOTS}/list-${info.project.name}.png`, fullPage: true });
});

test("freshness: 'as of' is the counts' own time; a tap re-reads counts older than 60 s ('Updating counts...'); a failed re-read builds nothing", async ({ page, context }, info) => {
  await setup(context, page);
  await waMocks(context, "ok", { [E_A]: "919876543210", [E_B]: "917000011111" });
  // Overrides the mock above: page-load reads are as of 1:55 PM; the next phase is slow (Updating...), as of 4:00 PM; then fails.
  // (Dev mode may read twice on load, so counts are compared with the count after load.)
  let phase: "load" | "later" | "fail" = "load";
  const calls: number[] = [];
  await context.route(`${FAKE_SUPABASE}/rest/v1/rpc/get_admin_employee_pending`, async (route) => {
    calls.push(calls.length + 1);
    if (phase === "load") return route.fulfill(json({ generated_at: iso(NOW - 5 * MIN), members: LIVE }));
    if (phase === "later") {
      await new Promise((r) => setTimeout(r, 1500));
      return route.fulfill(json({ generated_at: iso(NOW + 120 * MIN), members: LIVE }));
    }
    return route.fulfill(json({ code: "PGRST202", message: "Could not find the function" }, 404));
  });
  await page.goto("/admin/notifications");
  await expect(page.getByTestId(`wa-all-${E_A}`)).toContainText("5");
  const sheet = page.getByTestId("wa-sheet");
  await page.waitForTimeout(300);
  const base = calls.length;
  // Within 60 s: no new read; the message is as of the read (1:55 PM), not the page clock (2:00 PM).
  await page.getByTestId(`wa-all-${E_A}`).click();
  let t = await sheet.getByTestId("wa-text").inputValue();
  expect(t).toContain("Your pending work as of *1:55 PM*");
  expect(t).not.toContain("2:00 PM");
  expect(calls.length).toBe(base);
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  // Two hours later: the tap re-reads first (buttons show "Updating counts..."), then the message is as of 4:00 PM.
  phase = "later";
  await page.clock.setFixedTime(new Date(NOW + 120 * MIN));
  await page.getByTestId(`wa-all-${E_A}`).click();
  await expect(page.getByTestId("wa-bar-updating")).toHaveText("Updating counts...");
  await expect(page.getByTestId("wa-queue-start")).toBeDisabled();
  await expect(page.getByTestId("wa-queue-start")).toHaveText(/Updating counts.../);
  await page.screenshot({ path: `${WSHOTS}/updating-${info.project.name}.png` });
  t = await sheet.getByTestId("wa-text").inputValue();
  expect(t).toContain("Your pending work as of *4:00 PM*");
  expect(calls.length).toBe(base + 1);
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  // Stale again and the re-read fails: no message from the old counts, the friendly message instead.
  phase = "fail";
  await page.clock.setFixedTime(new Date(NOW + 240 * MIN));
  await page.getByTestId(`wa-all-${E_A}`).click();
  await expect(page.getByTestId("wa-bar-off")).toContainText("Live counts unavailable. Try again.");
  await expect(sheet).toHaveCount(0);
  expect(calls.length).toBe(base + 2);
});

test("WhatsApp: no number -> Add number; a wrong number shows a clear error; a right one saves with +91; one data record -> its deep link", async ({ page, context }) => {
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
  expect(t).toContain(`📋 *1 new data record (last 7 days)*\nPlease start calling\n👉 https://dashboard.divyapadma.com/data?openLead=${DATA}`);
  expect(t).not.toContain("recycle"); // the row was about recycling; the live counts say nothing recycles
});

test("WhatsApp: chips and queue from live counts (most pending first, nothing-pending employees left out); Next", async ({ page, context }, info) => {
  await setup(context, page);
  await waMocks(context, "ok", { [E_A]: "919876543210", [E_B]: "917000011111" });
  await page.goto("/admin/notifications");
  await expect(page.getByTestId(`wa-all-${E_A}`)).toContainText("5");
  await expect(page.getByTestId(`wa-all-${E_B}`)).toContainText("1");
  await expect(page.getByTestId(`wa-all-${E_C}`)).toHaveCount(0);
  await expect(page.getByTestId("wa-queue-start")).toHaveText(/Start queue \(2\)/);
  await page.getByTestId("wa-queue-start").click();
  const sheet = page.getByTestId("wa-sheet");
  await expect(sheet.getByTestId("wa-name")).toHaveText("Fake Alpha Person");
  const t = await sheet.getByTestId("wa-text").inputValue();
  expect(t.split("Divya Padma Infosystem LLP").length).toBe(2);
  expect(t.split("Thank you, DPI CRM 🙏").length).toBe(2);
  expect(t.indexOf("calls need a result")).toBeLessThan(t.indexOf("new lead"));
  await page.screenshot({ path: `${WSHOTS}/combined-${info.project.name}.png` });
  await sheet.getByTestId("wa-next").click();
  await expect(sheet.getByTestId("wa-name")).toHaveText("Fake Beta Person");
  await expect(sheet.getByTestId("wa-next")).toHaveCount(0);
});

for (const mode of ["live-off", "missing"] as const) {
  test(`WhatsApp: live counts unavailable (${mode}) -> every WhatsApp button disabled, no message from notifications; list still works`, async ({ page, context }) => {
    await setup(context, page);
    await waMocks(context, mode);
    await page.goto("/admin/notifications");
    await expect(page.getByTestId("wa-bar-off")).toContainText("Live counts unavailable. Try again.");
    for (const id of [101, 102, 104, 105]) await expect(page.getByTestId(`wa-btn-${id}`)).toBeDisabled();
    await expect(page.getByTestId("wa-queue-start")).toBeDisabled();
    await expect(page.getByTestId("wa-open-item-101")).toBeEnabled();
    await expect(page.getByText("5 leads were assigned")).toBeVisible(); // the list itself is unchanged
  });
}

// 2026-12-07: a slow moment (statement timeout 57014) gets one quiet retry (after 1.5 s); a refusal (42501) none.
// Dev mode mounts the page twice (React strict mode), so this looks at the 1.5 s retry gap, not at a call count.
const retryGap = (times: number[]) => times.some((t, i) => i > 0 && t - times[i - 1] >= 1300);
test("live counts: one statement timeout -> one quiet retry, counts shown", async ({ page, context }) => {
  await setup(context, page);
  await waMocks(context, "ok");
  let calls = 0;
  await context.route(`${FAKE_SUPABASE}/rest/v1/rpc/get_admin_employee_pending`, (route) => {
    calls += 1;
    if (calls === 1) return route.fulfill(json({ code: "57014", message: "canceling statement due to statement timeout" }, 500));
    return route.fallback();
  });
  await page.goto("/admin/notifications");
  await expect(page.getByTestId("wa-btn-101")).toBeEnabled();
  await expect(page.getByTestId("wa-bar-off")).toHaveCount(0);
});

for (const [code, status, retried] of [["57014", 500, true], ["42501", 403, false]] as const) {
  test(`live counts: ${code} every time -> friendly message; ${retried ? "retried once" : "not retried"}`, async ({ page, context }) => {
    await setup(context, page);
    await waMocks(context, "ok");
    const times: number[] = [];
    await context.route(`${FAKE_SUPABASE}/rest/v1/rpc/get_admin_employee_pending`, (route) => {
      times.push(Date.now());
      return route.fulfill(json({ code, message: code === "57014" ? "canceling statement due to statement timeout" : "not allowed" }, status));
    });
    await page.goto("/admin/notifications");
    await expect(page.getByTestId("wa-bar-off")).toContainText("Live counts unavailable. Try again.");
    await expect(page.getByTestId("wa-btn-101")).toBeDisabled();
    await page.waitForTimeout(3000);
    expect(retryGap(times)).toBe(retried);
    expect(times.length).toBeLessThanOrEqual(retried ? 4 : 2); // at most one retry per page load (x2 in dev)
  });
}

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

test("layout: employee chips wrap (no side scroll, no cut names), Start queue full width on phones; 44px", async ({ page, context }, info) => {
  await setup(context, page);
  const ids = Array.from({ length: 9 }, (_, i) => `44444444-4444-4444-8444-44444444440${i}`);
  const names = ids.map((_, i) => (i % 3 === 0 ? `Fake Very Long Employee Name Number ${i} For Wrapping Checks` : `Fake Person ${i}`));
  await waMocks(context, "ok", { [ids[0]]: "919876543210" }, ids.map((id, i) => member(id, names[i], { not_called_again: Array.from({ length: i + 1 }, (_, k) => `${id}-${k}`) })),
    ids.map((id, i) => ({ id: 500 + i, employee_id: id, employee_name: names[i], type: "CALL_OUTCOME_MISSING", title: "Result missing", message: "Save the result", created_at: at(5 + i), is_read: false, related_lead_id: null })));
  await page.goto("/admin/notifications");
  await expect(page.getByTestId("wa-chips")).toBeVisible();
  const sizes = info.project.name === "desktop-chromium" ? [[1366, 768], [820, 1180]] : [[375, 667]];
  for (const [w, h] of sizes) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(400);
    const m = await page.evaluate(() => {
      const ul = document.querySelector('[data-testid="wa-chips"]') as HTMLElement;
      const chips = Array.from(ul.querySelectorAll("button")) as HTMLElement[];
      const cut = (el: HTMLElement) => el.scrollWidth > el.clientWidth + 1;
      const other = Array.from(document.querySelectorAll('[data-testid^="wa-row-"], [data-testid="wa-bar"] h2')) as HTMLElement[];
      return { ulCut: cut(ul), chipCut: chips.filter(cut).length, rows: new Set(chips.map((c) => Math.round(c.getBoundingClientRect().top))).size, minH: Math.min(...chips.map((c) => c.getBoundingClientRect().height)), page: document.documentElement.scrollWidth > window.innerWidth + 1, other: other.filter(cut).length };
    });
    expect(m, `${w}x${h}`).toMatchObject({ ulCut: false, chipCut: 0, page: false, other: 0 });
    expect(m.rows, "chips use more than one line").toBeGreaterThan(1);
    expect(m.minH).toBeGreaterThanOrEqual(44);
    const q = (await page.getByTestId("wa-queue-start").boundingBox())!, bar = (await page.getByTestId("wa-bar").boundingBox())!;
    if (w < 640) expect(q.width).toBeGreaterThan(bar.width - 60);
    else expect(q.x + q.width).toBeGreaterThan(bar.x + bar.width - 40);
    await page.screenshot({ path: `${WSHOTS}/chips-${info.project.name}-${w}x${h}.png` });
  }
  await page.getByTestId(`wa-all-${ids[0]}`).click();
  await page.screenshot({ path: `${WSHOTS}/message-${info.project.name}.png` });
});

test("layout: Employees page WhatsApp numbers card - no cut names or buttons at 375 / 1366", async ({ page, context }, info) => {
  await setup(context, page);
  state.staff = [
    { id: E_A, name: "Fake Very Long Employee Name For Wrapping Checks On Small Phones", is_active: true, role: "employee", department: "sales", created_at: "2026-09-01T05:00:00Z" },
    { id: E_B, name: "Fake Beta Person", is_active: true, role: "employee", department: "sales", created_at: "2026-09-01T05:00:00Z" }
  ] as never;
  await waMocks(context, "ok");
  await page.goto("/admin/employees");
  await page.getByTestId("wa-numbers-toggle").click();
  await expect(page.getByTestId(`wa-num-input-${E_A}`)).toBeVisible();
  for (const [w, h] of info.project.name === "desktop-chromium" ? [[1366, 768]] : [[375, 667]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => {
      const card = document.querySelector('[data-testid="wa-numbers"]') as HTMLElement;
      const els = Array.from(card.querySelectorAll("li, li span, li button")) as HTMLElement[];
      return { cut: els.filter((e) => e.scrollWidth > e.clientWidth + 1).length, page: document.documentElement.scrollWidth > window.innerWidth + 1, minBtn: Math.min(...(Array.from(card.querySelectorAll("button, input")) as HTMLElement[]).map((b) => b.getBoundingClientRect().height)) };
    });
    expect(m, `${w}x${h}`).toMatchObject({ cut: 0, page: false });
    expect(m.minBtn).toBeGreaterThanOrEqual(44);
    await page.screenshot({ path: `${WSHOTS}/numbers-${info.project.name}-${w}x${h}.png` });
  }
});

test("late follow-ups in two blocks: reminder overdue vs no activity for 3+ days; each lead once; together = the Home's late count", async ({ page, context }) => {
  await setup(context, page);
  // three leads with no activity for 4 days (the Home calls all three "late"): one missed yesterday, one with an older
  // reminder that has passed, one with no reminder at all
  // 4 days without activity: late (3+ working days), not yet recycling tomorrow (6), so the late split shows
  const stale = (id: string) => [id, "CONNECTED", "FOLLOW_UP", null, 0, false, null, iso(NOW - 4 * 86400e3), null, iso(NOW - 9 * 86400e3), iso(NOW - 4 * 86400e3), 1, iso(NOW - 4 * 86400e3 - 60000), iso(NOW - 8 * 86400e3), null];
  const L1 = "88888888-8888-4888-8888-888888888881", L2 = "88888888-8888-4888-8888-888888888882", L3 = "88888888-8888-4888-8888-888888888883";
  await waMocks(context, "ok", { [E_A]: "919876543210" }, [member(E_A, "Fake Alpha Person", { sla: [stale(L1), stale(L2), stale(L3)], missed: [L1], reminded: [L1, L2] }), member(E_B, "Fake Beta Person"), member(E_C, "Fake Gamma Person")]);
  await page.goto("/admin/notifications");
  await page.getByTestId("wa-btn-101").click();
  const t = await page.getByTestId("wa-sheet").getByTestId("wa-text").inputValue();
  expect(t).toContain("⚠️ *2 reminders overdue*\nPlease call or set a new reminder\n👉 https://dashboard.divyapadma.com/leads?filter=reminder-overdue\n");
  expect(t).toContain(`⏳ *1 lead with no activity for 3+ days*\nPlease call or update the status\n👉 https://dashboard.divyapadma.com/leads?openLead=${L3}`);
  expect(t.indexOf("reminders overdue")).toBeLessThan(t.indexOf("no activity"));
  expect(t).not.toContain("follow-ups late");
  expect(t.split("\n").filter((l) => !l.startsWith("👉 ")).join("\n")).not.toMatch(/today/i);
  expect(t).not.toMatch(/Fake Lead|9000\d{6}/);
  // the two late blocks hold the three late leads once each (2 + 1); the chip shows the total of every block
  const sum = [...t.matchAll(/^\S+ \*(\d+) /gm)].reduce((n, m) => n + Number(m[1]), 0);
  await expect(page.getByTestId(`wa-all-${E_A}`)).toContainText(String(sum));
});

test("priority: a late lead that is also 'not called again' goes to not called again, and that block comes before no activity", async ({ page, context }, info) => {
  await setup(context, page);
  // two leads, no activity for 4 days, no reminder: both late (no activity); L5 is also on the not-called-again list
  const stale = (id: string) => [id, "NOT_CONNECTED", "LEADS", null, 0, false, null, iso(NOW - 4 * 86400e3), null, iso(NOW - 9 * 86400e3), iso(NOW - 4 * 86400e3), 1, iso(NOW - 4 * 86400e3 - 60000), iso(NOW - 8 * 86400e3), null];
  const L4 = "88888888-8888-4888-8888-888888888884", L5 = "88888888-8888-4888-8888-888888888885";
  await waMocks(context, "ok", { [E_A]: "919876543210" }, [member(E_A, "Fake Alpha Person", { sla: [stale(L4), stale(L5)], not_called_again: [L5] }), member(E_B, "Fake Beta Person"), member(E_C, "Fake Gamma Person")]);
  await page.goto("/admin/notifications");
  await page.getByTestId("wa-btn-101").click();
  const t = await page.getByTestId("wa-sheet").getByTestId("wa-text").inputValue();
  expect(t).toContain(`🔁 *1 lead not called again*\nThis lead was not connected 3+ days ago. Please call again\n👉 https://dashboard.divyapadma.com/leads?openLead=${L5}`);
  expect(t).toContain(`⏳ *1 lead with no activity for 3+ days*\nPlease call or update the status\n👉 https://dashboard.divyapadma.com/leads?openLead=${L4}`);
  expect(t.indexOf("not called again")).toBeLessThan(t.indexOf("no activity"));
  expect(t.split(L5).length).toBe(2); // L5 once only
  await page.screenshot({ path: `${WSHOTS}/priority-${info.project.name}.png` });
});

test("an older function (without the v3 lists) -> buttons off, no message", async ({ page, context }) => {
  await setup(context, page);
  const old = LIVE.map((m) => { const c = { ...m } as Record<string, unknown>; delete c.on_leave; return c; });
  await waMocks(context, "ok", { [E_A]: "919876543210" }, old);
  await page.goto("/admin/notifications");
  await expect(page.getByTestId("wa-bar-off")).toContainText("Live counts unavailable. Try again.");
  await expect(page.getByTestId("wa-btn-101")).toBeDisabled();
});

// ---- v3: leave, pilot selection, after-hours, due time, grace ----
test("leave: an employee on leave gets no message ('On leave'), and the queue skips them", async ({ page, context }) => {
  await setup(context, page);
  await waMocks(context, "ok", { [E_A]: "919876543210", [E_B]: "917000011111" }, [{ ...LIVE[0], on_leave: true }, LIVE[1], LIVE[2]]);
  await page.goto("/admin/notifications");
  await expect(page.getByTestId("wa-btn-101")).toHaveText(/On leave/);
  await expect(page.getByTestId("wa-btn-101")).toBeDisabled();
  await expect(page.getByTestId(`wa-leave-${E_A}`)).toHaveText("On leave");
  await expect(page.getByTestId(`wa-all-${E_A}`)).toBeDisabled();
  await expect(page.getByTestId("wa-queue-start")).toHaveText(/Start queue \(1\)/);
  await page.getByTestId("wa-queue-start").click();
  await expect(page.getByTestId("wa-sheet").getByTestId("wa-name")).toHaveText("Fake Beta Person");
});

test("pilot: 'Selected employees only' queues just the chips picked", async ({ page, context }, info) => {
  await setup(context, page);
  await waMocks(context, "ok", { [E_A]: "919876543210", [E_B]: "917000011111" });
  await page.goto("/admin/notifications");
  await expect(page.getByTestId("wa-after-hours")).toHaveCount(0); // 2:00 PM is inside working hours
  await page.getByTestId("wa-select-only").check();
  await expect(page.getByTestId("wa-queue-start")).toHaveText(/Start queue \(0\)/);
  await page.getByTestId(`wa-all-${E_B}`).click(); // selects, does not open
  await expect(page.getByTestId("wa-sheet")).toHaveCount(0);
  await expect(page.getByTestId(`wa-all-${E_B}`)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("wa-queue-start")).toHaveText(/Start queue \(1\)/);
  await page.screenshot({ path: `${WSHOTS}/pilot-${info.project.name}.png` });
  await page.getByTestId("wa-queue-start").click();
  await expect(page.getByTestId("wa-sheet").getByTestId("wa-name")).toHaveText("Fake Beta Person");
  await expect(page.getByTestId("wa-sheet").getByTestId("wa-next")).toHaveCount(0);
});

test("after hours: a warning before sending", async ({ page, context }) => {
  await setup(context, page);
  await page.clock.setFixedTime(new Date(Date.parse("2026-11-20T21:15:00+05:30")));
  await waMocks(context, "ok");
  await page.goto("/admin/notifications");
  await expect(page.getByTestId("wa-after-hours")).toContainText("outside working hours");
});

test("follow-up due shows the reminder time; a call under 30 minutes old is not 'needs a result' yet", async ({ page, context }) => {
  await setup(context, page);
  const DUE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1", FRESH = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
  const fresh = [FRESH, "CONNECTED", "FOLLOW_UP", null, 0, false, null, iso(NOW - 10 * MIN), null, iso(NOW - 2880 * MIN), iso(NOW - 180 * MIN), 1, iso(NOW - 10 * MIN), iso(NOW - 2880 * MIN), null];
  const due = [DUE, "CONNECTED", "FOLLOW_UP", null, 0, false, null, iso(NOW - 60 * MIN), null, iso(NOW - 2880 * MIN), iso(NOW - 60 * MIN), 1, iso(NOW - 70 * MIN), iso(NOW - 2880 * MIN), null];
  await waMocks(context, "ok", { [E_A]: "919876543210" }, [member(E_A, "Fake Alpha Person", { sla: [fresh, due], due: [[DUE, iso(Date.parse("2026-11-20T18:00:00+05:30"))]] }), member(E_B, "Fake Beta Person"), member(E_C, "Fake Gamma Person")]);
  await page.goto("/admin/notifications");
  await page.getByTestId("wa-btn-101").click();
  const t = await page.getByTestId("wa-sheet").getByTestId("wa-text").inputValue();
  expect(t).toContain(`⏰ *1 follow-up due*\nDue at 6:00 PM. Please call on time\n👉 https://dashboard.divyapadma.com/leads?openLead=${DUE}`);
  expect(t).not.toContain("need a result"); // the 10-minute-old call is inside the grace
});

// ---- employee side: list filters for the message links, stale links, login redirect ----
const DAYMS = 86400e3;
function shapeForLinks(st: MockState) {
  const now = Date.now();
  const set = (n: number, status: string, stage: string, lastMs: number, calls = 1) => {
    const lead = st.leads[n - 1];
    const h = lead.lead_history[0] as Record<string, unknown>;
    lead.status = status;
    lead.board_stage = stage;
    h.call_count = calls;
    h.first_call_at = new Date(lastMs - 60000).toISOString();
    h.last_call_click_at = new Date(lastMs - 60000).toISOString();
    h.outcome_at = new Date(lastMs).toISOString();
    h.last_activity_at = new Date(lastMs).toISOString();
  };
  set(1, "CONNECTED", "FOLLOW_UP", now - 4 * DAYMS); // late, its reminder is past -> reminder overdue
  set(2, "CONNECTED", "FOLLOW_UP", now - 4 * DAYMS); // late, no reminder -> no activity
  set(3, "NOT_CONNECTED", "LEADS", now - 4 * DAYMS); // called once, not connected, 4 days ago -> not called again
  set(4, "CONNECTED", "FOLLOW_UP", now - 4 * DAYMS); // late, no reminder, BUT its call (2 h ago) has no result -> "calls need a result" block, so in no list
  (st.leads[3].lead_history[0] as Record<string, unknown>).last_call_click_at = new Date(now - 2 * 3600e3).toISOString();
  set(5, "CONNECTED", "FOLLOW_UP", now - 4 * DAYMS); // late, no reminder -> no activity (2nd)
  st.reminders = [{ lead_id: "lead-01", reminder_at: new Date(now - 2 * DAYMS).toISOString() }];
}
// exclusive like the message: lead-03 (not called again, also late) and lead-04 (result pending, also late) are NOT in no-activity
for (const [flt, expectIds, notIds] of [["reminder-overdue", ["lead-01"], ["lead-02", "lead-04"]], ["no-activity", ["lead-02", "lead-05"], ["lead-01", "lead-03", "lead-04"]], ["not-called-again", ["lead-03"], ["lead-01", "lead-02", "lead-04"]]] as const) {
  test(`leads list ?filter=${flt} shows exactly the message's leads`, async ({ page, context }, info) => {
    const st = await mockSupabase(context);
    shapeForLinks(st);
    await page.goto(`/leads?filter=${flt}`);
    await expect(page.getByTestId("extra-filter-chip")).toBeVisible();
    for (const id of expectIds) await expect(page.locator(`#lead-card-${id}`)).toBeVisible();
    for (const id of notIds) await expect(page.locator(`#lead-card-${id}`)).toHaveCount(0);
    await expect(page.getByTestId("extra-filter-chip")).not.toContainText("loading");
    if (flt === "no-activity") await page.screenshot({ path: `${WSHOTS}/list-no-activity-${info.project.name}.png` });
  });
}

test("stale link: a lead that is no longer the employee's says so, with a way back", async ({ page, context }) => {
  await mockSupabase(context);
  await page.goto("/leads?openLead=no-longer-mine");
  await expect(page.getByTestId("stale-lead")).toContainText("This lead is no longer assigned to you.");
  await page.getByTestId("stale-lead-go").click();
  await expect(page.getByTestId("stale-lead")).toHaveCount(0);
});

async function loggedOut(context: BrowserContext) {
  // the session is only kept once the test "logs in" (sets __keep); until then every page starts logged out
  await context.addInitScript(() => {
    try {
      if (!localStorage.getItem("__keep")) localStorage.removeItem("sb-fake-supabase-auth-token");
    } catch {
      /* ignore */
    }
  });
}
test("login redirect: a logged-out employee opening a message link lands on that page after login", async ({ page, context }) => {
  await mockSupabase(context);
  await loggedOut(context);
  await page.goto("/leads?openLead=lead-01");
  await page.waitForURL(/\/login\?next=/);
  expect(decodeURIComponent(new URL(page.url()).searchParams.get("next") ?? "")).toBe("/leads?openLead=lead-01");
  await page.evaluate(() => localStorage.setItem("__keep", "1"));
  await page.reload(); // logged in again (the mock session is back): the login page sends the employee on
  await page.waitForURL(/\/leads/);
  await expect(page.locator("#lead-card-lead-01")).toBeVisible();
});

test("login redirect: an admin keeps the admin routing; a bad next value is ignored", async ({ page, context }) => {
  const st = await mockSupabase(context);
  st.employee.role = "admin";
  await page.goto("/login?next=%2Fleads%3FopenLead%3Dlead-01");
  await page.waitForURL(/\/admin/);
  const st2 = st;
  st2.employee.role = "employee";
  for (const bad of ["//evil.example/leads", "/\\evil.example", "https://evil.example", "/admin"]) {
    await page.goto(`/login?next=${encodeURIComponent(bad)}`);
    await page.waitForURL((u) => !u.pathname.startsWith("/login"));
    const u = new URL(page.url());
    expect(u.host).toBe("localhost:" + u.port);
    expect(u.pathname === "/" || u.pathname === "/leads").toBe(true);
  }
});

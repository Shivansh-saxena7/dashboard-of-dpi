import fs from "fs";
import { expect, test, type Page } from "@playwright/test";
import { EMP, mockSupabase, type MockState } from "./mockSupabase";

// Call button never red: fixtures copied from home-v3.spec.ts (same fake data).

const SHOTS = "C:/work/reports/employee_home_v3";
fs.mkdirSync(SHOTS, { recursive: true });
let state: MockState;
const DAY = 86400e3;

function istYesterdayAt(h: number): string {
  const ist = new Date(Date.now() + 5.5 * 3600e3);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - DAY + (h - 5.5) * 3600e3).toISOString();
}
function istTodayEnd(): number {
  const ist = new Date(Date.now() + 5.5 * 3600e3);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) + DAY - 5.5 * 3600e3;
}

// 2 callbacks today (one due now, one later), 5 missed yesterday + 2 overdue = 7 late, 1 visit today, 40 untouched new.
function shape(state: MockState) {
  const now = Date.now();
  state.leads.forEach((lead, i) => {
    const n = i + 1;
    const h = lead.lead_history[0] as Record<string, unknown>;
    const work = (status: string, stage: string, lastMs: number) => {
      lead.status = status;
      lead.board_stage = stage;
      h.call_count = 1;
      h.first_call_at = h.assigned_at;
      h.outcome_at = new Date(lastMs).toISOString();
      h.last_activity_at = new Date(lastMs).toISOString();
    };
    if (n <= 2) work("CONNECTED", "FOLLOW_UP", now - 3600e3);
    else if (n <= 7) work("CONNECTED", "FOLLOW_UP", now - 2 * DAY); // missed yesterday's reminder, nothing done since
    else if (n <= 9) work("CONNECTED", "FOLLOW_UP", now - 6 * DAY); // overdue follow-up
    else if (n === 10) {
      work("CONNECTED", "VISIT", now - 3600e3);
      h.pause_reason = "VISIT_LOCK";
      h.paused_until = new Date(Math.min(now + 2 * 3600e3, istTodayEnd() - 60_000)).toISOString();
    } else if (n <= 20) work("NOT_CONNECTED", "LEADS", now - 3600e3);
  });
  state.reminders = [
    { lead_id: "lead-01", reminder_at: new Date(now - 30 * 60_000).toISOString() },
    { lead_id: "lead-02", reminder_at: new Date(now + 3600e3).toISOString() },
    ...[3, 4, 5, 6, 7].map((n) => ({ lead_id: `lead-0${n}`, reminder_at: istYesterdayAt(12) }))
  ];
  state.workReport = { calls: 18, connected: 6, results_saved: 15, followUps: 3, visits: 1 };
}

test.beforeEach(async ({ context }) => {
  state = await mockSupabase(context);
  await context.routeWebSocket(/fake-supabase\.test\/realtime\/v1\/websocket/, () => {});
  await context.route("https://fake-supabase.test/rest/v1/rpc/get_last_notes", (route) => {
    const ids = (route.request().postDataJSON() as { p_history_ids: string[] }).p_history_ids;
    return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(ids.map((id) => ({ lead_history_id: id, note: "Fake note: call after 5", created_at: new Date().toISOString() }))) });
  });
});

// The tiles sit in the hero on desktop and at the end on a phone: read the visible one.
const num = async (page: Page, id: string) => Number(((await page.locator(`[data-testid="${id}"]:visible`).first().textContent()) ?? "").match(/\d+/)?.[0] ?? NaN);
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

// ---- Call button never red (2026-12-03): a late / overdue lead's Call button is green (palette success green);
// red stays only on the status. Employee Home v3, the new lead / data cards; screenshots phone + desktop. ----
const CSHOTS = "C:/work/reports/call_button_green";
fs.mkdirSync(CSHOTS, { recursive: true });
const RED = ["rgb(255, 248, 245)", "rgb(255, 228, 218)", "rgb(180, 35, 24)", "rgba(209, 52, 58"];
const GREEN = "rgb(226, 247, 235)";
async function callLooks(page: Page, selector: string) {
  return page.locator(selector).evaluateAll((els) =>
    els.filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => { const c = getComputedStyle(e); return `${c.backgroundImage} ${c.boxShadow} ${c.getPropertyValue("--call-icon")}`; })
  );
}
async function cardsOn(page: Page) {
  await page.addInitScript((key) => { try { sessionStorage.setItem(key, JSON.stringify({ on: true, at: Date.now() })); } catch { /* ignore */ } }, `employee-card-mode:v1:${EMP}`);
}
async function shot(page: Page, name: string, project: string, focus?: string) {
  const sizes = project === "desktop-chromium" ? [[1366, 768]] : [[375, 667], [390, 844]];
  for (const [w, h] of sizes) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(400);
    if (focus) await page.locator(focus).first().scrollIntoViewIfNeeded().catch(() => undefined);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${CSHOTS}/${name}-${project}-${w}x${h}.png` });
  }
}

test("call button: Employee Home late follow-ups are green, never red", async ({ page }, info) => {
  state.settings.employee_home_mode = "on";
  shape(state);
  await page.goto("/");
  await expect(page.getByTestId("home3")).toBeVisible();
  await expect(page.locator('[data-testid^="home3-call-"]').first()).toBeVisible();
  const looks = await callLooks(page, '[data-testid^="home3-call-"]');
  expect(looks.length).toBeGreaterThan(0);
  expect(looks.some((l) => l.includes(GREEN)), "a late lead's Call is green").toBe(true);
  for (const l of looks) for (const r of RED) expect(l, "no red Call button").not.toContain(r);
  await shot(page, "employee-home", info.project.name, '[data-testid^="home3-call-"]');
});

test("call button: lead list (new cards) overdue lead = green Call, red only on the status", async ({ page }, info) => {
  shape(state);
  await cardsOn(page);
  // an untouched new lead past its SLA = the card's OVERDUE tone (pulsing badge)
  (state.leads[20] as Record<string, unknown>).sla_deadline = new Date(Date.now() - 3600e3).toISOString();
  await page.goto("/leads");
  await expect(page.locator("#lead-card-lead-21")).toBeVisible();
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" }).catch(() => undefined);
  const looks = await callLooks(page, '[id^="lead-card-"] a[href^="tel:"]');
  expect(looks.length).toBeGreaterThan(0);
  expect(looks.some((l) => l.includes(GREEN)), "an overdue lead's Call is green").toBe(true);
  for (const l of looks) for (const r of RED) expect(l, "no red Call button").not.toContain(r);
  // the overdue card's Update (pencil) button is the champagne tone, not red
  const pencil = await page.locator("#lead-card-lead-21").getByRole("button").evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor + " " + getComputedStyle(e).color));
  for (const l of pencil) for (const r of ["rgb(255, 241, 238)", "rgb(180, 35, 24)"]) expect(l, "no red buttons on the overdue card").not.toContain(r);
  await shot(page, "leads-overdue", info.project.name, "#lead-card-lead-21");
});

test("call button: data list (new cards) never red", async ({ page }) => {
  await cardsOn(page);
  await page.goto("/data");
  await expect(page.locator("#data-card-data-01")).toBeVisible();
  const looks = await callLooks(page, '[id^="data-card-"] a[href^="tel:"]');
  for (const l of looks) for (const r of RED) expect(l, "no red Call button").not.toContain(r);
});

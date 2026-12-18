import { expect, test, type BrowserContext } from "@playwright/test";
import { EMP, FAKE_SUPABASE, mockSupabase } from "./mockSupabase";

// My Report (2026-12-18): the two Call Quality queries run one after the other, so the page never has three heavy
// queries open at once. Fake Supabase only.

const SETTINGS = {
  outcome_link_minutes: 60, reminder_after_minutes: 10, quick_connected_seconds: 20, quick_not_interested_seconds: 10, outcome_floor_seconds: 3,
  rapid_click_seconds: 10, burst_window_minutes: 5, burst_min_clicks: 6, burst_data_min_clicks: 10, burst_result_share_pct: 50,
  repeat_clicks_per_day: 4, no_dial_share_pct: 30, declared_other_share_pct: 30, score_min_clicks: 5, office_start: "09:30", office_end: "18:30",
  live_since: null, enforced: false, visible_to_employees: true, share_line: false
};
const TOTALS = {
  dial_clicks: 40, results_saved: 36, logged_calls: 36, connected: 12, judged: 40, clean: 34, pending: 0, redials: 0, estimated_clicks: 0,
  declared_other: 0, too_fast_scored: 0, no_dial_scored: 0, genuine_score: 86, band: "Green", flags: {}
};
const NONE = { ...TOTALS, dial_clicks: 0, genuine_score: null, band: null };
const BASE = { from: "2026-12-12", to: "2026-12-18", settings: SETTINGS };
const SUMMARY = {
  ...BASE, live_since: null, estimated: false, enforced: false, visible_to_employees: true,
  employees: [{ employee_id: EMP, employee_name: "Test Employee", totals: TOTALS, by_card_type: { LEAD: TOTALS, DATA: NONE }, no_dial_pattern_days: 0, declared_other_high: false, days: [] }]
};
const DETAILS = { ...BASE, employee_id: EMP, employee_name: "Test Employee", rows: [] };

async function slowRpcs(context: BrowserContext, summaryFails = false) {
  const log: string[] = [];
  for (const [name, body] of [["summary", SUMMARY], ["details", DETAILS]] as const) {
    await context.route(`${FAKE_SUPABASE}/rest/v1/rpc/get_call_quality_${name}`, async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      log.push(`${name} start`);
      await new Promise((r) => setTimeout(r, 700));
      log.push(`${name} end`);
      const fail = summaryFails && name === "summary";
      await route
        .fulfill({
          status: fail ? 500 : 200,
          headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
          body: JSON.stringify(fail ? { code: "57014", message: "canceling statement due to statement timeout", details: null, hint: null } : body)
        })
        .catch(() => {});
    });
  }
  return log;
}

// Details calls that started before any summary had answered.
const tooEarly = (log: string[]) => log.filter((x, i) => x === "details start" && !log.slice(0, i).includes("summary end")).length;

test("My Report: details are asked for only after the summary answered, and the card shows", async ({ context, page }) => {
  await mockSupabase(context);
  const log = await slowRpcs(context);
  await page.goto("/report");
  await expect(page.getByText("📞 Call Quality")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("My day", { exact: true })).toBeVisible();
  await expect(page.getByText("86").first()).toBeVisible();
  expect(log[0]).toBe("summary start");
  expect(log).toContain("details end");
  expect(tooEarly(log)).toBe(0);
});

test("My Report: when the summary fails, the details query is not sent and the card stays hidden", async ({ context, page }) => {
  await mockSupabase(context);
  const log = await slowRpcs(context, true);
  await page.goto("/report");
  await expect.poll(() => log.filter((x) => x === "summary end").length, { timeout: 15_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  expect(log.filter((x) => x.startsWith("details"))).toEqual([]);
  await expect(page.getByText("📞 Call Quality")).toHaveCount(0);
});

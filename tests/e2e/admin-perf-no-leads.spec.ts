import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { A, C, D, noSideScroll, openReport, report, total, type Row } from "./perfReportFixture";
import { FAKE_SUPABASE } from "./mockSupabase";

// Performance report (2026-12-18): opens on This month, and names the active sales people who have no row in the chosen
// range. Mock data only. A and C have a row in both months; D joined in December; E has no leads at all.
const cors = { "access-control-allow-origin": "*" };
const E = "00000000-0000-4000-8000-0000000000a5", HR = "00000000-0000-4000-8000-0000000000a6";
const person = (id: string, name: string, o: Row = {}) => ({ id, name, is_active: true, role: "employee", department: "sales", ...o });

async function open(context: BrowserContext, page: Page, opts: { peopleFail?: boolean } = {}) {
  await page.clock.setFixedTime(new Date("2026-12-18T11:00:00+05:30"));
  const reads: string[] = [];
  const ranges: string[] = [];
  await page.route(`${FAKE_SUPABASE}/rest/v1/employees**`, (r) => {
    const url = decodeURIComponent(r.request().url());
    if (!url.includes("department.is.null")) return r.fallback();
    if (r.request().method() === "GET") reads.push(url);
    if (opts.peopleFail) return r.fulfill({ status: 400, contentType: "application/json", headers: cors, body: JSON.stringify({ message: "broken", code: "X" }) });
    // The server filter is not trusted alone: HR, inactive and test rows must be dropped by the page as well.
    return r.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify([
      person(A, "Employee A"), person(C, "Employee C"), person(D, "New Joiner"), person(E, "Asha Lead", { role: "team_leader", department: null }),
      person(HR, "Hr Person", { role: "hr", department: "hr" }), person("x1", "Left Person", { is_active: false }), person("x2", "Testing")
    ]) });
  });
  await page.route(`${FAKE_SUPABASE}/rest/v1/rpc/get_perf_report_v4`, (r) => {
    if (r.request().method() === "OPTIONS") return r.fallback();
    const b = JSON.parse(r.request().postData() || "{}");
    ranges.push(`${b.p_from}..${b.p_to}`);
    const out = report(b.p_filters ?? {}, 4) as Row;
    const rows = [...(out.by_employee as Row[])];
    if (b.p_from >= "2026-12-01" && !b.p_filters?.employee_ids) rows.push({ ...rows[0], employee_id: D, name: "New Joiner" });
    return r.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ ...out, by_employee: rows, from: b.p_from, to: b.p_to, today: "2026-12-18" }) });
  });
  await openReport(context, page, { api: 4 });
  return { reads, ranges };
}

test("opens on This month; the note names only active sales people without a row; Last month adds the new joiner", async ({ page, context }) => {
  const { reads, ranges } = await open(context, page);
  await expect(page.getByTestId("perf-preset-this_month")).toHaveAttribute("aria-pressed", "true");
  const note = page.getByTestId("perf-no-leads");
  await expect(note).toHaveText("No leads in this range: Asha Lead");
  expect(new Set(ranges)).toEqual(new Set(["2026-12-01..2026-12-18"]));
  await noSideScroll(page);
  const readsAtOpen = reads.length;
  expect(readsAtOpen).toBeLessThanOrEqual(2); // React dev StrictMode runs the first effect twice
  expect(reads[0]).toContain("limit=200");

  const last = page.getByTestId("perf-preset-last_month");
  expect((await last.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await last.click();
  await expect(note).toHaveText("No leads in this range: Asha Lead, New Joiner");
  expect(ranges.at(-1)).toBe("2026-11-01..2026-11-30");
  expect(reads.length).toBe(readsAtOpen); // not read again per range

  // A filter hides people who do have leads, so the note goes away instead of naming them.
  await page.getByTestId("perf-chip-type-DATA").click();
  await expect(note).toHaveCount(0);
  await page.getByTestId("perf-clear").click();
  await expect(note).toHaveText("No leads in this range: Asha Lead, New Joiner");
  await page.getByTestId("perf-tab-journey").click();
  await expect(note).toHaveCount(0);
});

test("the people read fails: the report still shows, no note", async ({ page, context }, info) => {
  await open(context, page, { peopleFail: true });
  await expect(total(page, info)).toContainText("600");
  await expect(page.getByTestId("perf-no-leads")).toHaveCount(0);
});

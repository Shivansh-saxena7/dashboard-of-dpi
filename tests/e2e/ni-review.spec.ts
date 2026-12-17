import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { FAKE_SUPABASE, mockSupabase, type MockState } from "./mockSupabase";

// NI Review (2026-12-17): admin-only READ list from admin_ni_review_list. Mock data only (no live data): the RPC is
// answered here per call, so owner / group filters, paging and the CSV can be checked from the request bodies.
// Fixed clock: Thu 17 Dec 2026, 16:30 IST.

const NOW = Date.parse("2026-12-17T16:30:00+05:30");
const DAY = 86400e3;
const iso = (ms: number) => new Date(ms).toISOString();

type Body = { p_limit: number; p_offset: number; p_owner: string | null; p_group: string | null };
type Row = Record<string, unknown>;

const OWNERS = [
  { id: "00000000-0000-4000-8000-0000000000b1", name: "Rashmi" },
  { id: "00000000-0000-4000-8000-0000000000b2", name: "Tanu Mishra" }
];
const GROUPS = ["junk_refused", "followup_timer", "ni_followup", "personal"] as const;

// 230 rows: more than one page (200), so "Show more" and the CSV paging are exercised.
function makeRows(): Row[] {
  return Array.from({ length: 230 }, (_, i) => {
    const owner = OWNERS[i % 7 === 0 ? 1 : 0];
    const group = i === 0 ? "followup_timer" : i === 1 ? "ni_followup" : i === 2 ? "personal" : "junk_refused";
    return {
      lead_id: `00000000-0000-4000-8000-${String(100000000000 + i)}`,
      owner_id: owner.id,
      owner_name: owner.name,
      source: i % 2 ? "99 Acre" : "Housing",
      status: "NOT_INTERESTED",
      board_stage: group === "junk_refused" ? "LEADS" : group === "ni_followup" ? "VISIT" : "FOLLOW_UP",
      recycle_count: group === "junk_refused" ? 3 : 0,
      ni_at: iso(NOW - (i + 1) * DAY),
      protected_until: group === "followup_timer" ? iso(NOW + 3 * DAY) : null,
      group
    };
  });
}

let state: MockState;
let calls: Body[];
let writes: string[];
let mode: "ok" | "missing" | "error";

async function setup(context: BrowserContext, page: Page) {
  await page.clock.setFixedTime(new Date(NOW));
  state = await mockSupabase(context);
  state.employee.role = "admin";
  state.employee.department = null;
  state.fullJourneys = {}; // the existing history modal's RPC is live in production; here it answers "not found"
  calls = [];
  writes = [];
  mode = "ok";
  const all = makeRows();
  page.on("request", (req) => {
    const u = new URL(req.url());
    if (!u.href.startsWith(FAKE_SUPABASE)) return;
    const m = req.method();
    if (u.pathname.startsWith("/rest/v1/") && !u.pathname.startsWith("/rest/v1/rpc/") && (m === "POST" || m === "PATCH" || m === "DELETE"))
      writes.push(`${m} ${u.pathname}`);
  });
  // Page routes win over the shared context routes in mockSupabase.
  await page.route(`${FAKE_SUPABASE}/rest/v1/rpc/admin_ni_review_list`, async (route) => {
    const body = JSON.parse(route.request().postData() || "{}") as Body;
    calls.push(body);
    if (mode === "missing") return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ code: "PGRST202", message: "Could not find the function public.admin_ni_review_list" }) });
    if (mode === "error") return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ code: "57014", message: "canceling statement due to statement timeout" }) });
    const byOwner = all.filter((r) => !body.p_owner || r.owner_id === body.p_owner);
    const groups: Record<string, number> = {};
    for (const r of byOwner) groups[r.group as string] = (groups[r.group as string] || 0) + 1;
    const sel = byOwner.filter((r) => !body.p_group || r.group === body.p_group);
    const owners = OWNERS.map((o) => ({ id: o.id, name: o.name, count: all.filter((r) => r.owner_id === o.id && (!body.p_group || r.group === body.p_group)).length })).filter((o) => o.count > 0);
    const limit = Math.min(Math.max(1, body.p_limit || 200), 500);
    const rows = sel.slice(body.p_offset || 0, (body.p_offset || 0) + limit);
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ total: sel.length, groups, owners, rows }) });
  });
}

test("admin: groups, lines, filters, paging, CSV; nothing written", async ({ page, context }) => {
  await setup(context, page);
  await page.goto("/admin/ni-review");
  await expect(page.getByTestId("ni-review-total")).toHaveText("230 leads");
  await expect(page.getByTestId("ni-review-row")).toHaveCount(200);
  expect(calls[0]).toEqual({ p_limit: 200, p_offset: 0, p_owner: null, p_group: null });

  // Group labels in English with counts.
  await expect(page.getByTestId("ni-review-group-junk_refused")).toContainText("Stuck: junk refused");
  await expect(page.getByTestId("ni-review-group-junk_refused")).toContainText("227");
  await expect(page.getByTestId("ni-review-group-followup_timer")).toContainText("Stuck: follow-up timer");
  await expect(page.getByTestId("ni-review-group-ni_followup")).toContainText("Not interested on Follow-up/Visit");
  await expect(page.getByTestId("ni-review-group-personal")).toContainText("Personal");

  // One line per lead: id, owner, source, result, days, what blocks it.
  const first = page.getByTestId("ni-review-row").first();
  await expect(first).toContainText("00000000");
  await expect(first).toContainText("Tanu Mishra");
  await expect(first).toContainText("Housing");
  await expect(first).toContainText("Not interested · Follow-up");
  await expect(first.getByTestId("ni-review-days")).toHaveText("1 day");
  await expect(first.getByTestId("ni-review-reason")).toHaveText("Restore protection until 20 Dec holds the follow-up recycle");

  // Show more: next page from offset 200.
  await page.getByTestId("ni-review-more").click();
  await expect(page.getByTestId("ni-review-row")).toHaveCount(230);
  expect(calls.at(-1)).toMatchObject({ p_offset: 200, p_limit: 200 });
  await expect(page.getByTestId("ni-review-more")).toHaveCount(0);

  // Group tab: server-side filter.
  await page.getByTestId("ni-review-group-personal").click();
  await expect(page.getByTestId("ni-review-total")).toHaveText("1 lead");
  expect(calls.at(-1)).toMatchObject({ p_group: "personal", p_offset: 0 });
  await expect(page.getByTestId("ni-review-reason")).toHaveText("Personal lead: never recycled");

  // Owner filter: server-side, combined with the group.
  await page.getByRole("tab", { name: /^All/ }).click();
  await page.getByTestId("ni-review-owner").selectOption(OWNERS[1].id);
  await expect(page.getByTestId("ni-review-total")).toHaveText("33 leads");
  expect(calls.at(-1)).toMatchObject({ p_owner: OWNERS[1].id, p_group: null });

  // CSV: all matching rows, our header, no customer columns.
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("ni-review-csv").click()]);
  const text = await (await download.createReadStream()).toArray().then((b) => Buffer.concat(b).toString("utf8"));
  const lines = text.trimEnd().split("\r\n");
  expect(lines[0]).toBe("lead_id,owner,source,last_result,stage,days_since_result,group,blocked_by,protected_until");
  expect(lines.length).toBe(34);
  expect(lines.slice(1).every((l) => l.includes(",Tanu Mishra,"))).toBe(true);

  // Lead history opens from the existing modal; the Leads page link is there.
  await page.getByTestId("ni-review-history").first().click();
  // Admins get the existing full-journey modal (or the older timeline when that RPC is missing).
  await expect(page.getByTestId("lfj").or(page.getByText("Lead History", { exact: true })).first()).toBeVisible();
  await expect(page.getByTestId("ni-review-leads-link")).toHaveAttribute("href", "/admin/leads");

  // 44px taps on the controls.
  for (const id of ["ni-review-refresh", "ni-review-csv", "ni-review-owner", "ni-review-group-personal"]) {
    const box = await page.getByTestId(id).boundingBox();
    expect(box && box.height).toBeGreaterThanOrEqual(44);
  }
  // Read-only: no table insert / update / delete from this page, and nothing reported as broken.
  expect(writes).toEqual([]);
  expect(state.anomalies).toEqual([]);
});

test("RPC not applied yet (PGRST202): 'not switched on yet', no crash", async ({ page, context }) => {
  await setup(context, page);
  mode = "missing";
  await page.goto("/admin/ni-review");
  await expect(page.getByTestId("ni-review-missing")).toHaveText("This page is not switched on yet.");
  await expect(page.getByTestId("ni-review-row")).toHaveCount(0);
});

test("RPC error (timeout): 'Could not load', Refresh retries and then shows the list", async ({ page, context }) => {
  await setup(context, page);
  mode = "error";
  await page.goto("/admin/ni-review");
  await expect(page.getByTestId("ni-review-error")).toContainText("Could not load");
  mode = "ok";
  await page.getByTestId("ni-review-refresh").click();
  await expect(page.getByTestId("ni-review-total")).toHaveText("230 leads");
});

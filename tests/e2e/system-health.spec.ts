import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import { FAKE_SUPABASE, mockSupabase } from "./mockSupabase";

// System Health "resolved" (2026-12-07): mark a group resolved with an optional note (44 px controls), the Resolved
// tab shows who/when/note and "Auto-resolved" rows, the page still works before the note column exists, and an
// employee cannot open it. Fake Supabase; fake rows only.
const SHOTS = "C:/work/reports/system_errors_fix";
const now = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const OPEN = [
  { id: "a1", detected_at: iso(now - 3600e3), source: "cron-watchdog:backup-to-google-sheets", severity: "error", message: "backup-to-google-sheets has not completed successfully", context: null, layer: "DB", occurrence_count: 3, last_seen_at: iso(now - 600e3) },
  { id: "a2", detected_at: iso(now - 7200e3), source: "page:/admin/notifications", severity: "error", message: "POST rpc/get_admin_employee_pending failed (57014)", context: { code: "57014" }, layer: "CLIENT", occurrence_count: 1, last_seen_at: iso(now - 7200e3) }
];
const RESOLVED = [
  { id: "r1", source: "cron-watchdog:db-backup", severity: "error", message: "db-backup has not completed successfully", last_seen_at: iso(now - 86400e3), reviewed_at: iso(now - 3600e3), reviewed_by_employee: null, review_note: "Auto-resolved: db-backup succeeded again at 07 Dec 07:57 IST", auto_resolved: true },
  { id: "r2", source: "page:/data", severity: "error", message: "GET employees failed (22P02)", last_seen_at: iso(now - 9 * 86400e3), reviewed_at: iso(now - 1800e3), reviewed_by_employee: { name: "Admin" }, review_note: "Fixed in the data page", auto_resolved: false }
];

async function setup(context: BrowserContext, opts: { role?: string; noNoteColumn?: boolean } = {}) {
  const state = await mockSupabase(context);
  state.employee.role = opts.role ?? "super_admin";
  const patches: Record<string, unknown>[] = [];
  const reply = (route: Route, body: unknown, total: number) =>
    route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": `0-${Math.max(total - 1, 0)}/${total}` }, body: JSON.stringify(body) });
  await context.route(`${FAKE_SUPABASE}/rest/v1/system_anomaly_log**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "GET") {
      if (url.searchParams.get("reviewed") === "eq.true") {
        if (opts.noNoteColumn && (url.searchParams.get("select") || "").includes("review_note"))
          return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ code: "42703", message: "column system_anomaly_log.review_note does not exist" }) });
        return reply(route, RESOLVED, RESOLVED.length);
      }
      if (url.searchParams.get("reviewed") === "eq.false") return reply(route, OPEN, OPEN.length);
      return route.fallback();
    }
    if (req.method() === "PATCH") {
      const body = req.postDataJSON() as Record<string, unknown>;
      if (opts.noNoteColumn && "review_note" in body)
        return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ code: "PGRST204", message: "Could not find the 'review_note' column" }) });
      patches.push(body);
      return route.fulfill({ status: 204, body: "" });
    }
    return route.fallback();
  });
  return { state, patches };
}

async function openCard(page: Page) {
  await page.goto("/admin/system-health");
  const card = page.getByTestId("resolve-open").first();
  await expect(card).toBeVisible();
  return card;
}

test("mark a group resolved with a note (44 px controls)", async ({ context, page }, info) => {
  const { patches } = await setup(context);
  const btn = await openCard(page);
  await expect(btn).toHaveText(/Mark as resolved/);
  expect((await btn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await btn.click();
  const note = page.getByTestId("resolve-note");
  await expect(note).toBeVisible();
  expect((await note.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await note.fill("Function redeployed");
  const confirm = page.getByTestId("resolve-confirm");
  expect((await confirm.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: `${SHOTS}/system-health-resolve-${info.project.name}.png` });
  await confirm.click();
  await expect.poll(() => patches.length).toBe(1);
  expect(patches[0]).toMatchObject({ reviewed: true, review_note: "Function redeployed" });
  expect(typeof patches[0].reviewed_by).toBe("string");
  await expect(page.getByTestId("toast-success")).toContainText("resolved");
});

test("resolve without a note sends no note", async ({ context, page }) => {
  const { patches } = await setup(context);
  await (await openCard(page)).click();
  await page.getByTestId("resolve-confirm").click();
  await expect.poll(() => patches.length).toBe(1);
  expect("review_note" in patches[0]).toBe(false);
});

test("Resolved tab: who / when / note, and Auto-resolved rows", async ({ context, page }, info) => {
  await setup(context);
  await page.goto("/admin/system-health");
  await page.getByRole("button", { name: "Resolved", exact: true }).click();
  const rows = page.getByTestId("resolved-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Auto-resolved");
  await expect(rows.nth(0)).toContainText("by the app");
  await expect(rows.nth(0)).toContainText("Note: Auto-resolved: db-backup succeeded again");
  await expect(rows.nth(1)).toContainText("by Admin");
  await expect(rows.nth(1)).toContainText("Note: Fixed in the data page");
  await expect(rows.nth(1)).not.toContainText("Auto-resolved");
  await page.screenshot({ path: `${SHOTS}/system-health-resolved-${info.project.name}.png` });
});

test("before the SQL (no note column): resolving still works, and the Resolved tab still loads", async ({ context, page }) => {
  const { patches } = await setup(context, { noNoteColumn: true });
  await (await openCard(page)).click();
  await page.getByTestId("resolve-note").fill("Some note");
  await page.getByTestId("resolve-confirm").click();
  await expect.poll(() => patches.length).toBe(1);
  expect("review_note" in patches[0]).toBe(false);
  await page.getByRole("button", { name: "Resolved", exact: true }).click();
  await expect(page.getByTestId("resolved-row")).toHaveCount(2);
});

test("an employee cannot use System Health", async ({ context, page }) => {
  const { patches } = await setup(context, { role: "employee" });
  await page.goto("/admin/system-health");
  await expect(page.getByTestId("resolve-open")).toHaveCount(0);
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("resolve-open")).toHaveCount(0);
  expect(patches.length).toBe(0);
});

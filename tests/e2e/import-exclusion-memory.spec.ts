import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { FAKE_SUPABASE, UID, mockSupabase, type MockState } from "./mockSupabase";

// Import exclusion memory (2026-12-17): the CSV import page remembers, in this browser and for this login, who was
// excluded on the last LEAD/AUTO import, pre-ticks them next time with an "Excluded last time" note, and lets the
// admin untick anyone. Mock data only; the import Edge Function is answered here, nothing real is imported.

const KEY = "dpi.importExcluded.v1";
const RAMA = "00000000-0000-4000-8000-0000000000c1";
const SANJANA = "00000000-0000-4000-8000-0000000000c2";
const TANU = "00000000-0000-4000-8000-0000000000c3";

let state: MockState;
let importBodies: { excluded_employee_ids: string[]; lead_type: string }[];
let pageErrors: string[];

async function setup(context: BrowserContext, page: Page, saved: unknown, opts: { blockOurKey?: boolean } = {}) {
  state = await mockSupabase(context);
  state.employee.role = "admin";
  state.employee.department = null;
  state.staff = [
    { id: RAMA, name: "Rama" },
    { id: SANJANA, name: "Sanjana" },
    { id: TANU, name: "Tanu Mishra" }
  ];
  importBodies = [];
  pageErrors = [];
  // WebKit reports aborted dev-server fetches on reload as "due to access control checks"; not from this page.
  page.on("pageerror", (e) => { if (!/due to access control checks/.test(e.message)) pageErrors.push(e.message); });
  await page.addInitScript(
    ([key, value, block]) => {
      if (value !== null) window.localStorage.setItem(key as string, value as string);
      if (block) {
        // Storage that throws for this feature's key only (the login session must keep working).
        const get = Storage.prototype.getItem;
        const set = Storage.prototype.setItem;
        Storage.prototype.getItem = function (k: string) {
          if (k === key) throw new Error("blocked");
          return get.call(this, k);
        };
        Storage.prototype.setItem = function (k: string, v: string) {
          if (k === key) throw new Error("blocked");
          return set.call(this, k, v);
        };
      }
    },
    [KEY, saved === null ? null : JSON.stringify(saved), !!opts.blockOurKey]
  );
  for (const rpc of ["find_active_lead_mobiles", "find_lead_conflicts"])
    await page.route(`${FAKE_SUPABASE}/rest/v1/rpc/${rpc}`, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" })
    );
  await page.route("**/functions/v1/import-leads-csv", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
    importBodies.push(JSON.parse(route.request().postData() || "{}"));
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ success: true, imported: 1, assigned: 1, duplicates: 0, batch_id: "b1", distribution_summary: {} })
    });
  });
}

const chip = (page: Page, name: string) => page.getByTestId("import-exclude-chip").filter({ hasText: new RegExp(`^${name}$`) });
const saved = (page: Page) => page.evaluate((k) => window.localStorage.getItem(k), KEY);

async function runImport(page: Page) {
  await page.locator('input[type="file"]').setInputFiles({ name: "leads.csv", mimeType: "text/csv", buffer: Buffer.from("name,mobile\nTest Person,9000000001\n") });
  await page.locator("select").first().selectOption({ label: "+ Add new source" });
  await page.getByPlaceholder("e.g. 99Acres").fill("Test source");
  await page.getByRole("button", { name: "Continue to Mapping" }).click();
  await page.getByRole("button", { name: "Continue to Preview" }).click();
  await page.getByRole("button", { name: /^Import 1 Lead$/ }).click();
  // Nobody is on shift in the mock, so the page asks first (unchanged behaviour).
  await page.getByRole("button", { name: "Yes, Import Anyway" }).click();
  await expect(page.getByText("Import complete")).toBeVisible();
}

test("remembered: last excluded are pre-ticked with the note; untick works; import saves; new import pre-ticks", async ({ page, context }) => {
  await setup(context, page, { uid: UID, ids: [RAMA, SANJANA], at: 1 });
  await page.goto("/admin/leads/import");
  const note = page.getByTestId("import-excluded-last-time");
  await expect(note).toContainText("Excluded last time:");
  await expect(note).toContainText("Rama");
  await expect(note).toContainText("Sanjana");
  await expect(chip(page, "Rama")).toHaveAttribute("aria-pressed", "true");
  await expect(chip(page, "Sanjana")).toHaveAttribute("aria-pressed", "true");
  await expect(chip(page, "Tanu Mishra")).toHaveAttribute("aria-pressed", "false");

  // Include Sanjana for this one import.
  await chip(page, "Sanjana").click();
  await expect(chip(page, "Sanjana")).toHaveAttribute("aria-pressed", "false");
  const box = await chip(page, "Sanjana").boundingBox();
  expect(box && box.height).toBeGreaterThanOrEqual(44);

  await runImport(page);
  expect(importBodies).toHaveLength(1);
  expect(importBodies[0].lead_type).toBe("LEAD");
  expect(importBodies[0].excluded_employee_ids).toEqual([RAMA]);
  expect(JSON.parse((await saved(page)) || "{}")).toMatchObject({ uid: UID, ids: [RAMA] });

  // Next import: only Rama is pre-ticked now.
  await page.getByRole("button", { name: "Start New Import" }).click();
  await expect(chip(page, "Rama")).toHaveAttribute("aria-pressed", "true");
  await expect(chip(page, "Sanjana")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("import-excluded-last-time")).not.toContainText("Sanjana");
  expect(pageErrors).toEqual([]);
});

test("nothing saved: same as before (no note, nobody ticked)", async ({ page, context }) => {
  await setup(context, page, null);
  await page.goto("/admin/leads/import");
  await expect(chip(page, "Rama")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("import-excluded-last-time")).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test("another login's memory and bad JSON are ignored", async ({ page, context }) => {
  await setup(context, page, { uid: "someone-else", ids: [RAMA], at: 1 });
  await page.goto("/admin/leads/import");
  await expect(chip(page, "Rama")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("import-excluded-last-time")).toHaveCount(0);
  await page.evaluate((k) => window.localStorage.setItem(k, "{not json"), KEY);
  await page.reload();
  await expect(chip(page, "Rama")).toHaveAttribute("aria-pressed", "false");
  expect(pageErrors).toEqual([]);
});

test("blocked storage: no crash, import still works, nothing remembered", async ({ page, context }) => {
  await setup(context, page, null, { blockOurKey: true });
  await page.goto("/admin/leads/import");
  await expect(chip(page, "Rama")).toHaveAttribute("aria-pressed", "false");
  await chip(page, "Tanu Mishra").click();
  await runImport(page);
  expect(importBodies[0].excluded_employee_ids).toEqual([TANU]);
  await page.getByRole("button", { name: "Start New Import" }).click();
  await expect(chip(page, "Tanu Mishra")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("import-excluded-last-time")).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

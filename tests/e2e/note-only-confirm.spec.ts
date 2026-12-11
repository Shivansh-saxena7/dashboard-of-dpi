import { expect, test, type Page } from "@playwright/test";
import { mockSupabase, type MockState } from "./mockSupabase";

// Note-only confirm (2026-12-11): saving only a note / reminder while the call still needs a result asks once first.
// "Choose a result" saves nothing and goes back to the status picker; "Save note only" saves exactly as before.
// With a status chosen, or no pending call, nothing extra shows. Fake Supabase only (mockSupabase.ts), no live data.

let state: MockState;
test.beforeEach(async ({ context }) => {
  state = await mockSupabase(context);
});

const savesFor = (id: string) => state.updates.filter((u) => u.p_lead_id === id).length;

function pendingCall(id: string) {
  const h = state.leads.find((l) => l.id === id)!.lead_history[0] as { last_call_click_at: string | null; outcome_at: string | null };
  h.last_call_click_at = new Date(Date.now() - 2 * 3600e3).toISOString();
  h.outcome_at = new Date(Date.now() - 3 * 3600e3).toISOString();
}

async function openLead(page: Page, id: string, name: string) {
  await page.goto(`/leads?openLead=${id}`);
  await expect(page.getByRole("button", { name: /Log Update/ })).toBeVisible();
  await expect.poll(() => page.getByText(name, { exact: true }).count()).toBeGreaterThanOrEqual(1);
}

test("result pending + no status + note -> confirm; Choose a result saves nothing; Save note only saves once", async ({ page }) => {
  pendingCall("lead-41");
  await openLead(page, "lead-41", "Test Lead 41");
  await page.getByPlaceholder("Add a note (optional)...").fill("Asked to call back later");
  await page.getByRole("button", { name: /Log Update/ }).click();
  const confirm = page.getByTestId("note-only-confirm");
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText("Save note without a result?");
  await expect(confirm).toContainText("This call still needs a result. If you save only the note, this lead will stay in 'Calls need a result'.");
  for (const b of [page.getByTestId("note-only-choose"), page.getByTestId("note-only-save")]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  await page.getByTestId("note-only-choose").click();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByTestId("status-picker").locator("button").first()).toBeFocused();
  await page.waitForTimeout(500);
  expect(savesFor("lead-41")).toBe(0);

  await page.getByRole("button", { name: /Log Update/ }).click();
  await expect(confirm).toBeVisible();
  await page.getByTestId("note-only-save").click();
  await expect(page.getByText("Update logged.")).toBeVisible();
  expect(savesFor("lead-41")).toBe(1);
  expect(state.updates.find((x) => x.p_lead_id === "lead-41")!.p_new_status).toBeNull();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByTestId("result-nudge")).toHaveText("This call still needs a result. Choose one to finish.");
});

test("result pending + status chosen -> no confirm, saved", async ({ page }) => {
  pendingCall("lead-41");
  await openLead(page, "lead-41", "Test Lead 41");
  await page.getByPlaceholder("Add a note (optional)...").fill("Busy, call later");
  await page.getByRole("button", { name: "Not Connected", exact: true }).click();
  await page.getByRole("button", { name: /Log Update/ }).click();
  await expect(page.getByText("Update logged.")).toBeVisible();
  await expect(page.getByTestId("note-only-confirm")).toHaveCount(0);
  expect(savesFor("lead-41")).toBe(1);
});

test("no pending result + note only -> no confirm, saved", async ({ page }) => {
  await openLead(page, "lead-42", "Test Lead 42");
  await page.getByPlaceholder("Add a note (optional)...").fill("General note");
  await page.getByRole("button", { name: /Log Update/ }).click();
  await expect(page.getByText("Update logged.")).toBeVisible();
  await expect(page.getByTestId("note-only-confirm")).toHaveCount(0);
  expect(savesFor("lead-42")).toBe(1);
});

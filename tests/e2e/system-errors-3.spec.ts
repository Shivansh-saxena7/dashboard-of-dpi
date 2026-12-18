import { expect, test } from "@playwright/test";
import { EMP, FAKE_SUPABASE, mockSupabase } from "./mockSupabase";

// System errors 3 (2026-12-18). Fake Supabase only.

const STAFF = { id: "emp-x", name: "Test Person", email: "person@example.test", role: "employee", department: "sales", is_active: true, rr_eligible: true, is_field_employee: false };

for (const role of ["super_admin", "admin"] as const) {
  test(`Employees page as ${role}: role and department controls only for Super Admin`, async ({ context, page }) => {
    const state = await mockSupabase(context);
    Object.assign(state.employee, { role, department: null });
    // The list read (no auth_user_id filter) gets one employee; single reads keep the mock's logged-in row.
    await context.route(/\/rest\/v1\/employees\?(?!.*auth_user_id)/, (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify([STAFF]) })
        : route.fallback()
    );
    await page.goto("/admin/employees");
    await expect(page.getByText("Test Person").first()).toBeVisible();
    const controls = [page.getByRole("button", { name: "Make HR" }), page.getByRole("button", { name: "Make Payroll" }), page.getByRole("button", { name: "Make Sales Coordinator" })];
    const note = page.getByTestId("role-locked-note");
    if (role === "super_admin") {
      for (const c of controls) await expect(c).toBeVisible();
      await expect(page.getByRole("option", { name: "Digital Marketer" })).toHaveCount(1);
      await expect(note).toHaveCount(0);
    } else {
      await expect(note).toHaveText("Only Super Admin can change role or department.");
      for (const c of controls) await expect(c).toHaveCount(0);
      await expect(page.getByRole("option", { name: "Digital Marketer" })).toHaveCount(0);
    }
    // The other controls stay for both.
    await expect(page.getByRole("button", { name: "Mark Field Employee" })).toBeVisible();
    // Error reports now name the admin who is logged in.
    expect(await page.evaluate(() => localStorage.getItem("clientIdentity:v1:employeeId"))).toBe(EMP);
  });
}

for (const { path, id } of [{ path: "/leads", id: "lead-40" }, { path: "/data", id: "data-30" }]) {
  test(`${path}: a save on a closed lead says so in plain words`, async ({ context, page }) => {
    await mockSupabase(context);
    await context.route(`${FAKE_SUPABASE}/rest/v1/rpc/log_lead_update_atomic`, (route) =>
      route.fulfill({
        status: 400,
        headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
        body: JSON.stringify({ code: "P0001", message: `log_lead_update_atomic: lead ${id} is already in a terminal status and cannot be updated`, details: null, hint: null })
      })
    );
    await page.goto(`${path}?openLead=${id}`);
    await page.getByRole("button", { name: "Not Connected", exact: true }).click();
    await page.getByPlaceholder("Add a note (optional)...").fill("Test note");
    await page.getByRole("button", { name: /Log Update/ }).click();
    await expect(page.getByText("This lead is already closed (Converted or Junk), so your update was not saved.")).toBeVisible();
    await expect(page.getByText(/terminal status/)).toHaveCount(0);
    await expect(page.getByPlaceholder("Add a note (optional)...")).toHaveValue("Test note"); // what was typed stays
  });
}

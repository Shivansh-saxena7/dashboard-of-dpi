import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { FAKE_SUPABASE, mockSupabase } from "./mockSupabase";

// Shared toast (components/AppToaster.tsx, 2026-12-07): every toast has a 44 px close button that works; an error toast
// goes away on its own after ~9 s and waits while it has focus. Fake Supabase; the wrong-password toast is the trigger.
const SHOTS = "C:/work/reports/system_errors_fix";

async function loginErrorToast(context: BrowserContext, page: Page) {
  await mockSupabase(context);
  await context.addInitScript(() => {
    try {
      localStorage.removeItem("sb-fake-supabase-auth-token");
    } catch {
      // ignore
    }
  });
  await context.route(`${FAKE_SUPABASE}/auth/v1/token**`, (route) =>
    route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "invalid_grant", error_description: "Invalid login credentials" }) })
  );
  await page.goto("/login");
  await page.getByPlaceholder("Enter your email").fill("toast-test@example.test");
  await page.getByPlaceholder("Enter password").fill("not-a-real-password");
  await page.getByPlaceholder("Enter password").press("Enter");
  const t = page.getByTestId("toast-error");
  await expect(t).toBeVisible();
  await expect(t).toContainText("Invalid email or password");
  return t;
}

test("error toast: 44 px close button closes it", async ({ context, page }, info) => {
  const t = await loginErrorToast(context, page);
  const close = t.getByTestId("toast-close");
  const box = await close.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await expect(close).toHaveAttribute("aria-label", "Close");
  await page.screenshot({ path: `${SHOTS}/toast-${info.project.name}.png` });
  await close.tap().catch(() => close.click());
  await expect(page.getByTestId("toast-error")).toHaveCount(0);
});

test("error toast goes away by itself after ~9 s (not after 4 s)", async ({ context, page }) => {
  test.setTimeout(60000);
  await loginErrorToast(context, page);
  await page.mouse.move(1, 700); // pointer away from the toast
  await page.waitForTimeout(5000);
  await expect(page.getByTestId("toast-error")).toBeVisible();
  await expect(page.getByTestId("toast-error")).toHaveCount(0, { timeout: 8000 });
});

test("error toast waits while it has focus, then goes away after focus leaves", async ({ context, page }) => {
  test.setTimeout(60000);
  const t = await loginErrorToast(context, page);
  await t.getByTestId("toast-close").focus();
  await page.waitForTimeout(11000);
  await expect(page.getByTestId("toast-error")).toBeVisible();
  await page.getByPlaceholder("Enter your email").focus();
  await expect(page.getByTestId("toast-error")).toHaveCount(0, { timeout: 12000 });
});

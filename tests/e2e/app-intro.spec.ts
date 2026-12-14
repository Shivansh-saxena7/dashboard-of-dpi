import { expect, test, type Page } from "@playwright/test";
import { mockSupabase } from "./mockSupabase";

// App intro (2026-12-14): once a day per device, Skip, 10 s hard cap, reduced motion, never under automation unless
// the test opt-in key is set. Fake Supabase only (mockSupabase.ts), no live data.
test.beforeEach(async ({ context }) => {
  await mockSupabase(context);
});

const intro = (page: Page) => page.getByTestId("app-intro");

// Automation never sees the intro by default; then opt this browser in and clear today's flag.
async function optIn(page: Page) {
  await page.goto("/login");
  await page.waitForTimeout(800);
  await expect(intro(page)).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("dpi-intro-day"))).toBeNull();
  await page.evaluate(() => {
    localStorage.setItem("dpi-intro-test", "1");
    localStorage.removeItem("dpi-intro-day");
  });
}

async function leftovers(page: Page) {
  return page.evaluate(() => ({
    overlay: document.querySelectorAll(".dpi-loader").length,
    css: document.querySelectorAll('link[href="/intro/app-loader.css"]').length,
    attr: document.documentElement.hasAttribute("data-dpi-intro")
  }));
}

test("shows on the first open of the day; Skip removes it at once; not again the same day", async ({ page }) => {
  await optIn(page);
  await page.reload();
  await expect(intro(page)).toBeVisible();
  await expect(intro(page)).toContainText("Infosystem LLP");
  await expect(intro(page)).toContainText("Designed & Developed by Shivansh Saxena");
  await expect(page.locator("form, input").first()).toBeAttached(); // the app keeps rendering underneath
  const skip = page.getByTestId("app-intro-skip");
  await expect(skip).toHaveClass(/is-on/, { timeout: 3000 });
  expect((await skip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await skip.click();
  await expect(intro(page)).toHaveCount(0, { timeout: 2000 });
  expect(await leftovers(page)).toEqual({ overlay: 0, css: 0, attr: false });
  const day = await page.evaluate(() => localStorage.getItem("dpi-intro-day"));
  expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  await page.reload();
  await page.waitForTimeout(1500);
  await expect(intro(page)).toHaveCount(0);
  await page.goto("/login?again=1");
  await page.waitForTimeout(1000);
  await expect(intro(page)).toHaveCount(0);
});

test("removes itself within 10 s even if nobody taps Skip", async ({ page }) => {
  await optIn(page);
  await page.reload();
  await expect(intro(page)).toBeVisible();
  await expect(intro(page)).toHaveCount(0, { timeout: 10_500 });
  const sinceOpen = await page.evaluate(() => performance.now());
  expect(sinceOpen).toBeLessThan(11_500);
  expect(await leftovers(page)).toEqual({ overlay: 0, css: 0, attr: false });
});

test("reduced motion: gone in about 1.5 s", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await optIn(page);
  await page.reload();
  await expect(intro(page)).toBeVisible();
  await expect(intro(page)).toHaveCount(0, { timeout: 2500 });
});

test("a failed asset load removes the cover and leaves nothing behind", async ({ page }) => {
  await optIn(page);
  await page.route("**/intro/intro.html", (r) => r.fulfill({ status: 500, body: "" }));
  await page.reload();
  await expect.poll(() => leftovers(page), { timeout: 4000 }).toEqual({ overlay: 0, css: 0, attr: false });
});

// Flash fix (2026-12-14): only cream is on screen from the first paint until the overlay is up, the overlay leaves
// with a fade (no one-frame jump), a failed load fades the cover too, and a second open the same day has no cover.
const coverState = (page: Page) =>
  page.evaluate(() => {
    const s = getComputedStyle(document.body, "::after");
    return { attr: document.documentElement.getAttribute("data-dpi-intro"), bg: s.backgroundColor, pos: s.position, opacity: Number(s.opacity), z: s.zIndex };
  });

test("flash: only cream before the overlay, fade on the way out, no cover on the next open", async ({ page }) => {
  await optIn(page);
  await page.route("**/intro/intro.html", async (r) => {
    await new Promise((res) => setTimeout(res, 1500));
    await r.continue();
  });
  await page.reload({ waitUntil: "commit" });
  await page.waitForSelector("body");
  for (let i = 0; i < 3; i++) {
    await expect(intro(page)).toHaveCount(0);
    expect(await coverState(page)).toEqual({ attr: "1", bg: "rgb(255, 253, 247)", pos: "fixed", opacity: 1, z: "2147482999" });
    await page.waitForTimeout(300);
  }
  await expect(intro(page)).toBeVisible({ timeout: 4000 });
  const ov = await intro(page).evaluate((el) => ({ bg: getComputedStyle(el).backgroundImage, opacity: getComputedStyle(el).opacity }));
  expect(ov.bg).toContain("rgb(255, 253, 247)");
  expect(ov.opacity).toBe("1");

  const skip = page.getByTestId("app-intro-skip");
  await expect(skip).toHaveClass(/is-on/, { timeout: 3000 });
  await skip.click();
  const seen: number[] = [];
  for (let i = 0; i < 40; i++) {
    const o = await page.evaluate(() => {
      const el = document.querySelector(".dpi-loader");
      return el ? Number(getComputedStyle(el).opacity) : -1;
    });
    if (o < 0) break;
    seen.push(o);
    await page.waitForTimeout(60);
  }
  expect(seen.some((o) => o > 0.05 && o < 0.95)).toBe(true); // in-between frames = a fade, not a jump
  await expect(intro(page)).toHaveCount(0, { timeout: 2000 });

  await page.unroute("**/intro/intro.html");
  await page.reload({ waitUntil: "commit" });
  await page.waitForSelector("body");
  expect(await page.evaluate(() => document.documentElement.hasAttribute("data-dpi-intro"))).toBe(false);
});

test("flash: a failed load fades the cream cover out instead of cutting it", async ({ page }) => {
  await optIn(page);
  await page.route("**/intro/intro.html", (r) => r.fulfill({ status: 500, body: "" }));
  await page.reload();
  await expect.poll(async () => (await coverState(page)).attr, { timeout: 4000, intervals: [50] }).toBe("2");
  await expect.poll(() => leftovers(page), { timeout: 2000 }).toEqual({ overlay: 0, css: 0, attr: false });
});

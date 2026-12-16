import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { EMP, FAKE_SUPABASE, mockSupabase, type MockState } from "./mockSupabase";

// No old-Home flash (2026-12-14): the last Home flag answer is kept on the device, so a fresh app open (sessionStorage
// empty) shows the right Home in its first frame; the flag is still read and followed. Every DOM commit is watched, so
// an old Home that mounts for a single frame fails the test. Fake Supabase only.
const HOMES = {
  employee: { path: "/", flag: "employee_home_mode", key: `employee-home-mode:v1:${EMP}`, newSel: '[data-testid="home3"]' },
  admin: { path: "/admin", flag: "admin_home_mode", key: "admin-home-mode:v1", newSel: '[data-testid="admin-home-v3"]' }
} as const;
type Who = keyof typeof HOMES;
let state: MockState;
let pageErrors: string[];

async function setup(context: BrowserContext, page: Page, who: Who, flag: "on" | "off") {
  state = await mockSupabase(context);
  await context.routeWebSocket(/fake-supabase\.test\/realtime\/v1\/websocket/, () => {});
  // The team numbers RPC answers "not there" (the Home has a state for it); the generic mock answer has the wrong shape.
  await context.route(`${FAKE_SUPABASE}/rest/v1/rpc/get_admin_team_today`, (route) =>
    route.fulfill({ status: 404, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ code: "PGRST202", message: "Could not find the function" }) })
  );
  if (who === "admin") Object.assign(state.employee, { role: "admin", department: null });
  state.settings[HOMES[who].flag] = flag;
  pageErrors = [];
  // WebKit reports requests cut off by a reload as page errors ("... due to access control checks."): not a crash.
  page.on("pageerror", (e) => {
    if (!/due to access control checks/.test(e.message)) pageErrors.push(e.message);
  });
  await page.addInitScript((newSel) => {
    const w = window as unknown as { __homes: string[] };
    w.__homes = [];
    const look = () => {
      const old = document.querySelector('[data-testid="admin-dashboard-refresh"]') || [...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Today Data");
      const now = document.querySelector(newSel) ? "new" : old ? "old" : null;
      if (now && w.__homes[w.__homes.length - 1] !== now) w.__homes.push(now);
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true });
  }, HOMES[who].newSel);
}
const homes = (page: Page) => page.evaluate(() => (window as unknown as { __homes: string[] }).__homes);
const saved = (page: Page, key: string) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "null"), key);
// A fresh app open: the tab memory is gone, the device memory stays. The flag read answers late on purpose.
async function coldOpen(page: Page, delayMs = 1200) {
  state.settingsDelayMs = delayMs;
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
}

for (const who of ["employee", "admin"] as const) {
  const h = HOMES[who];

  test(`${who}: remembered ON -> new Home from the first frame; a changed flag is followed both ways`, async ({ page, context }) => {
    await setup(context, page, who, "on");
    // Nothing stored: the old behaviour (old Home, then the new one once the flag is known), no crash.
    state.settingsDelayMs = 800;
    await page.goto(h.path);
    await expect.poll(() => homes(page)).toEqual(["old", "new"]);
    expect((await saved(page, h.key)).on).toBe(true);

    await coldOpen(page);
    await expect(page.locator(h.newSel).first()).toBeVisible();
    await page.waitForTimeout(2000);
    expect(await homes(page)).toEqual(["new"]);

    // Turned off: followed even when the answer is slower than the 2 s limit.
    state.settings[h.flag] = "off";
    await coldOpen(page, 2600);
    await expect.poll(() => homes(page)).toEqual(["new", "old"]);
    expect((await saved(page, h.key)).on).toBe(false);

    // Remembered OFF: the old Home only.
    await coldOpen(page);
    await expect.poll(() => homes(page)).toEqual(["old"]);
    await page.waitForTimeout(2000);
    expect(await homes(page)).toEqual(["old"]);

    // Turned on again: followed.
    state.settings[h.flag] = "on";
    await coldOpen(page);
    await expect.poll(() => homes(page)).toEqual(["old", "new"]);
    expect(pageErrors).toEqual([]);
  });

  test(`${who}: damaged or blocked localStorage, or a failed flag read -> as before, no crash, not blank`, async ({ page, context }) => {
    await setup(context, page, who, "on");
    await page.addInitScript((key) => {
      const get = Storage.prototype.getItem;
      const set = Storage.prototype.setItem;
      Storage.prototype.getItem = function (k: string) {
        if (this === window.localStorage && k === key) throw new Error("blocked");
        return get.call(this, k);
      };
      Storage.prototype.setItem = function (k: string, v: string) {
        if (this === window.localStorage && k === key) throw new Error("blocked");
        return set.call(this, k, v);
      };
    }, h.key);
    await page.goto(h.path);
    await expect(page.locator(h.newSel).first()).toBeVisible();

    state.fail.add("lead_engine_settings");
    await coldOpen(page, 0);
    await expect.poll(() => homes(page)).toEqual(["old"]);
    await page.waitForTimeout(1000);
    expect(await homes(page)).toEqual(["old"]);
    expect(pageErrors).toEqual([]);
  });
}

test("admin: an answer remembered for another login is never used", async ({ page, context }) => {
  await setup(context, page, "admin", "on");
  await page.goto("/admin");
  await expect(page.locator(HOMES.admin.newSel)).toBeVisible();
  // Same device, the stored answer belongs to a different admin; the flag is off for the one logged in now.
  state.settings.admin_home_mode = "off";
  state.settingsDelayMs = 1200;
  await page.evaluate((key) => {
    const other = JSON.stringify({ on: true, employeeId: "other-employee", uid: "other-user", at: Date.now() });
    localStorage.setItem(key, other);
    sessionStorage.setItem(key, other);
  }, HOMES.admin.key);
  await page.reload();
  await expect.poll(() => homes(page)).toEqual(["old"]);
  await page.waitForTimeout(2000);
  expect(await homes(page)).toEqual(["old"]);
  const now = await saved(page, HOMES.admin.key);
  expect(now.on).toBe(false);
  expect(now.employeeId).toBe(EMP);
  expect(pageErrors).toEqual([]);
});

import { expect, test, type Page } from "@playwright/test";
import { EMP, mockSupabase } from "./mockSupabase";

// Admin alert channel (2026-12-16): leaving the admin panel while the unread alerts were still loading used to leave a
// live "admin-anomalies" channel behind; coming back then crashed the setup ("cannot add `postgres_changes` callbacks
// ... after `subscribe()`") and that admin got no live alerts. Fake Supabase only.
test("leaving admin while alerts load leaves no channel; coming back subscribes again without an error", async ({ page, context }) => {
  const state = await mockSupabase(context);
  Object.assign(state.employee, { role: "super_admin", department: null });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let joins = 0;
  let leaves = 0;
  const topic = `realtime:admin-anomalies-${EMP}`;
  await context.routeWebSocket(/fake-supabase\.test\/realtime\/v1\/websocket/, (ws) => {
    ws.onMessage((m) => {
      const raw = JSON.parse(String(m));
      const [joinRef, ref, t, event] = Array.isArray(raw) ? raw : [raw.join_ref, raw.ref, raw.topic, raw.event];
      if (t === topic && event === "phx_join") joins += 1;
      if (t === topic && event === "phx_leave") leaves += 1;
      const payload = { status: "ok", response: {} };
      ws.send(JSON.stringify(Array.isArray(raw) ? [joinRef, ref, t, "phx_reply", payload] : { topic: t, event: "phx_reply", ref, join_ref: joinRef, payload }));
    });
  });
  let delay = 4000;
  let alertReads = 0;
  await context.route(/\/rest\/v1\/notification\?.*SYSTEM_ANOMALY_ERROR/, async (route) => {
    alertReads += 1;
    if (delay) await new Promise((r) => setTimeout(r, delay));
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" }).catch(() => {});
  });

  const go = (p: Page, href: string) => p.evaluate((h) => (window as unknown as { next: { router: { push: (x: string) => void } } }).next.router.push(h), href);
  await page.goto("/hr/attendance"); // compiled once up front, so the move below is quick
  await page.waitForTimeout(1000);
  await page.goto("/admin/settings");
  await expect.poll(() => alertReads).toBeGreaterThan(0);
  await page.evaluate(() => ((window as unknown as { __same: boolean }).__same = true));
  await go(page, "/hr/attendance"); // same document, the admin layout unmounts while the read is still open
  await expect(page).toHaveURL(/\/hr\/attendance/);
  await page.waitForTimeout(5000);
  expect(joins - leaves).toBe(0); // nothing left behind

  expect(await page.evaluate(() => (window as unknown as { __same?: boolean }).__same)).toBe(true);
  delay = 0;
  await go(page, "/admin/settings");
  await expect.poll(() => joins - leaves).toBe(1);
  await page.waitForTimeout(1000);
  expect(joins - leaves).toBe(1);
  expect(errors.filter((e) => /postgres_changes|subscribe/.test(e))).toEqual([]);
});

// App backdrop spec: built from the Admin Home v3 fake-data setup (same helpers), plus Employee Home, leads list, login.
import fs from "fs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { FAKE_SUPABASE, mockSupabase, type MockState } from "./mockSupabase";

// Admin Home v3 round 2 (2026-11-29), premium control room: hero with 5 KPI tiles, Needs your action (priority
// inbox), Team live board (filters, sort, expandable rows), Lead engine (segmented bar + extra tiles), Visits &
// bookings, System, Quick links, Social (only when opened). Team numbers from get_admin_team_today (mocked here, fake
// data); when it is missing or refused the board shows shift + workload and "—". Hero KPIs = sums of the board rows.
// No polling. Fixed clock: Fri 20 Nov 2026, 14:00 IST (same fake data as admin-home-a5). Desktop 1366x768 / 1920x1080,
// Pixel 7, iPhone 14.

const SHOTS = "C:/work/reports/admin_home_v3";
fs.mkdirSync(SHOTS, { recursive: true });
const NOW = Date.parse("2026-11-20T14:00:00+05:30");
const iso = (ms: number) => new Date(ms).toISOString();
const IST = (s: string) => iso(Date.parse(`${s}+05:30`));
const MIN = 60000;
const DAY = 86400e3;
let state: MockState;

async function setup(context: BrowserContext, page: Page, role: "admin" | "super_admin" = "admin") {
  await page.clock.setFixedTime(new Date(NOW));
  state = await mockSupabase(context);
  state.employee.role = role;
  state.employee.department = null;
  Object.assign(state.settings, {
    admin_home_mode: "on", auto_junk_enabled: true, auto_recycle_enabled: true, positive_junk_guard_mode: "enforce", restore_hold_mode: "enforce",
    reminder_hold_mode: "shadow", recycle_sibling_guard_mode: "shadow", given_lead_context_mode: "on", given_lead_context_pilot_ids: [], call_quality_enforced: false
  });
  state.heartbeats = [
    { function_name: "recycle-stale-leads", max_silence_minutes: 30, last_succeeded_at: iso(NOW - 5 * MIN) },
    { function_name: "check-lead-reminders", max_silence_minutes: 120, last_succeeded_at: iso(NOW - 40 * MIN) },
    { function_name: "db-backup", max_silence_minutes: 1560, last_succeeded_at: iso(NOW - 300 * MIN) },
    { function_name: "backup-to-google-sheets", max_silence_minutes: 1500, last_succeeded_at: iso(NOW - 500 * MIN) }
  ];
  state.backups = [{ run_at: iso(NOW - 500 * MIN), status: "SUCCESS" }];
  state.anomalyRows = [];
  state.staff = [
    { id: "e-on", name: "Olivia", is_active: true, role: "employee", department: "sales", created_at: "2026-09-01T05:00:00Z" },
    { id: "e-late", name: "Liam", is_active: true, role: "employee", department: "sales", created_at: "2026-09-01T05:00:00Z" },
    { id: "e-leave", name: "Leah", is_active: true, role: "employee", department: "sales", created_at: "2026-09-01T05:00:00Z" },
    { id: String(state.employee.id), name: "Admin", is_active: true, role, department: null, created_at: "2026-09-01T05:00:00Z" }
  ];
  state.attendanceByDate = [
    { employee_id: "e-on", date: "2026-11-20", shift_start_at: IST("2026-11-20T10:31:00"), shift_end_at: null, attendance_type: "FULL_DAY" },
    { employee_id: "e-late", date: "2026-11-20", shift_start_at: IST("2026-11-20T10:52:00"), shift_end_at: null, attendance_type: "FULL_DAY" },
    // Earlier working days (Tue 17 is the weekly off), so nobody trips the 3-working-day no-shift check.
    ...["2026-11-19", "2026-11-18", "2026-11-16"].flatMap((d) =>
      ["e-on", "e-late"].map((id) => ({ employee_id: id, date: d, shift_start_at: IST(`${d}T10:30:00`), shift_end_at: IST(`${d}T18:35:00`), attendance_type: "FULL_DAY" }))
    )
  ];
  state.attendanceRows = [
    { employee_id: "e-on", date: "2026-11-20" },
    { employee_id: "e-late", date: "2026-11-20" },
    ...["2026-11-19", "2026-11-18", "2026-11-16"].flatMap((d) => ["e-on", "e-late"].map((id) => ({ employee_id: id, date: d })))
  ];
  state.leave = [{ employee_id: "e-leave", start_date: "2026-11-18", end_date: "2026-11-24" }];
  state.cqAll = { estimated: false, employees: [{ employee_id: "e-on", by_card_type: { LEAD: { dial_clicks: 40, genuine_score: 86 }, DATA: { dial_clicks: 0, genuine_score: null } } }] };
  state.clicks = [{ clicked_at: iso(NOW - 10 * MIN), click_type: "CALL" }, { clicked_at: iso(NOW - DAY - 10 * MIN), click_type: "CALL" }];
  state.activities = [{ created_at: iso(NOW - 12 * MIN), activity_type: "STATUS_UPDATE" }];
  state.recycles = [iso(NOW - 30 * MIN)];
  state.visits = [{ created_at: iso(NOW - 50 * MIN), event_type: "VISIT" }];
}

function needsAction() {
  state.heartbeats[0].last_succeeded_at = iso(NOW - 35 * MIN); // sweep late: red
  state.anomalyRows = [{ source: "page:/leads", severity: "warning" }];
  state.transfers = [{ id: "t1" }];
}


const json = (b: unknown, status = 200) => ({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(b) });
const TEAM = {
  me: "Fake Admin Person",
  members: [
    { employee_id: "e-on", calls: [12, 9], results: [9, 6], pending: 2, missed: 1 },
    { employee_id: "e-late", calls: [3, 5], results: [1, 4], pending: 1 },
    { employee_id: "e-leave", calls: [0, 0], results: [0, 0], pending: 0 }
  ],
  engine: { added: [14, 11], assigned: [20, 18], unowned: 3 },
  to_verify: { visits: 1, bookings: 0 }
};
async function teamRpc(context: BrowserContext, mode: "ok" | "missing" | "refused") {
  await context.route(`${FAKE_SUPABASE}/rest/v1/rpc/get_admin_team_today`, (route) =>
    route.fulfill(mode === "ok" ? json(TEAM) : mode === "missing" ? json({ code: "PGRST202", message: "Could not find the function" }, 404) : json({ code: "42501", message: "not allowed" }, 403))
  );
}
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);


// ---- App backdrop (2026-11-29): one warm layered backdrop behind every page; screenshots old vs new; contrast. ----
const BSHOTS = "C:/work/reports/app_backdrop";
fs.mkdirSync(BSHOTS, { recursive: true });
const OLD = process.env.BACKDROP_OLD === "1";
const TAGNAME = OLD ? "old" : "new";
const SIZES_DESKTOP = [[1366, 768], [1920, 1080]] as const;
const SIZES_PHONE = [[375, 667], [390, 844]] as const;

// WCAG contrast of each visible heading / label against its nearest opaque background (or the backdrop's darkest
// base colour when nothing opaque is behind it).
async function minContrast(page: Page): Promise<{ min: number; worst: string }> {
  return page.evaluate(() => {
    // Any CSS colour (rgb / lab / oklch) to [r, g, b, a] through a 1x1 canvas.
    const cx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const parse = (c: string) => {
      if (!c || c === "transparent") return [0, 0, 0, 0];
      cx.clearRect(0, 0, 1, 1);
      cx.fillStyle = "#000";
      cx.fillStyle = c;
      cx.fillRect(0, 0, 1, 1);
      const d = cx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    // null = a gradient / image sits behind the text (its colour is unknown here): skipped
    // Only text that sits straight on the backdrop is measured (that is all this change touches): its background is
    // taken as the backdrop's darkest base colour. Text on a card keeps its card's colour, unchanged.
    const bgOf = (el: Element | null): number[] | null => {
      for (let e = el; e && e !== document.body; e = e.parentElement) {
        if (getComputedStyle(e).backgroundImage !== "none") return null;
        if (parse(getComputedStyle(e).backgroundColor)[3] > 0.05) return null;
      }
      return [239, 230, 210];
    };
    let min = 21;
    let worst = "";
    // Every element that holds its own words (its direct text nodes), so a line with a nested span is measured too.
    const ownText = (el: Element) => Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent ?? "").join("");
    for (const el of Array.from(document.body.querySelectorAll("*")).filter((e) => /[A-Za-z0-9]/.test(ownText(e))).slice(0, 1500)) {
      if (el.closest("[data-testid=app-backdrop]") || ["SCRIPT", "STYLE", "NOSCRIPT", "TITLE"].includes(el.tagName)) continue;
      const r = (el as HTMLElement).getBoundingClientRect();
      // words only (a lone "|" / "·" separator is decoration, not text to read)
      if (!r.width || !r.height || el.closest("[aria-hidden=true]")) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || Number(cs.opacity) < 0.5) continue;
      const fg = parse(cs.color);
      if (fg[3] < 0.5) continue;
      const bg = bgOf(el);
      if (!bg) continue;
      const a = lum(fg.slice(0, 3)), b = lum(bg);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < min) { min = ratio; worst = el.tagName + "." + String((el as HTMLElement).className).slice(0, 70) + " fg=" + cs.color + " bg=" + bg.join(","); }
    }
    return { min: Math.round(min * 100) / 100, worst };
  });
}
async function backdropChecks(page: Page) {
  if (OLD) return;
  const bd = page.getByTestId("app-backdrop");
  await expect(bd).toHaveCount(1);
  const st = await bd.evaluate((el) => { const c = getComputedStyle(el); return { pos: c.position, pe: c.pointerEvents, z: c.zIndex }; });
  expect(st).toEqual({ pos: "fixed", pe: "none", z: "-10" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.emulateMedia({ media: "print" });
  await expect(bd).toBeHidden();
  await page.emulateMedia({ media: "screen" });
}
async function shots(page: Page, name: string, project: string) {
  const sizes = project === "desktop-chromium" ? SIZES_DESKTOP : SIZES_PHONE;
  for (const [w, h] of sizes) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(600);
    await backdropChecks(page);
    const { min: c, worst } = await minContrast(page);
    console.log(`CONTRAST ${TAGNAME} ${name} ${w}x${h} ${c} | ${worst}`);
    if (!OLD) expect(c, `${name} ${w}x${h} lowest text contrast: ${worst}`).toBeGreaterThanOrEqual(4.5);
    await page.screenshot({ path: `${BSHOTS}/${TAGNAME}-${name}-${w}x${h}.png` });
  }
}

test("backdrop: Admin Home", async ({ page, context }, info) => {
  await setup(context, page);
  needsAction();
  await teamRpc(context, "ok");
  await page.goto("/admin");
  await expect(page.getByTestId("admin-home-v3")).toBeVisible();
  await page.waitForTimeout(1500);
  await shots(page, "admin-home", info.project.name);
});

test("backdrop: Employee Home", async ({ page, context }, info) => {
  const st = await mockSupabase(context);
  st.settings.employee_home_mode = "on";
  await page.goto("/");
  await expect(page.getByTestId("home3")).toBeVisible();
  await page.waitForTimeout(1500);
  await shots(page, "employee-home", info.project.name);
});

test("backdrop: leads list", async ({ page, context }, info) => {
  await mockSupabase(context);
  await page.goto("/leads");
  await expect(page.locator("#lead-card-lead-01")).toBeVisible();
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" }).catch(() => undefined);
  await page.waitForTimeout(1000);
  await shots(page, "leads", info.project.name);
});

test("backdrop: login (keeps its own dark design)", async ({ page, context }, info) => {
  await context.route("**/*fake-supabase.test/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  await page.goto("/login");
  await page.waitForTimeout(1500);
  const sizes = info.project.name === "desktop-chromium" ? SIZES_DESKTOP : SIZES_PHONE;
  for (const [w, h] of sizes) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${BSHOTS}/${TAGNAME}-login-${w}x${h}.png` });
  }
});

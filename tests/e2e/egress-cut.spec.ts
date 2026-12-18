import { expect, test, type BrowserContext, type Page, type WebSocketRoute } from "@playwright/test";
import { EMP, mockSupabase, type MockState } from "./mockSupabase";

// Egress cut (2026-12-18): the Data list reads only the leads an event names, the Leads page reads history rows only
// with the History tab open, settings and the Header's employee are asked once. Same screen, fewer reads.

type Binding = { event: string; schema: string; table: string; filter?: string; id: number };
interface FakeRealtime {
  joined: { topic: string; bindings: Binding[]; at: number }[];
  push: (topic: string, binding: Binding, record: Record<string, unknown>) => void;
}

async function fakeRealtime(context: BrowserContext): Promise<FakeRealtime> {
  const state: FakeRealtime = { joined: [], push: () => {} };
  const sockets: WebSocketRoute[] = [];
  let nextId = 1000;
  await context.routeWebSocket(/fake-supabase\.test\/realtime\/v1\/websocket/, (ws) => {
    sockets.push(ws);
    ws.onMessage((raw) => {
      let msg: unknown;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!Array.isArray(msg)) return;
      const [joinRef, ref, topic, event, payload] = msg as [string | null, string | null, string, string, any];
      if (event === "phx_join") {
        const bindings: Binding[] = (payload?.config?.postgres_changes || []).map((b: Omit<Binding, "id">) => ({ ...b, id: nextId++ }));
        state.joined.push({ topic, bindings, at: Date.now() });
        ws.send(JSON.stringify([joinRef, ref, topic, "phx_reply", { status: "ok", response: { postgres_changes: bindings } }]));
      } else if (ref) {
        ws.send(JSON.stringify([joinRef, ref, topic, "phx_reply", { status: "ok", response: {} }]));
      }
    });
  });
  state.push = (topic, binding, record) => {
    const frame = JSON.stringify([null, null, topic, "postgres_changes", {
      ids: [binding.id],
      data: { schema: binding.schema, table: binding.table, commit_timestamp: new Date().toISOString(), type: "UPDATE", record, old_record: { id: record.id }, columns: [], errors: null }
    }]);
    for (const ws of sockets) ws.send(frame);
  };
  return state;
}

let state: MockState;
let rt: FakeRealtime;
test.beforeEach(async ({ context }) => {
  state = await mockSupabase(context);
  rt = await fakeRealtime(context);
});

const DATA = `realtime:data-list-${EMP}`;
const LEADS = `realtime:lead-list-${EMP}`;
const binding = (topic: string, table: string) => [...rt.joined].reverse().find((j) => j.topic === topic)?.bindings.find((b) => b.table === table);
async function joined(topic: string) {
  await expect
    .poll(() => {
      const last = [...rt.joined].reverse().find((j) => j.topic === topic);
      return !!last && Date.now() - last.at >= 1500;
    }, { timeout: 25000, intervals: [200] })
    .toBe(true);
}
function dataReads(page: Page) {
  const reads = { full: 0, part: [] as string[] };
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (r.method() !== "GET" || u.pathname !== "/rest/v1/leads" || u.searchParams.get("lead_type") !== "eq.DATA" || !(u.searchParams.get("select") || "").includes("board_stage")) return;
    const id = u.searchParams.get("id");
    if (id) reads.part.push(id);
    else reads.full += 1;
  });
  return reads;
}
type L = { id: string; created_at?: string; board_stage?: string; name?: string; lead_history: Record<string, unknown>[] };
const data = () => state.data as unknown as L[];
const history = (id: string, over = {}) => ({ id: `h-${id}`, lead_id: id, employee_id: EMP, is_active: true, ...over });
const cardOrder = (page: Page) => page.locator('[id^="data-card-"]').evaluateAll((els) => els.map((e) => e.id));

test("/data: a changed lead is read alone; its card, tab count, search and order are right", async ({ page }) => {
  const reads = dataReads(page);
  await page.goto("/data");
  await expect(page.locator("#data-card-data-30")).toBeVisible();
  await joined(DATA);
  const before = reads.full;
  const order = await cardOrder(page);
  const tab = page.locator('[data-filter-bar="data"] button');
  const count = async (i: number) => Number(((await tab.nth(i).innerText()).match(/\d+/) || ["-1"])[0]);
  const [leads0, follow0] = [await count(0), await count(1)];

  // one save: a leads event and two history events
  state.data = data().map((l) => (l.id === "data-29" ? { ...l, name: "Changed Person" } : l.id === "data-28" ? { ...l, board_stage: "FOLLOW_UP" } : l)) as never;
  rt.push(DATA, binding(DATA, "leads")!, { id: "data-29" });
  rt.push(DATA, binding(DATA, "lead_history")!, history("data-29"));
  rt.push(DATA, binding(DATA, "lead_history")!, history("data-28"));
  await expect(page.locator("#data-card-data-29")).toContainText("Changed Person");
  await expect(page.locator("#data-card-data-28")).toHaveCount(0);
  expect([await count(0), await count(1)]).toEqual([leads0 - 1, follow0 + 1]);
  expect(await cardOrder(page)).toEqual(order.filter((id) => id !== "data-card-data-28"));
  expect(reads.full).toBe(before);
  expect(reads.part.length).toBe(1);
  expect(reads.part[0]).toContain("data-29");
  expect(reads.part[0]).toContain("data-28");

  await page.getByPlaceholder("Search name or mobile...").fill("changed person");
  await expect(page.locator('[id^="data-card-"]')).toHaveCount(1);
});

test("/data: a new lead appears and a lead given away leaves, without a full reload", async ({ page }) => {
  const reads = dataReads(page);
  const all = data();
  state.data = all.filter((l) => l.id !== "data-30") as never;
  await page.goto("/data");
  await expect(page.locator("#data-card-data-29")).toBeVisible();
  await expect(page.locator("#data-card-data-30")).toHaveCount(0);
  await joined(DATA);
  const before = reads.full;
  state.data = all.filter((l) => l.id !== "data-29") as never;
  rt.push(DATA, binding(DATA, "leads")!, { id: "data-30" });
  rt.push(DATA, binding(DATA, "lead_history")!, history("data-29", { is_active: false, ended_reason: "REASSIGNED" }));
  await expect(page.locator("#data-card-data-30")).toBeVisible();
  await expect(page.locator("#data-card-data-29")).toHaveCount(0);
  expect(reads.full).toBe(before);
});

test("/data: an event without a lead, or more than 40 leads at once, reloads the whole list", async ({ page }) => {
  const reads = dataReads(page);
  await page.goto("/data");
  await expect(page.locator("#data-card-data-30")).toBeVisible();
  await joined(DATA);
  const before = reads.full;
  rt.push(DATA, binding(DATA, "lead_history")!, { id: "h-x", employee_id: EMP });
  await expect.poll(() => reads.full).toBe(before + 1);
  for (let i = 0; i < 41; i++) rt.push(DATA, binding(DATA, "leads")!, { id: `bulk-${i}` });
  await expect.poll(() => reads.full).toBe(before + 2);
  expect(reads.part).toEqual([]);
  await expect(page.locator("#data-card-data-30")).toBeVisible();
});

test("/leads: history rows are read only when the History tab opens; the count shows before", async ({ context, page }) => {
  let rows = 0;
  let counts = 0;
  let ended = 2;
  const expose = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "content-range" };
  await context.route(/\/rest\/v1\/(employee_sla_breach_history|lead_history)\?/, async (route) => {
    const r = route.request();
    if (r.method() === "GET" && r.url().includes("employee_sla_breach_history")) {
      rows += 1;
      return route.fulfill({ status: 200, contentType: "application/json", headers: expose, body: JSON.stringify(
        Array.from({ length: ended }, (_, i) => ({ lead_history_id: `old-${i}`, lead_id: `gone-${i}`, lead_name: `Old Lead ${i}`, name: `Old Lead ${i}`, ended_reason: "SLA_BREACH", assigned_at: "2026-12-01T06:00:00Z", ended_at: "2026-12-02T06:00:00Z" }))) });
    }
    if (r.method() === "HEAD" && r.url().includes("ended_reason=not.is.null")) {
      counts += 1;
      return route.fulfill({ status: 200, headers: { ...expose, "content-range": `0-0/${ended}` } });
    }
    return route.fallback();
  });
  await page.goto("/leads");
  await expect(page.locator("#lead-card-lead-30")).toBeVisible();
  const tab = page.getByRole("button", { name: /History/ }).first();
  await expect(tab).toContainText("2");
  await joined(LEADS);
  expect(rows).toBe(0);
  ended = 3;
  rt.push(LEADS, binding(LEADS, "lead_history")!, history("lead-x", { is_active: false, ended_reason: "SLA_BREACH" }));
  await expect(tab).toContainText("3");
  expect(rows).toBe(0);
  expect(counts).toBeGreaterThan(1);
  await tab.click();
  await expect.poll(() => rows).toBeGreaterThan(0);
  await expect(page.getByText("Old Lead 0").first()).toBeVisible();
  await expect(page.getByText("No history yet")).toHaveCount(0);
});

test("/data then /leads: settings and the Header's employee are asked once, bell still opens", async ({ page }) => {
  let settings = 0;
  let me = 0;
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname === "/rest/v1/lead_engine_settings" && u.searchParams.get("select") === "*") settings += 1;
    if (r.method() === "GET" && u.pathname === "/rest/v1/employees" && u.searchParams.get("select") === "id,department,role") me += 1;
  });
  await page.goto("/data");
  await expect(page.locator("#data-card-data-30")).toBeVisible();
  await joined(DATA);
  expect(settings).toBe(1);
  expect(me).toBe(1);
  await page.locator("button:has(svg.lucide-bell)").first().click();
  await expect(page.getByText(/notification/i).first()).toBeVisible();
  expect(me).toBe(1);
});

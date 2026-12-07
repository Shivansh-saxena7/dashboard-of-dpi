import { expect, test, type BrowserContext, type WebSocketRoute } from "@playwright/test";
import { EMP, mockSupabase, type MockState } from "./mockSupabase";

// /leads realtime merge (2026-12-07). Same fake Realtime server as data-realtime.spec.ts.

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

// /leads realtime merge (2026-12-07, egress): a save fires a leads event and a lead_history event together; the list
// now reloads ONCE per burst (not once per event), and still shows the change.
const leadTopic = `realtime:lead-list-${EMP}`;
const binding = (table: string) => {
  const join = [...rt.joined].reverse().find((j) => j.topic === leadTopic);
  return join?.bindings.find((b) => b.table === table);
};
async function waitForFinalJoin() {
  await expect
    .poll(() => {
      const joins = rt.joined.filter((j) => j.topic === leadTopic);
      const last = joins[joins.length - 1];
      return !!last && !!binding("leads") && !!binding("lead_history") && Date.now() - last.at >= 1000;
    }, { timeout: 20000, intervals: [200] })
    .toBe(true);
}

test("/leads: a burst of realtime events (leads + history) reloads the list once, and the change shows", async ({ page }) => {
  let listReads = 0;
  page.on("request", (r) => {
    if (r.method() === "GET" && r.url().includes("/rest/v1/leads?") && r.url().includes("catcher_name")) listReads += 1;
  });
  await page.goto("/leads");
  await expect(page.locator("#lead-card-lead-30")).toBeVisible();
  await waitForFinalJoin();
  await page.waitForTimeout(1500);
  const before = listReads;
  // lead-30 is given to someone else: gone from this employee's list; 1 leads event + 2 history events
  state.leads = state.leads.filter((l: { id: string }) => l.id !== "lead-30") as typeof state.leads;
  rt.push(leadTopic, binding("leads")!, { id: "lead-30", current_owner_id: "someone-else" });
  rt.push(leadTopic, binding("lead_history")!, { id: "h-lead-30", lead_id: "lead-30", employee_id: EMP, is_active: false, ended_reason: "REASSIGNED" });
  rt.push(leadTopic, binding("lead_history")!, { id: "h-lead-30b", lead_id: "lead-30", employee_id: EMP, is_active: false });
  await expect(page.locator("#lead-card-lead-30")).toHaveCount(0);
  await expect(page.locator("#lead-card-lead-29")).toBeVisible();
  await page.waitForTimeout(1500);
  expect(listReads - before).toBe(1);
});

test("/leads: two bursts far apart reload twice (nothing is skipped)", async ({ page }) => {
  let listReads = 0;
  page.on("request", (r) => {
    if (r.method() === "GET" && r.url().includes("/rest/v1/leads?") && r.url().includes("catcher_name")) listReads += 1;
  });
  await page.goto("/leads");
  await expect(page.locator("#lead-card-lead-30")).toBeVisible();
  await waitForFinalJoin();
  await page.waitForTimeout(1500);
  const before = listReads;
  state.leads = state.leads.filter((l: { id: string }) => l.id !== "lead-30") as typeof state.leads;
  rt.push(leadTopic, binding("leads")!, { id: "lead-30" });
  await expect(page.locator("#lead-card-lead-30")).toHaveCount(0);
  state.leads = state.leads.filter((l: { id: string }) => l.id !== "lead-29") as typeof state.leads;
  rt.push(leadTopic, binding("lead_history")!, { id: "h-lead-29", lead_id: "lead-29", employee_id: EMP, is_active: false });
  await expect(page.locator("#lead-card-lead-29")).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(listReads - before).toBe(2);
});

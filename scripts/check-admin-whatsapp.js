// Guard for the Admin notification WhatsApp feature (2026-12-03). Run in prebuild.
// - Messages: counts + links only (never a customer's name or number); English; production links; existing filters.
// - Numbers: 10 digits starting 6-9 -> 91XXXXXXXXXX; only through the two admin-only functions; never logged.
// - Only admin pages use it (the admin layout allows only admin / super_admin).
// - The SQL draft is admin-only, revokes PUBLIC / anon, keeps the numbers table unreadable.
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const problems = [];
const check = (name, ok) => { if (!ok) problems.push(name); };

const lib = read("lib/whatsappNotify.ts");
const hook = read("lib/useEmployeeWhatsapp.ts");
const sheet = read("components/WhatsAppSheet.tsx");
const panel = read("components/NotificationWhatsApp.tsx");
const nums = read("components/EmployeeWhatsAppNumbers.tsx");
const all = lib + hook + sheet + panel + nums;

check("messages never use a lead's name or mobile", !/related_lead\b|lead\.name|lead\.mobile|\.mobile\b/.test(lib + panel));
check("no number in logs", !/console\.(log|info|warn|error)/.test(hook + sheet + panel + nums));
check("no purple / dark mode", !/purple|violet|fuchsia|dark:/.test(all));
check("database only through the two admin-only functions", !/\.from\(\s*["'`]/.test(all) && hook.includes('rpc("get_admin_employee_whatsapp")') && hook.includes('rpc("set_admin_employee_whatsapp"') && !/setInterval\(/.test(all));
check("wa.me link + production origin", lib.includes("https://wa.me/${number}?text=${encodeURIComponent(text)}") && lib.includes('APP_ORIGIN = "https://dashboard.divyapadma.com"'));
for (const f of ["recycling-tomorrow", "pending-result", "reminders-today", "followup-overdue", "visits-today", "snooze-ends-today"]) check(`link uses the existing filter ${f}`, lib.includes(`filter=${f}`));
const leadList = read("components/LeadList.tsx"), eh = read("lib/employeeHome.ts");
check("filters still exist in the leads list", leadList.includes('filterParam === "recycling-tomorrow"') && leadList.includes('filterParam === "new"') && ["pending-result", "reminders-today", "followup-overdue", "visits-today", "snooze-ends-today"].every((f) => eh.includes(`"${f}"`)));

// Only admin pages import it.
const users = (name) => {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) { if (!/node_modules|\.next/.test(p)) walk(p); } else if (/\.tsx?$/.test(e.name) && read(p).includes(`components/${name}"`)) out.push(p); } };
  walk("app"); walk("components");
  return out;
};
check("NotificationWhatsApp only on the admin notifications page", JSON.stringify(users("NotificationWhatsApp")) === JSON.stringify(["app/admin/notifications/page.tsx"]));
check("EmployeeWhatsAppNumbers only on the admin employees page", JSON.stringify(users("EmployeeWhatsAppNumbers")) === JSON.stringify(["app/admin/employees/page.tsx"]));

// Known answers.
const w = require(path.join(root, "lib/whatsappNotify.ts"));
const n = (x) => { const r = w.normalizeWhatsApp(x); return r.ok ? r.number : "ERR"; };
check("number rules", n("9876543210") === "919876543210" && n("+91 98765 43210") === "919876543210" && n("09876543210") === "919876543210" && n("5876543210") === "ERR" && n("987654321") === "ERR" && n("") === "ERR");
// Branded format (2026-12-03 v2): company heading, 18-char divider, greeting by IST time, "as of" time, one block per
// kind (emoji + bold heading with count, "Please ..." line, link alone on its own line), sign-off; never "today".
const T1405 = Date.parse("2026-11-20T14:05:00+05:30"), T0930 = Date.parse("2026-11-20T09:30:00+05:30"), T2010 = Date.parse("2026-11-20T20:10:00+05:30");
const one = (name, kind, n, lead, now) => w.combinedMessage(name, [{ kind, count: n, leadId: lead }], now);
const m = one("Mr. Fake Alpha", "no_result", 2, null, T1405);
const L = m.split("\n");
const words = (t) => t.split("\n").filter((l) => !l.startsWith("👉 ")).join("\n");
check("message: heading, divider, greeting without honorific, as-of time", L[0] === "🏡 *Divya Padma Infosystem LLP*" && L[1] === "━".repeat(18) && L[1].length === 18 && L[2] === "Good afternoon, Fake 👋" && L[3] === "Your pending work as of *2:05 PM*" && L[4] === "");
check("message: block = bold count heading, Please line, link alone", L[5] === "📞 *2 calls need a result*" && L[6] === "Please save the result" && L[7] === "👉 https://dashboard.divyapadma.com/leads?filter=pending-result");
check("message: sign-off last, never 'today' in the words", L[L.length - 1] === "Thank you, DPI CRM 🙏" && L[L.length - 2] === "━".repeat(18) && !/today/i.test(words(m)));
check("greeting by IST time", one("A", "assigned", 1, "x", T0930).includes("\nGood morning, A 👋\n") && one("A", "assigned", 1, "x", T2010).includes("\nGood evening, A 👋\n") && one("A", "assigned", 1, "x", T0930).includes("as of *9:30 AM*"));
check("message: one lead opens that lead, singular / plural", one("A", "assigned", 1, "abc", T1405).includes("🆕 *1 new lead*\nPlease call this lead\n👉 https://dashboard.divyapadma.com/leads?openLead=abc") && one("A", "assigned_data", 1, "abc", T1405).includes("👉 https://dashboard.divyapadma.com/data?openLead=abc") && one("A", "assigned", 3, "abc", T1405).includes("🆕 *3 new leads*\nPlease call these leads\n👉 https://dashboard.divyapadma.com/leads?filter=new"));
check("count 0 = no message", one("A", "assigned", 0, null, T1405) === "" && w.combinedMessage("A", [{ kind: "assigned", count: 0 }], T1405) === "");
const c = w.combinedMessage("Fake", [{ kind: "assigned", count: 1, leadId: "x" }, { kind: "no_result", count: 2 }, { kind: "assigned", count: 2 }, { kind: "assigned_data", count: 0 }], T1405);
check("combined: heading and sign-off once, most urgent first, kinds merged, empty kinds dropped", c.split("Divya Padma Infosystem LLP").length === 2 && c.split("Thank you, DPI CRM").length === 2 && c.indexOf("calls need a result") < c.indexOf("3 new leads") && c.includes("/leads?filter=new") && !c.includes("data record") && !/today/i.test(words(c)));
const everyKind = ["assigned", "assigned_data", "followups_due", "reminder_overdue", "no_activity", "no_result", "recycle_tomorrow", "recycle_today", "snooze_today", "visits_today", "attention", "leave_approved", "leave_rejected", "general"];
check("no kind's words say 'today'; every block has a Please line and a link line", everyKind.every((k) => { const b = w.blockFor(k, 2, null); return !/today/i.test(b.heading + b.please) && b.please.startsWith("Please") && b.link.startsWith("https://dashboard.divyapadma.com/"); }));
// Live counts (v3): every message from get_admin_employee_pending; no notification-based counting left; no fallback.
const pend = read("lib/useEmployeePending.ts");
check("live counts: one admin-only call, 8 s timeout, no polling, no table reads", pend.includes('rpc("get_admin_employee_pending").abortSignal(ctrl.signal)') && pend.includes("PENDING_TIMEOUT_MS = 8000") && !/setInterval\(|\.from\(\s*["'`]/.test(pend));
check("late follow-ups split in two, each lead once, together = the Home's late count; old function = off", pend.includes("const reminderSet = new Set([...m.missed, ...m.reminded]);") && pend.includes("filter((id) => reminderSet.has(id))") && pend.includes("filter((id) => !reminderSet.has(id))") && pend.includes("list.some((m) => !Array.isArray(m.reminded))") && !/followups_late/.test(pend + lib));
{
  const r = w.blockFor("reminder_overdue", 2, null), a = w.blockFor("no_activity", 1, "q");
  check("reminder overdue / no activity blocks", r.emoji === "⚠️" && r.heading === "2 reminders overdue" && r.please === "Please call or set a new reminder" && r.link.endsWith("/leads?filter=followup-overdue") && a.emoji === "⏳" && a.heading === "1 lead with no activity for 3+ days" && a.please === "Please call or update the status" && a.link.endsWith("/leads?openLead=q") && w.blockFor("snooze_today", 1, null).emoji !== "⏳");
  const c = w.combinedMessage("A", [{ kind: "no_activity", count: 3 }, { kind: "reminder_overdue", count: 2 }, { kind: "no_result", count: 1 }, { kind: "not_called_again", count: 1 }], Date.parse("2026-11-20T14:05:00+05:30"));
  check("order: calls need a result, reminder overdue, no activity, then the rest", c.indexOf("need a result") < c.indexOf("reminders overdue") && c.indexOf("reminders overdue") < c.indexOf("no activity") && c.indexOf("no activity") < c.indexOf("not called again"));
}
check("live counts: calls need a result = the Home's pending-result (isQueueable + isPendingResult)", pend.includes("isQueueable(l, now) && isPendingResult(l)"));
check("live counts: late / recycle tomorrow use the Employee Home helpers", pend.includes("isFollowUpOverdue(l, calendar)") && pend.includes("recyclingTomorrowCutoffFor(l, calendar, now)") && pend.includes('from "@/lib/employeeHome"'));
check("panel: messages only from live counts, never from notifications; disabled when live counts fail", panel.includes("useEmployeePending()") && panel.includes('"Live counts unavailable. Try again."') && panel.includes('"Nothing pending"') && !/rowCount|employeeGroups|messageFor|kindOf/.test(panel) && !/rowCount|employeeGroups|kindOf|TYPE_KIND/.test(lib));
const psql = read("supabase/sql/2026-12-03_admin_employee_pending.sql");
check("pending SQL: not called again = the Work Report's stuck_leads view; no SQL copy of calls need a result; reminded ids", psql.includes("from stuck_leads sl join mine m on m.id = sl.lead_id") && !psql.includes("'no_result'") && psql.includes("'reminded', (select") && psql.includes("lr.r < v_now"));
const nb = w.blockFor("not_called_again", 2, null), nb1 = w.blockFor("not_called_again", 1, "z");
check("not called again block", w.NOT_CALLED_AGAIN_DAYS === 3 && nb.emoji === "🔁" && nb.heading === "2 leads not called again" && nb.please === "These were not connected 3+ days ago. Please call again" && nb.link === "https://dashboard.divyapadma.com/leads" && nb1.please === "This lead was not connected 3+ days ago. Please call again" && nb1.link.endsWith("/leads?openLead=z"));
check("pending SQL draft: admin only, read-only, 5 s, revoke PUBLIC / anon, no customer name / mobile", ["security definer", "set search_path = public", "statement_timeout = '5s'", "public.is_admin()", "errcode = '42501'", "from public;", "from anon;", "to authenticated;", "stable"].every((x) => psql.includes(x)) && !/\bl\.(name|mobile)\b|\b(insert|update|delete)\s/i.test(psql.replace(/--.*$/gm, "")) && !psql.includes("\r"));

// SQL draft.
const sql = read("supabase/sql/2026-12-03_employee_whatsapp.sql");
check("SQL: admin only, 5 s, revoke PUBLIC / anon, table unreadable, number rule", ["security definer", "set search_path = public", "statement_timeout = '5s'", "public.is_admin()", "errcode = '42501'", "from public;", "from anon;", "to authenticated;", "enable row level security", "revoke all on table public.employee_whatsapp from public, anon, authenticated", "^91[6-9][0-9]{9}$"].every((x) => sql.includes(x)) && !sql.includes("\r"));

if (problems.length) {
  console.error("check-admin-whatsapp FAILED:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log("check-admin-whatsapp: OK");

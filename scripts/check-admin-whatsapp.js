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
const m = w.messageFor("Mr. Fake Alpha", "no_result", 2, null);
check("message: greeting without honorific, count, list link", m.startsWith("Hi Fake, 2 calls have no result saved.") && m.endsWith("https://dashboard.divyapadma.com/leads?filter=pending-result"));
check("message: one lead opens that lead", w.messageFor("A", "assigned", 1, "abc").endsWith("/leads?openLead=abc") && w.messageFor("A", "assigned_data", 1, "abc").endsWith("/data?openLead=abc") && w.messageFor("A", "assigned", 3, "abc").endsWith("/leads?filter=new"));
const c = w.combinedMessage("Fake", [{ kind: "assigned", count: 1, leadId: "x" }, { kind: "no_result", count: 2 }, { kind: "assigned", count: 2 }]);
check("combined: worst first, kinds merged", c.indexOf("no result") < c.indexOf("3 new leads") && c.includes("/leads?filter=new"));
check("types map", w.kindOf("RECYCLE_TOMORROW") === "recycle_tomorrow" && w.kindOf("PAUSE_EXPIRY_WARNING") === "snooze_today" && w.kindOf("SOMETHING_ELSE") === "general");

// SQL draft.
const sql = read("supabase/sql/2026-12-03_employee_whatsapp.sql");
check("SQL: admin only, 5 s, revoke PUBLIC / anon, table unreadable, number rule", ["security definer", "set search_path = public", "statement_timeout = '5s'", "public.is_admin()", "errcode = '42501'", "from public;", "from anon;", "to authenticated;", "enable row level security", "revoke all on table public.employee_whatsapp from public, anon, authenticated", "^91[6-9][0-9]{9}$"].every((x) => sql.includes(x)) && !sql.includes("\r"));

if (problems.length) {
  console.error("check-admin-whatsapp FAILED:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log("check-admin-whatsapp: OK");

// Guard for the Admin notification WhatsApp feature (2026-12-03). Run in prebuild.
// - Messages: counts + links only (never a customer's name or number); English; production links; existing filters.
// - Numbers: 10 digits starting 6-9 -> 91XXXXXXXXXX; only through the two admin-only functions; never logged.
// - Only admin pages use it (the admin layout allows only admin / super_admin).
// - The SQL drafts are admin-only, revoke PUBLIC / anon, keep the numbers table unreadable.
// - v3 (live counts): a FIXED-DATA test runs lib/pendingGroups.ts against the Employee Home helpers (queueOrder +
//   homeModel) and the leads-list filters, and fails the build on any difference.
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
const groupsSrc = read("lib/pendingGroups.ts");
const pend = read("lib/useEmployeePending.ts");
const all = lib + hook + sheet + panel + nums + groupsSrc + pend;

check("messages never use a lead's name or mobile", !/related_lead\b|lead\.name|lead\.mobile|\.mobile\b/.test(lib + panel + groupsSrc));
check("no number in logs", !/console\.(log|info|warn|error)/.test(hook + sheet + panel + nums + pend));
check("no purple / dark mode", !/purple|violet|fuchsia|dark:/.test(all));
check("database only through the admin-only functions", !/\.from\(\s*["'`]/.test(all) && hook.includes('rpc("get_admin_employee_whatsapp")') && hook.includes('rpc("set_admin_employee_whatsapp"') && !/setInterval\(/.test(all));
check("wa.me link + production origin", lib.includes("https://wa.me/${number}?text=${encodeURIComponent(text)}") && lib.includes('APP_ORIGIN = "https://dashboard.divyapadma.com"'));
for (const f of ["recycling-tomorrow", "pending-result", "reminders-today", "reminder-overdue", "no-activity", "not-called-again", "visits-today", "snooze-ends-today"]) check(`message link uses the list filter ${f}`, lib.includes(`filter=${f}`));
const leadList = read("components/LeadList.tsx"), eh = read("lib/employeeHome.ts"), lf = read("lib/leadListFilters.ts");
check("every message filter exists in the leads list", leadList.includes('filterParam === "recycling-tomorrow"') && leadList.includes('filterParam === "new"') && ["pending-result", "reminders-today", "followup-overdue", "visits-today", "snooze-ends-today"].every((f) => eh.includes(`"${f}"`)) && ["reminder-overdue", "no-activity", "not-called-again"].every((f) => lf.includes(`"${f}"`)) && leadList.includes("extraFilterFromParam(filterParam)") && leadList.includes("extraFilterLeads(result, extraFilter,"));
check("stale link: a lead that is no longer the employee's says so", leadList.includes("This lead is no longer assigned to you.") && read("components/DataList.tsx").includes("This lead is no longer assigned to you."));

// Only admin pages import it.
const users = (name) => {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) { if (!/node_modules|\.next/.test(p)) walk(p); } else if (/\.tsx?$/.test(e.name) && read(p).includes(`components/${name}"`)) out.push(p); } };
  walk("app"); walk("components");
  return out;
};
check("NotificationWhatsApp only on the admin notifications page", JSON.stringify(users("NotificationWhatsApp")) === JSON.stringify(["app/admin/notifications/page.tsx"]));
check("EmployeeWhatsAppNumbers only on the admin employees page", JSON.stringify(users("EmployeeWhatsAppNumbers")) === JSON.stringify(["app/admin/employees/page.tsx"]));

// Known answers: message format.
const w = require(path.join(root, "lib/whatsappNotify.ts"));
const n = (x) => { const r = w.normalizeWhatsApp(x); return r.ok ? r.number : "ERR"; };
check("number rules", n("9876543210") === "919876543210" && n("+91 98765 43210") === "919876543210" && n("09876543210") === "919876543210" && n("5876543210") === "ERR" && n("987654321") === "ERR" && n("") === "ERR");
const T1405 = Date.parse("2026-11-20T14:05:00+05:30"), T0930 = Date.parse("2026-11-20T09:30:00+05:30"), T2010 = Date.parse("2026-11-20T20:10:00+05:30");
const one = (name, kind, cnt, lead, now, dueAt) => w.combinedMessage(name, [{ kind, count: cnt, leadId: lead, dueAt }], now);
const m = one("Mr. Fake Alpha", "no_result", 2, null, T1405);
const L = m.split("\n");
const words = (t) => t.split("\n").filter((l) => !l.startsWith("👉 ")).join("\n");
check("message: heading, divider, greeting without honorific, as-of time", L[0] === "🏡 *Divya Padma Infosystem LLP*" && L[1] === "━".repeat(18) && L[1].length === 18 && L[2] === "Good afternoon, Fake 👋" && L[3] === "Your pending work as of *2:05 PM*" && L[4] === "");
check("message: block = bold count heading, Please line, link alone", L[5] === "📞 *2 calls need a result*" && L[6] === "Please save the result" && L[7] === "👉 https://dashboard.divyapadma.com/leads?filter=pending-result");
check("message: sign-off last, never 'today' in the words", L[L.length - 1] === "Thank you, DPI CRM 🙏" && L[L.length - 2] === "━".repeat(18) && !/today/i.test(words(m)));
check("greeting by IST time", one("A", "assigned", 1, "x", T0930).includes("\nGood morning, A 👋\n") && one("A", "assigned", 1, "x", T2010).includes("\nGood evening, A 👋\n") && one("A", "assigned", 1, "x", T0930).includes("as of *9:30 AM*"));
check("message: one lead opens that lead, singular / plural", one("A", "assigned", 1, "abc", T1405).includes("🆕 *1 new lead*\nPlease call this lead\n👉 https://dashboard.divyapadma.com/leads?openLead=abc") && one("A", "assigned_data", 1, "abc", T1405).includes("👉 https://dashboard.divyapadma.com/data?openLead=abc") && one("A", "assigned", 3, "abc", T1405).includes("🆕 *3 new leads*\nPlease call these leads\n👉 https://dashboard.divyapadma.com/leads?filter=new"));
check("data block says last 7 days", one("A", "assigned_data", 2, null, T1405).includes("📋 *2 new data records (last 7 days)*"));
check("follow-up due: one lead shows its reminder time", one("A", "followups_due", 1, "d", T1405, Date.parse("2026-11-20T18:00:00+05:30")).includes("Due at 6:00 PM. Please call on time") && one("A", "followups_due", 2, null, T1405).includes("\nPlease call on time\n"));
check("count 0 = no message", one("A", "assigned", 0, null, T1405) === "" && w.combinedMessage("A", [{ kind: "assigned", count: 0 }], T1405) === "");
const everyKind = ["assigned", "assigned_data", "followups_due", "reminder_overdue", "no_activity", "not_called_again", "no_result", "recycle_tomorrow", "recycle_today", "snooze_today", "visits_today", "attention", "leave_approved", "leave_rejected", "general"];
check("no kind's words say 'today'; every block has a link", everyKind.every((k) => { const b = w.blockFor(k, 2, null); return !/today/i.test(b.heading + b.please) && b.link.startsWith("https://dashboard.divyapadma.com/"); }));
{
  const r = w.blockFor("reminder_overdue", 2, null), a = w.blockFor("no_activity", 1, "q"), nb = w.blockFor("not_called_again", 2, null), nb1 = w.blockFor("not_called_again", 1, "z");
  check("reminder overdue / no activity / not called again blocks", r.heading === "2 reminders overdue" && r.please === "Please call or set a new reminder" && r.link.endsWith("/leads?filter=reminder-overdue") && a.heading === "1 lead with no activity for 3+ days" && a.please === "Please call or update the status" && a.link.endsWith("/leads?openLead=q") && w.blockFor("no_activity", 2, null).link.endsWith("/leads?filter=no-activity") && nb.please === "These were not connected 3+ days ago. Please call again" && nb.link.endsWith("/leads?filter=not-called-again") && nb1.please === "This lead was not connected 3+ days ago. Please call again" && w.blockFor("snooze_today", 1, null).emoji !== "⏳");
}

// Login redirect: only same-origin employee pages.
const sg = require(path.join(root, "lib/sessionGuard.ts"));
check("next: allowed employee pages", sg.safeNextPath("/leads?openLead=1") === "/leads?openLead=1" && sg.safeNextPath("/leads?filter=no-activity") === "/leads?filter=no-activity" && sg.safeNextPath("/data?openLead=2") === "/data?openLead=2" && sg.safeNextPath("/") === "/");
check("next: everything else blocked", ["//evil.example", "/\\evil.example", "https://evil.example", "http:evil", "/login", "/admin", "/leads\\..", "/leads ?x", "/hr", "", null].every((x) => sg.safeNextPath(x) === null));
check("next: login link only for the employee pages", sg.loginPathWithNext({ pathname: "/leads", search: "?openLead=7" }) === "/login?next=%2Fleads%3FopenLead%3D7" && sg.loginPathWithNext({ pathname: "/", search: "" }) === "/login" && sg.loginPathWithNext({ pathname: "/admin", search: "" }) === "/login");
for (const f of ["app/leads/page.tsx", "app/data/page.tsx", "app/page.tsx"]) check(`${f}: logged out -> login with next`, read(f).includes("router.replace(loginPathWithNext());"));
check("login: next only for the sales employee branch (role routing unchanged)", (read("app/login/page.tsx").match(/safeNextPath\(/g) || []).length === 2 && read("app/login/page.tsx").includes('router.replace("/admin");'));

// Panel: live counts only, leave, pilot, after-hours.
check("panel: messages only from live counts; off / on leave / nothing pending disable the button", panel.includes("useEmployeePending()") && read("lib/pendingFreshness.ts").includes("pendingGroups(m, calendar, generatedAt), generatedAt)") && panel.includes('"Live counts unavailable. Try again."') && panel.includes('"Nothing pending"') && panel.includes('ON_LEAVE = "On leave"') && read("lib/pendingFreshness.ts").includes("m && !m.on_leave ?") && !/rowCount|employeeGroups|messageFor|kindOf/.test(panel));
check("panel: queue skips on-leave employees; selected-only pilot; after-hours warning", panel.includes("people.filter((p) => !p.onLeave && (!selectOnly || selected.has(p.id)))") && panel.includes('data-testid="wa-select-only"') && panel.includes('data-testid="wa-after-hours"') && panel.includes("SEND_HOURS = { from: 9, to: 20 }"));
// 2026-12-09 freshness: a tap re-reads counts older than 60 s (shows "Updating counts..."), builds the message from that read,
// and never stamps Date.now() as the "as of" time.
check("freshness: tap re-reads stale counts, then builds from that read", read("lib/pendingFreshness.ts").includes("PENDING_MAX_AGE_MS = 60_000") && pend.includes("const ensureFresh = useCallback") && pend.includes("isFresh(s.fetchedAt, Date.now())") && pend.includes("generatedAt: dataTime(data, fetchedAt)") && panel.includes("const snap = await live.ensureFresh();") && panel.includes("messageFromSnapshot(snap.members.find((x) => x.employee_id === employeeId), live.calendar, snap.generatedAt)") && panel.includes('UPDATING = "Updating counts..."') && !/combinedMessage\([^)]*Date\.now\(\)/.test(panel) && !panel.includes("pendingGroups(m, live.calendar)"));
check("live counts: one admin-only call, 8 s timeout, v3 shape only, no polling", pend.includes('rpc("get_admin_employee_pending").abortSignal(ctrl.signal)') && pend.includes("PENDING_TIMEOUT_MS = 8000") && pend.includes("list.every(isPendingMemberV3)") && !/setInterval\(/.test(pend));

// FIXED-DATA TEST: message blocks vs the Employee Home helpers and the leads-list filters.
{
  const pg = require(path.join(root, "lib/pendingGroups.ts"));
  const ehm = require(path.join(root, "lib/employeeHome.ts"));
  const hv = require(path.join(root, "lib/homeV3.ts"));
  const llf = require(path.join(root, "lib/leadListFilters.ts"));
  // relative to the real clock: the Employee Home helpers read Date.now() themselves
  const NOW = Date.now(), D = 86400e3, M = 60000;
  const iso = (t) => new Date(t).toISOString();
  // [id, status, stage, sla_deadline, recycle_count, personal, paused_until, last_activity, pause_reason, assigned, outcome, call_count, last_click, first_call, first_whatsapp]
  const v = (o, k, d) => (k in o ? o[k] : d); // an explicit null stays null
  const row = (id, o) => [id, v(o, "status", "CONNECTED"), v(o, "stage", "FOLLOW_UP"), v(o, "sla", null), 0, false, v(o, "paused", null), v(o, "act", iso(NOW - 60 * M)), v(o, "reason", null), v(o, "asg", iso(NOW - 10 * D)), v(o, "out", iso(NOW - 60 * M)), v(o, "calls", 1), v(o, "click", null), v(o, "first", o.calls === 0 ? null : iso(NOW - 9 * D)), null];
  const sla = [
    row("p-old", { click: iso(NOW - 2 * 3600e3), out: iso(NOW - 3 * 3600e3) }), // calls need a result
    row("p-new", { click: iso(NOW - 10 * M), out: iso(NOW - 3 * 3600e3) }), // inside the 30-minute grace
    row("p-late", { click: iso(NOW - 2 * 3600e3), out: iso(NOW - 6 * D), act: iso(NOW - 6 * D) }), // pending + late (dedupe)
    row("o-rem", { act: iso(NOW - 6 * D), out: iso(NOW - 6 * D) }), // late, latest reminder past
    row("o-miss", { act: iso(NOW - 6 * D), out: iso(NOW - 6 * D) }), // late, missed yesterday
    row("o-none", { act: iso(NOW - 6 * D), out: iso(NOW - 6 * D) }), // late, no reminder
    row("due", { act: iso(NOW - 60 * M) }), // reminder today
    row("nca", { status: "NOT_CONNECTED", stage: "LEADS", calls: 1, click: iso(NOW - 4 * D), out: iso(NOW - 4 * D), act: iso(NOW - 4 * D) }), // not called again
    row("new1", { status: "NEW", stage: "LEADS", calls: 0, out: null, act: null, asg: iso(NOW - 2 * 3600e3), sla: iso(NOW + 5 * 3600e3) }), // untouched new
    row("snz", { reason: "SNOOZE", paused: iso(NOW + 3 * 3600e3), act: iso(NOW - D) })
  ];
  const member = { employee_id: "e", name: "A", on_leave: false, not_called_again: ["nca"], new_data: ["d1", "d2"], due: [["due", iso(NOW + 4 * 3600e3)]], missed: ["o-miss"], reminded: ["o-rem", "o-miss"], snooze: ["snz"], visits: [], sla };
  const cal = require(path.join(root, "lib/workingCalendar.ts")).parseWorkingCalendar({ timers_enabled: true, ranges: [] });
  const raw = pg.rawSets(member, cal, NOW);
  const leads = sla.map(pg.slaLead);
  const ctx = { calendar: cal, reminders: new Map([["due", NOW + 4 * 3600e3]]), missed: new Map([["o-miss", NOW]]), now: NOW };
  const home = hv.homeModel(ehm.queueOrder(leads, ctx), ctx.reminders, ctx.missed, cal, NOW);
  const homeResults = home.steps.find((s) => s.key === "results").count;
  check("fixed data: calls need a result (before grace) = the Home's", raw.pendingAll.length === homeResults && raw.pendingAll.length === 3);
  check("fixed data: 30-minute grace leaves out the fresh call", raw.no_result.length === 2 && !raw.no_result.includes("p-new"));
  check("fixed data: late = the Home's late; split = reminder overdue + no activity", raw.late.length === home.late.length && raw.reminder_overdue.length + raw.no_activity.length === raw.late.length && raw.reminder_overdue.includes("o-rem") && raw.reminder_overdue.includes("o-miss") && raw.no_activity.includes("o-none"));
  check("fixed data: new leads = the Home's New", raw.assigned.length === home.newCount && raw.assigned.includes("new1"));
  const lctx = { calendar: cal, missed: ctx.missed, reminded: new Set(member.reminded), now: NOW };
  const groups = pg.pendingGroups(member, cal, NOW);
  // list = block, lead for lead, after the message's de-duplication (one helper: pg.exclusiveSets)
  const blockIds = (gs, m, kind) => { const g = gs.find((x) => x.kind === kind); return g ? pg.exclusiveSets(m.sla.map(pg.slaLead), m, cal, NOW).sets[kind].slice().sort() : []; };
  const listIds = (ls, f, c) => llf.extraFilterLeads(ls, f, c).map((l) => l.id).sort();
  for (const [f, kind] of [["reminder-overdue", "reminder_overdue"], ["not-called-again", "not_called_again"], ["no-activity", "no_activity"]]) {
    check(`fixed data: list ?filter=${f} = its message block (same leads, same count)`, JSON.stringify(listIds(leads, f, lctx)) === JSON.stringify(blockIds(groups, member, kind)) && (groups.find((g) => g.kind === kind) || { count: 0 }).count === listIds(leads, f, lctx).length);
  }
  check("fixed data: lists leave out leads of earlier blocks (p-late is result-pending, nca is not called again)", !listIds(leads, "no-activity", lctx).includes("p-late") && !listIds(leads, "no-activity", lctx).includes("nca") && !listIds(leads, "reminder-overdue", lctx).includes("p-late"));
  // example: message "2 leads with no activity" -> the list shows 2 (before: 4, it also had the result-pending and not-called-again leads)
  const sla2 = [sla[2], sla[5], row("o-none2", { act: iso(NOW - 6 * D), out: iso(NOW - 6 * D) }), sla[7]];
  const m2 = { ...member, not_called_again: ["nca"], due: [], missed: [], reminded: [], snooze: [], new_data: [], sla: sla2 };
  const g2 = pg.pendingGroups(m2, cal, NOW), l2 = listIds(sla2.map(pg.slaLead), "no-activity", { calendar: cal, missed: new Map(), reminded: new Set(), now: NOW });
  check("example: no activity message 2 -> list 2", g2.find((g) => g.kind === "no_activity").count === 2 && JSON.stringify(l2) === JSON.stringify(["o-none", "o-none2"]) && pg.rawSets(m2, cal, NOW).no_activity.length === 4);
  // NOT_INTERESTED TEST (2026-12-10, owner-approved a1): a NOT_INTERESTED lead is never "no activity" (day 3 or day 6,
  // cooldown or recycle-ready), in the message, the Home late list or the leads list. Reminder blocks and pending
  // results keep it; the normal list (no filter / other filters) still shows it.
  {
    const il = require(path.join(root, "lib/inactivityLate.ts"));
    const ni = { status: "NOT_INTERESTED", stage: "LEADS" };
    const sla3 = [
      row("ni-d3", { ...ni, act: iso(NOW - 3.5 * D), out: iso(NOW - 3.5 * D), click: iso(NOW - 3.5 * D) }), // day 3, inside the 7-day cooldown
      row("ni-d6", { ...ni, act: iso(NOW - 6.5 * D), out: iso(NOW - 6.5 * D), click: iso(NOW - 6.5 * D) }), // day 6, recycle-ready
      row("ni-rem", { ...ni, act: iso(NOW - 6.5 * D), out: iso(NOW - 6.5 * D) }), // its own reminder is past
      row("ni-miss", { ...ni, act: iso(NOW - 6.5 * D), out: iso(NOW - 6.5 * D) }), // its own reminder missed yesterday
      row("ni-pend", { ...ni, click: iso(NOW - 2 * 3600e3), out: iso(NOW - 3 * 3600e3) }), // call still needs a result
      row("cn-d3", { act: iso(NOW - 3.5 * D), out: iso(NOW - 3.5 * D) }) // CONNECTED, day 3: still no activity
    ];
    const m3 = { ...member, not_called_again: [], new_data: [], due: [], missed: ["ni-miss"], reminded: ["ni-rem", "ni-miss"], snooze: [], visits: [], sla: sla3 };
    const leads3 = sla3.map(pg.slaLead), byId = new Map(leads3.map((l) => [l.id, l]));
    const ctx3 = { calendar: cal, reminders: new Map(), missed: new Map([["ni-miss", NOW]]), now: NOW };
    const sets3 = pg.exclusiveSets(leads3, m3, cal, NOW).sets;
    const home3 = hv.homeModel(ehm.queueOrder(leads3, ctx3), ctx3.reminders, ctx3.missed, cal, NOW);
    const homeOver = home3.late.filter((f) => f.why === "OVERDUE").map((f) => f.item.lead.id).sort();
    const listNoAct = listIds(leads3, "no-activity", { calendar: cal, missed: ctx3.missed, reminded: new Set(m3.reminded), now: NOW });
    const listOver = il.withoutInactivitySkips(ehm.homeFilterLeads(leads3, "followup-overdue", ctx3), "followup-overdue").map((l) => l.id).sort();
    const g3 = pg.pendingGroups(m3, cal, NOW), cnt = (k) => (g3.find((g) => g.kind === k) || { count: 0 }).count;
    check("not interested: the old inactivity rule did count it on day 3 and day 6 (test is real)", ehm.isFollowUpOverdue(byId.get("ni-d3"), cal) && ehm.isFollowUpOverdue(byId.get("ni-d6"), cal));
    check("not interested: never in no activity on day 3 or day 6 (message)", JSON.stringify(sets3.no_activity) === JSON.stringify(["cn-d3"]) && cnt("no_activity") === 1);
    check("not interested: never in the Home late list for inactivity", !home3.late.some((f) => ["ni-d3", "ni-d6", "ni-rem"].includes(f.item.lead.id)) && JSON.stringify(homeOver) === JSON.stringify(["cn-d3"]));
    check("not interested: never in list ?filter=no-activity / followup-overdue", JSON.stringify(listNoAct) === JSON.stringify(["cn-d3"]) && JSON.stringify(listOver) === JSON.stringify(["cn-d3"]));
    check("parity: message no activity = list no-activity = list followup-overdue = Home late (inactivity)", cnt("no_activity") === listNoAct.length && listNoAct.length === listOver.length && listOver.length === homeOver.length);
    check("not interested: its own reminders stay (reminder overdue) and a pending call stays (needs a result)", JSON.stringify(sets3.reminder_overdue.slice().sort()) === JSON.stringify(["ni-miss", "ni-rem"]) && home3.late.some((f) => f.item.lead.id === "ni-miss" && f.why === "MISSED") && sets3.no_result.includes("ni-pend"));
    check("not interested: still in the normal list (no filter / other filters)", il.withoutInactivitySkips(leads3, null).length === leads3.length && il.withoutInactivitySkips(leads3, "pending-result").length === leads3.length);
    check("not interested: display only (calculateSLAStatus / isFollowUpOverdue untouched, one helper in three places)",
      !read("lib/calculateSLAStatus.ts").includes("inactivityLate") && groupsSrc.includes("leads.filter(skipsInactivityLate)") && read("lib/homeV3.ts").includes("isInactivityLate(lead, calendar)") && leadList.includes("withoutInactivitySkips(result, homeFilter)"));
  }
  const ids = groups.reduce((s, g) => s + g.count, 0);
  const union = new Set(pg.PRIORITY.flatMap((k) => raw[k] || []));
  check("fixed data: each lead in one block only; total = distinct leads", ids === union.size && groups.find((g) => g.kind === "no_result").count === 2 && groups.find((g) => g.kind === "not_called_again").count === 1 && groups.find((g) => g.kind === "not_called_again").leadId === "nca" && groups.find((g) => g.kind === "no_activity").count === 1 && groups.find((g) => g.kind === "no_activity").leadId === "o-none");
  check("fixed data: priority order and due time", JSON.stringify(groups.map((g) => g.kind)) === JSON.stringify(["no_result", "reminder_overdue", "not_called_again", "no_activity", "followups_due", "snooze_today", "assigned", "assigned_data"]) && groups.find((g) => g.kind === "followups_due").dueAt === NOW + 4 * 3600e3);
  const msg = w.combinedMessage("A", groups, NOW);
  {
    // FRESHNESS TEST: counts read 2 hours ago -> the message says "as of" that read's time, not now; and the
    // 30-minute grace is judged at that time (a click 10 min before the read is still in grace, even 2 hours later).
    // The whole "as of *time*" is compared: between 2 and 3 PM the plain "2:58 PM" is also inside "12:58 PM" (23 Dec).
    const fr = require(path.join(root, "lib/pendingFreshness.ts"));
    const READ = NOW - 2 * 3600e3;
    const mm = { ...member, not_called_again: ["x1"], due: [], missed: [], reminded: [], snooze: [], visits: [], new_data: [], sla: [row("g", { click: iso(READ - 10 * M), out: iso(READ - 3 * 3600e3) })] };
    const old = fr.messageFromSnapshot(mm, cal, READ);
    check("freshness: an old read keeps its own 'as of' time", old.includes(`as of *${w.istClock(READ)}*`) && (w.istClock(READ) === w.istClock(NOW) || !old.includes(`as of *${w.istClock(NOW)}*`)));
    check("freshness: grace is judged at the read time, not at build time", !pg.pendingGroups(mm, cal, READ).some((g) => g.kind === "no_result") && pg.pendingGroups(mm, cal, NOW).some((g) => g.kind === "no_result") && !/calls? need/i.test(old));
    check("freshness: generated_at wins, else the fetch time; 60 s window", fr.dataTime({ generated_at: iso(READ) }, NOW) === Date.parse(iso(READ)) && fr.dataTime({}, NOW) === NOW && fr.isFresh(NOW - 59e3, NOW) && !fr.isFresh(NOW - 61e3, NOW) && !fr.isFresh(null, NOW));
  }
  check("fixed data: message has no customer detail and no 'today'", !/today/i.test(words(msg)) && !/\d{10}/.test(msg.replace(/https?:\S+/g, "")));
}

// SQL drafts.
const psql = read("supabase/sql/2026-12-03_admin_employee_pending.sql");
check("pending SQL: stuck_leads rule, reminded, due times, data last 7 days, visits still running today, on_leave, ids only", psql.includes("from stuck_leads sl join mine m on m.id = sl.lead_id") && psql.includes("lr.r < v_now") && psql.includes("jsonb_build_array(m.id, rem.r)") && psql.includes("m.assigned_at >= v_now - interval '7 days'") && psql.includes("m.paused_until >= v_now and m.paused_until < v_end") && psql.includes("'on_leave', exists") && !psql.includes("'no_result'") && !psql.includes("'new_leads'"));
check("pending SQL draft: admin only, read-only, 5 s, revoke PUBLIC / anon, no customer name / mobile", ["security definer", "set search_path = public", "statement_timeout = '5s'", "public.is_admin()", "errcode = '42501'", "from public;", "from anon;", "to authenticated;", "stable"].every((x) => psql.includes(x)) && !/\bl\.(name|mobile)\b|\b(insert|update|delete)\s/i.test(psql.replace(/--.*$/gm, "")) && !psql.includes("\r"));
const sql = read("supabase/sql/2026-12-03_employee_whatsapp.sql");
check("numbers SQL: admin only, 5 s, revoke PUBLIC / anon, table unreadable, number rule", ["security definer", "set search_path = public", "statement_timeout = '5s'", "public.is_admin()", "errcode = '42501'", "from public;", "from anon;", "to authenticated;", "enable row level security", "revoke all on table public.employee_whatsapp from public, anon, authenticated", "^91[6-9][0-9]{9}$"].every((x) => sql.includes(x)) && !sql.includes("\r"));

if (problems.length) {
  console.error("check-admin-whatsapp FAILED:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log("check-admin-whatsapp: OK");

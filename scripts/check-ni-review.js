#!/usr/bin/env node
// NI Review (2026-12-17): known answers for lib/niReview.ts, plus static checks that the page and its SQL stay
// read-only, admin-only and within the approved scope (no hash-locked file, no purple, no dark mode).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
function load(file) {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  const mod = { exports: {} };
  new Function("module", "exports", "require", outputText)(mod, mod.exports, require);
  return mod.exports;
}
const N = load(path.join(root, "lib/niReview.ts"));

const problems = [];
const check = (name, ok) => { if (!ok) problems.push(name); };
const eq = (name, got, want) => check(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`, JSON.stringify(got) === JSON.stringify(want));

const NOW = Date.parse("2026-12-17T11:00:00Z"); // 16:30 IST
const row = (over) => ({ lead_id: "e4437d50-73ab-4478-8437-933ed8bc7f32", owner_id: "o1", owner_name: "Rashmi", source: "99 Acre", status: "NOT_INTERESTED", board_stage: "FOLLOW_UP", recycle_count: 0, ni_at: "2026-12-17T10:48:00Z", protected_until: "2026-12-20T07:34:00Z", group: "followup_timer", ...over });

// Labels the user asked for, in English.
eq("group labels", N.NI_REVIEW_GROUPS.map((g) => N.NI_REVIEW_GROUP_LABEL[g]), ["Stuck: junk refused", "Stuck: follow-up timer", "Not interested on Follow-up/Visit", "Personal"]);

// Days since the result.
eq("days: same day", N.daysSince("2026-12-17T10:48:00Z", NOW), 0);
eq("days: 46", N.daysSince("2026-11-01T10:00:00Z", NOW), 46);
eq("days: missing", N.daysSince(null, NOW), null);
eq("days: future clamps to 0", N.daysSince("2026-12-18T10:00:00Z", NOW), 0);
eq("IST day", N.istDay("2026-12-20T07:34:00Z"), "20 Dec");
eq("IST day just after midnight IST", N.istDay("2026-12-16T18:40:00Z"), "17 Dec");

// What blocks the lead.
eq("reason: follow-up timer with protection", N.blockReason(row({}), NOW), "Restore protection until 20 Dec holds the follow-up recycle");
eq("reason: follow-up timer, protection over", N.blockReason(row({ protected_until: "2026-12-10T07:34:00Z" }), NOW), "Restore protection holds the follow-up recycle");
eq("reason: junk refused", N.blockReason(row({ group: "junk_refused", board_stage: "LEADS", recycle_count: 3 }), NOW), "Auto-junk refused: had a positive result before (3 recycles)");
eq("reason: NI on Visit", N.blockReason(row({ group: "ni_followup", board_stage: "VISIT" }), NOW), "Visit stage: follow-up timer runs, not the Not-interested cooldown");
eq("reason: personal", N.blockReason(row({ group: "personal" }), NOW), "Personal lead: never recycled");

// CSV: header, one line per row, quoting, no customer fields.
const csv = N.niReviewCsv([row({}), row({ lead_id: "x2", owner_name: 'A, "B"', source: null, group: "junk_refused", board_stage: "LEADS", recycle_count: 3, protected_until: null })], NOW);
const lines = csv.trimEnd().split("\r\n");
eq("csv header", lines[0], "lead_id,owner,source,last_result,stage,days_since_result,group,blocked_by,protected_until");
eq("csv row 1", lines[1], "e4437d50-73ab-4478-8437-933ed8bc7f32,Rashmi,99 Acre,Not interested,Follow-up,0,Stuck: follow-up timer,Restore protection until 20 Dec holds the follow-up recycle,20 Dec");
eq("csv row 2 quoting", lines[2], 'x2,"A, ""B""",,Not interested,Leads,0,Stuck: junk refused,Auto-junk refused: had a positive result before (3 recycles),');
check("csv: no name/mobile columns", !/name|mobile|phone/i.test(lines[0].replace("owner", "")));

// Parse: unknown group dropped, bad numbers default.
const parsed = N.parseNiReviewPage({ total: 3, groups: { junk_refused: 2, bogus: 9 }, owners: [{ id: "o1", name: "Rashmi", count: 2 }, { name: "no id" }], rows: [row({}), row({ group: "bogus" }), { nope: 1 }] });
eq("parse", { total: parsed.total, groups: parsed.groups, owners: parsed.owners.length, rows: parsed.rows.length }, { total: 3, groups: { junk_refused: 2 }, owners: 1, rows: 1 });
eq("parse empty", N.parseNiReviewPage(null), { total: 0, groups: {}, owners: [], rows: [] });

// Static: the page is read-only and in scope.
const page = read("app/admin/ni-review/page.tsx");
const rpcs = [...page.matchAll(/\.rpc\("([a-z_]+)"/g)].map((m) => m[1]);
eq("page: only the review RPC", [...new Set(rpcs)], ["admin_ni_review_list"]);
check("page: no direct table read or write", !/\.from\(/.test(page) && !/\.(insert|update|upsert|delete)\(/.test(page));
check("page: shared skin", page.includes('from "@/components/leadCardSkin"'));
for (const locked of ["AdminSocialDashboard", "lib/employeeHome", "calculateSLAStatus", "components/LeadCard\"", "components/DataCard\"", "components/AdminLeadCard\"", "app/admin/leads/page", "app/coordinator"])
  check(`page: does not import ${locked}`, !page.includes(locked));
for (const f of ["app/admin/ni-review/page.tsx", "lib/niReview.ts"]) {
  const s = read(f);
  check(`${f}: no purple/violet/indigo`, !/purple|violet|indigo|fuchsia/i.test(s));
  check(`${f}: no dark mode`, !/\bdark:/.test(s));
}
check("page: buttons are 44px (h-11 / min-h-11)", /min-h-11/.test(page) && read("components/leadCardSkin.tsx").includes('FB_LINK = "inline-flex h-11'));
check("menu link", read("app/admin/layout.tsx").includes('href:"/admin/ni-review"') && read("components/navIcons.ts").includes('"/admin/ni-review"'));

// Static: the SQL is admin-only, read-only, bounded.
const sql = read("supabase/sql/2026-12-17_admin_ni_review_list.sql").replace(/^\s*--.*$/gm, "");
check("sql: security definer + search_path", /security definer/.test(sql) && /set search_path = public/.test(sql));
check("sql: 5 s statement timeout", /set statement_timeout = '5s'/.test(sql));
check("sql: stable (read-only)", /\bstable\b/.test(sql));
check("sql: admin role check", /current_employee_role\(\), ''\) not in \('admin', 'super_admin'\)/.test(sql));
check("sql: page size capped at 500", /least\(coalesce\(p_limit, 200\), 500\)/.test(sql));
check("sql: no writes", !/\b(insert into|update\s+\w+\s+set|delete from|perform log_)/i.test(sql));
check("sql: revoke public/anon", /revoke all on function public\.admin_ni_review_list\(int, int, uuid, text\) from public, anon/.test(sql));
check("sql: no customer name / mobile returned (only the employee's name)", !/'(mobile|mobile_normalized|email|lead_name|customer)'/.test(sql) && !/\b[ls]\.(name|mobile|mobile_normalized|email)\b/.test(sql) && (sql.match(/trim\(e\.name\)/g) || []).length === 3);
check("sql rollback drops the function", read("supabase/sql/2026-12-17_admin_ni_review_list_rollback.sql").includes("drop function if exists public.admin_ni_review_list(int, int, uuid, text);"));

if (problems.length) {
  console.error("check-ni-review FAILED:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log("check-ni-review: all known answers pass.");

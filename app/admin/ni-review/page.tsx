"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown, Download, RefreshCw } from "lucide-react";
import { supabase } from "@/lib/supabase";
import PageHeader from "@/components/PageHeader";
import AdminLeadHistoryModal from "@/components/AdminLeadHistoryModal";
import { CARD_SKIN, FB_CHEVRON, FB_LINK, FB_SELECT, fbTab, fbTabCount, BODY_TEXT, LABEL_TEXT } from "@/components/leadCardSkin";
import {
  NI_REVIEW_CSV_MAX,
  NI_REVIEW_GROUPS,
  NI_REVIEW_GROUP_LABEL,
  NI_REVIEW_PAGE_SIZE,
  blockReason,
  daysSince,
  niReviewCsv,
  parseNiReviewPage,
  resultLabel,
  stageLabel,
  type NiReviewGroup,
  type NiReviewPage,
  type NiReviewRow
} from "@/lib/niReview";

// NI Review (2026-12-17): Not-interested leads that cannot move on by themselves (auto-junk refused, follow-up timer
// held, Not interested on Follow-up/Visit, personal). READ-ONLY: the admin opens a lead's history here and uses the
// existing tools (Leads page) to reassign, junk or keep it. Admin-only like every /admin page; the RPC checks again.
export default function NiReviewPage() {
  const [owner, setOwner] = useState<string>("");
  const [group, setGroup] = useState<NiReviewGroup | "">("");
  const [page, setPage] = useState<NiReviewPage | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "missing" | "error">("loading");
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const [historyFor, setHistoryFor] = useState<NiReviewRow | null>(null);

  const fetchPage = useCallback(
    (offset: number, limit: number) =>
      supabase.rpc("admin_ni_review_list", { p_limit: limit, p_offset: offset, p_owner: owner || null, p_group: group || null }),
    [owner, group]
  );

  const load = useCallback(async () => {
    setState("loading");
    const { data, error } = await fetchPage(0, NI_REVIEW_PAGE_SIZE);
    if (error) {
      setState(error.code === "PGRST202" || error.code === "42883" ? "missing" : "error");
      setError(error.message);
      return;
    }
    setPage(parseNiReviewPage(data));
    setState("ok");
  }, [fetchPage]);

  useEffect(() => {
    load();
  }, [load]);

  async function loadMore() {
    if (!page) return;
    setMore(true);
    const { data, error } = await fetchPage(page.rows.length, NI_REVIEW_PAGE_SIZE);
    setMore(false);
    if (error) {
      setError(error.message);
      return;
    }
    const next = parseNiReviewPage(data);
    setPage({ ...page, rows: [...page.rows, ...next.rows] });
  }

  async function downloadCsv() {
    if (!page) return;
    setCsvBusy(true);
    const rows = [...page.rows];
    while (rows.length < Math.min(page.total, NI_REVIEW_CSV_MAX)) {
      const { data, error } = await fetchPage(rows.length, 500);
      if (error) break;
      const next = parseNiReviewPage(data).rows;
      if (next.length === 0) break;
      rows.push(...next);
    }
    setCsvBusy(false);
    const blob = new Blob([niReviewCsv(rows.slice(0, NI_REVIEW_CSV_MAX), Date.now())], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ni-review-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const now = Date.now();
  const allCount = page ? NI_REVIEW_GROUPS.reduce((s, g) => s + (page.groups[g] || 0), 0) : 0;

  return (
    <div className="max-w-6xl pb-24">
      <div className="mb-5">
        <PageHeader
          eyebrow="Leads"
          title="NI Review"
          description="Leads marked Not interested that cannot move on by themselves. Open a lead and use the Leads page to reassign, junk or keep it. Nothing changes here."
        />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="ni-review-filters">
        <div className="relative w-full sm:w-64">
          <select
            aria-label="Owner"
            data-testid="ni-review-owner"
            className={FB_SELECT}
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
          >
            <option value="">All owners</option>
            {(page?.owners || []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} ({o.count})
              </option>
            ))}
          </select>
          <ChevronDown size={14} className={FB_CHEVRON} />
        </div>
        <button type="button" className={FB_LINK} onClick={load} data-testid="ni-review-refresh">
          <RefreshCw size={14} className="mr-1.5" /> Refresh
        </button>
        <button
          type="button"
          className={FB_LINK}
          onClick={downloadCsv}
          disabled={!page || page.total === 0 || csvBusy}
          data-testid="ni-review-csv"
        >
          <Download size={14} className="mr-1.5" /> {csvBusy ? "Preparing..." : "Download CSV"}
        </button>
        <Link href="/admin/leads" className={FB_LINK} data-testid="ni-review-leads-link">
          Open Leads page
        </Link>
      </div>

      <div className="mb-4 flex flex-wrap gap-2" role="tablist" data-testid="ni-review-groups">
        <button type="button" role="tab" aria-selected={group === ""} className={`${fbTab(group === "")} min-h-11`} onClick={() => setGroup("")}>
          All <span className={fbTabCount(group === "")}>{allCount}</span>
        </button>
        {NI_REVIEW_GROUPS.map((g) => (
          <button
            key={g}
            type="button"
            role="tab"
            aria-selected={group === g}
            data-testid={`ni-review-group-${g}`}
            className={`${fbTab(group === g)} min-h-11`}
            onClick={() => setGroup(g)}
          >
            {NI_REVIEW_GROUP_LABEL[g]} <span className={fbTabCount(group === g)}>{page?.groups[g] || 0}</span>
          </button>
        ))}
      </div>

      {state === "loading" && <p className="text-sm" style={{ color: LABEL_TEXT }}>Loading...</p>}
      {state === "missing" && <p className="text-sm" style={{ color: LABEL_TEXT }} data-testid="ni-review-missing">This page is not switched on yet.</p>}
      {state === "error" && <p className="text-sm text-red-600" data-testid="ni-review-error">Could not load: {error}</p>}

      {state === "ok" && page && (
        <>
          <p className="mb-2 text-[13px] font-semibold" style={{ color: LABEL_TEXT }} data-testid="ni-review-total">
            {page.total} lead{page.total === 1 ? "" : "s"}
          </p>
          {page.rows.length === 0 ? (
            <p className="text-sm" style={{ color: LABEL_TEXT }} data-testid="ni-review-empty">No leads here.</p>
          ) : (
            <ul className="space-y-2" data-testid="ni-review-list">
              {page.rows.map((r) => {
                const days = daysSince(r.ni_at, now);
                return (
                  <li key={r.lead_id} className="rounded-[16px] p-3" style={CARD_SKIN} data-testid="ni-review-row">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]" style={{ color: BODY_TEXT }}>
                      <span className="font-mono font-bold" title={r.lead_id}>{r.lead_id.slice(0, 8)}</span>
                      <span className="font-semibold">{r.owner_name || "-"}</span>
                      <span>{r.source || "-"}</span>
                      <span>{resultLabel(r.status)} · {stageLabel(r.board_stage)}</span>
                      <span data-testid="ni-review-days">{days === null ? "-" : `${days} day${days === 1 ? "" : "s"}`}</span>
                      <span className="rounded-full border border-[#e6d9bb] bg-[#FFFDF8] px-2 py-0.5 text-[12px] font-bold text-[#7d6028]">
                        {NI_REVIEW_GROUP_LABEL[r.group]}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[12.5px]" style={{ color: LABEL_TEXT }} data-testid="ni-review-reason">
                        {blockReason(r, now)}
                      </p>
                      <button type="button" className={FB_LINK} onClick={() => setHistoryFor(r)} data-testid="ni-review-history">
                        Open lead history
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {page.rows.length < page.total && (
            <button type="button" className={`${FB_LINK} mt-3`} onClick={loadMore} disabled={more} data-testid="ni-review-more">
              {more ? "Loading..." : `Show more (${page.total - page.rows.length} left)`}
            </button>
          )}
        </>
      )}

      {historyFor && (
        <AdminLeadHistoryModal
          leadId={historyFor.lead_id}
          leadName=""
          leadType="LEAD"
          leadStatus={historyFor.status || undefined}
          leadBoardStage={historyFor.board_stage || undefined}
          onClose={() => setHistoryFor(null)}
        />
      )}
    </div>
  );
}

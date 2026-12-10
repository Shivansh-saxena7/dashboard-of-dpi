// Lead card look (2026-12-10 redesign, Option P): ONE place for the card surface, the gold top line, the
// gold hairline tower art, the status chip and the 4 alert tones. Used by LeadCardV2, DataCardV2 and
// AdminLeadCardV2 only. Look only: nothing here reads or changes data. To remove the art, make CardArt return null.
import type { CSSProperties } from "react";
import { FACT_LABEL, NEUTRAL_TAG, raised, TAG } from "@/lib/leadCardLook";

// Text colours (contrast on the cream card >= 4.5:1): body, labels, project.
export const BODY_TEXT = "#334155";
export const LABEL_TEXT = "#526071";
export const PROJECT_TEXT = "#7d6028";
export const SKIN_FACT_LABEL = FACT_LABEL.replace("text-[#6f6553]", "text-[#526071]");

// Card: smooth cream gradient, warm hairline border, soft shadow. FactIcon reads the --tone-* vars.
export const CARD_SKIN: CSSProperties = {
  background: "linear-gradient(180deg, #FBF9F4 0%, #F3ECDA 100%)",
  borderColor: "#ece3cf",
  ["--tone-tint" as string]: "#f6efdc",
  ["--tone-ring" as string]: "#e6d9bb",
  ["--tone-ink" as string]: PROJECT_TEXT,
  ["--card-shadow" as string]: "inset 0 1px 0 rgba(255,255,255,.9), 0 1px 2px rgba(125,96,40,.06), 0 10px 24px -12px rgba(125,96,40,.20)",
  ["--card-shadow-hover" as string]: "inset 0 1px 0 rgba(255,255,255,.9), 0 2px 4px rgba(125,96,40,.08), 0 14px 28px -12px rgba(125,96,40,.26)"
};

// Gold hairline towers (inline SVG, no network). The strokes carry their own gradient (0 near the text corner,
// ~32% at the bottom-right); the mask fades the left side out too.
const ART_P = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='400' viewBox='0 0 300 400' preserveAspectRatio='xMaxYMax slice'%3E%3Cdefs%3E%3ClinearGradient id='g' gradientUnits='userSpaceOnUse' x1='10' y1='0' x2='300' y2='400'%3E%3Cstop offset='0' stop-color='%23D4AF37' stop-opacity='0.0'/%3E%3Cstop offset='0.2' stop-color='%23D4AF37' stop-opacity='0.0'/%3E%3Cstop offset='0.5' stop-color='%239c7a1f' stop-opacity='0.2'/%3E%3Cstop offset='0.8' stop-color='%239c7a1f' stop-opacity='0.3'/%3E%3Cstop offset='1' stop-color='%239c7a1f' stop-opacity='0.3'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cg fill='none' stroke='url(%23g)' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M96.0 418.0L165.6 -83.7' stroke-width='0.7' stroke-opacity='0.6'/%3E%3Cpath d='M132.0 432.0L174.9 -80.1' stroke-width='0.7' stroke-opacity='0.6'/%3E%3Cpath d='M176.0 419.0L186.4 -83.5' stroke-width='0.7' stroke-opacity='0.6'/%3E%3Cpath d='M165.6 -83.7L174.9 -80.1L186.4 -83.5' stroke-width='0.7' stroke-opacity='0.6'/%3E%3Cpath d='M165.6 -83.7L177.0 -87.1L186.4 -83.5' stroke-width='0.5' stroke-opacity='0.3'/%3E%3Cpath d='M100.7 384.4L134.9 397.7L176.7 385.4' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M105.2 351.5L137.7 364.1L177.4 352.4' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M109.7 319.2L140.5 331.1L178.0 320.0' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M114.1 287.5L143.2 298.8L178.7 288.3' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M118.4 256.5L145.8 267.2L179.3 257.3' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M122.6 226.3L148.4 236.3L180.0 227.0' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M126.7 196.8L150.9 206.2L180.6 197.4' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M130.7 168.0L153.4 176.9L181.2 168.7' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M134.5 140.1L155.8 148.4L181.7 140.7' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M138.3 113.1L158.1 120.8L182.3 113.7' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M141.9 87.0L160.3 94.2L182.8 87.5' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M145.4 61.9L162.5 68.6L183.4 62.4' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M148.7 37.9L164.5 44.0L183.8 38.3' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M151.9 15.0L166.5 20.7L184.3 15.4' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M154.9 -6.5L168.3 -1.3L184.8 -6.1' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M157.6 -26.6L170.0 -21.8L185.2 -26.2' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M160.2 -45.0L171.6 -40.5L185.6 -44.7' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M162.5 -61.3L173.0 -57.2L185.9 -61.0' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M164.3 -74.9L174.2 -71.1L186.2 -74.7' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M154.0 425.5L180.6 -81.8' stroke-width='0.5' stroke-opacity='0.3'/%3E%3Cpath d='M178.0 424.0L189.6 -239.5' stroke-width='0.9'/%3E%3Cpath d='M236.0 442.0L191.4 -238.9' stroke-width='0.9'/%3E%3Cpath d='M284.0 423.0L192.8 -239.5' stroke-width='0.9'/%3E%3Cpath d='M189.6 -239.5L191.4 -238.9L192.8 -239.5' stroke-width='0.9'/%3E%3Cpath d='M189.6 -239.5L191.1 -240.1L192.8 -239.5' stroke-width='0.7' stroke-opacity='0.6'/%3E%3Cpath d='M178.5 394.3L234.0 411.5L279.9 393.4' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M179.0 365.0L232.0 381.4L275.9 364.1' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M179.5 336.0L230.1 351.7L271.9 335.2' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M180.0 307.4L228.2 322.4L268.0 306.6' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M180.5 279.2L226.3 293.4L264.1 278.5' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M181.0 251.4L224.4 264.9L260.3 250.7' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M181.5 224.0L222.6 236.8L256.5 223.3' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M182.0 197.0L220.7 209.0L252.8 196.4' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M182.4 170.5L218.9 181.8L249.2 169.8' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M182.9 144.3L217.2 155.0L245.6 143.7' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M183.4 118.6L215.5 128.6L242.0 118.1' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M183.8 93.4L213.8 102.7L238.6 92.9' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M184.2 68.7L212.1 77.4L235.2 68.2' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M184.7 44.5L210.5 52.5L231.8 44.0' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M185.1 20.8L208.9 28.2L228.6 20.4' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M185.5 -2.3L207.3 4.4L225.4 -2.7' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M185.9 -24.9L205.8 -18.7L222.3 -25.3' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M186.3 -46.9L204.3 -41.3L219.3 -47.2' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M186.6 -68.2L202.9 -63.2L216.4 -68.5' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M187.0 -88.9L201.5 -84.4L213.5 -89.2' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M187.3 -108.9L200.2 -104.9L210.8 -109.1' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M187.7 -128.1L198.9 -124.6L208.1 -128.3' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M188.0 -146.5L197.6 -143.5L205.6 -146.6' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M188.3 -163.9L196.5 -161.4L203.2 -164.1' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M188.6 -180.4L195.4 -178.3L200.9 -180.5' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M188.9 -195.8L194.3 -194.1L198.8 -195.9' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M189.1 -209.8L193.4 -208.5L196.9 -209.9' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M189.3 -222.3L192.5 -221.3L195.2 -222.4' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M189.5 -232.8L191.8 -232.0L193.7 -232.8' stroke-width='0.6' stroke-opacity='0.8'/%3E%3Cpath d='M260.0 432.5L192.1 -239.2' stroke-width='0.5' stroke-opacity='0.5'/%3E%3Cpath d='M258.0 416.0L198.2 -178.9' stroke-width='0.8' stroke-opacity='0.8'/%3E%3Cpath d='M300.0 430.0L203.2 -177.2' stroke-width='0.8' stroke-opacity='0.8'/%3E%3Cpath d='M352.0 414.0L209.4 -179.1' stroke-width='0.8' stroke-opacity='0.8'/%3E%3Cpath d='M198.2 -178.9L203.2 -177.2L209.4 -179.1' stroke-width='0.8' stroke-opacity='0.8'/%3E%3Cpath d='M198.2 -178.9L204.4 -180.8L209.4 -179.1' stroke-width='0.6' stroke-opacity='0.5'/%3E%3Cpath d='M254.9 385.3L295.0 398.7L344.6 383.4' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M251.9 355.1L290.1 367.8L337.4 353.3' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M248.9 325.3L285.2 337.4L330.3 323.5' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M245.9 295.9L280.5 307.4L323.2 294.2' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M243.0 267.0L275.8 277.9L316.3 265.4' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M240.2 238.6L271.1 248.9L309.5 237.1' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M237.3 210.6L266.6 220.4L302.8 209.3' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M234.6 183.2L262.1 192.4L296.2 181.9' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M231.9 156.3L257.7 165.0L289.8 155.1' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M229.2 130.0L253.5 138.1L283.5 128.8' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M226.6 104.2L249.3 111.8L277.3 103.1' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M224.1 79.0L245.2 86.1L271.2 78.0' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M221.6 54.5L241.2 61.0L265.4 53.6' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M219.2 30.6L237.3 36.6L259.6 29.7' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M216.9 7.4L233.5 12.9L254.1 6.6' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M214.6 -15.1L229.8 -10.0L248.7 -15.8' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M212.4 -36.8L226.3 -32.2L243.5 -37.5' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M210.3 -57.7L222.9 -53.5L238.5 -58.3' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M208.3 -77.7L219.7 -73.9L233.7 -78.2' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M206.4 -96.7L216.6 -93.3L229.1 -97.2' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M204.6 -114.6L213.7 -111.6L224.8 -115.1' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M202.9 -131.3L210.9 -128.7L220.8 -131.7' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M201.4 -146.6L208.4 -144.3L217.2 -147.0' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M200.0 -160.2L206.2 -158.2L213.9 -160.5' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M198.9 -171.6L204.4 -169.7L211.2 -171.8' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M326.0 422.0L206.3 -178.2' stroke-width='0.5' stroke-opacity='0.4'/%3E%3Cpath d='M140.0 438.0L161.0 144.8' stroke-width='0.8' stroke-opacity='0.7'/%3E%3Cpath d='M180.0 454.0L184.2 154.1' stroke-width='0.8' stroke-opacity='0.7'/%3E%3Cpath d='M210.0 441.0L201.6 146.6' stroke-width='0.8' stroke-opacity='0.7'/%3E%3Cpath d='M161.0 144.8L184.2 154.1L201.6 146.6' stroke-width='0.8' stroke-opacity='0.7'/%3E%3Cpath d='M161.0 144.8L178.4 137.3L201.6 146.6' stroke-width='0.6' stroke-opacity='0.4'/%3E%3Cpath d='M142.8 399.1L180.6 414.2L208.9 402.0' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M145.5 361.7L181.1 376.0L207.8 364.4' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M148.0 326.0L181.6 339.4L206.8 328.5' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M150.5 291.9L182.1 304.6L205.8 294.3' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M152.8 259.8L182.6 271.8L204.9 262.1' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M154.9 229.9L183.0 241.2L204.0 232.0' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M156.9 202.5L183.4 213.1L203.3 204.5' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M158.6 178.2L183.7 188.3L202.6 180.1' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M160.1 157.9L184.0 167.5L202.0 159.7' stroke-width='0.6' stroke-opacity='0.6'/%3E%3Cpath d='M195.0 447.5L192.9 150.4' stroke-width='0.5' stroke-opacity='0.3'/%3E%3Cpath d='M60.0 412.0L330.0 412.0' stroke-width='0.6' stroke-opacity='0.5'/%3E%3C/g%3E%3C/svg%3E")`;
// Text sits on the left / top (project, name, Owner, note): lines there are almost gone; only the empty
// bottom-right corner keeps them strong.
const ART_MASK = "linear-gradient(105deg, transparent 40%, rgba(0,0,0,.35) 62%, #000 86%)";
const ART_STYLE: CSSProperties = {
  backgroundImage: ART_P,
  backgroundRepeat: "no-repeat",
  backgroundPosition: "right bottom",
  backgroundSize: "auto 100%",
  WebkitMaskImage: ART_MASK,
  maskImage: ART_MASK
};

/** 2px gold accent line at the top of the card. */
export function CardTopLine() {
  return <div className="h-[2px] shrink-0" style={{ background: "linear-gradient(90deg, #e9d48f 0%, #D4AF37 45%, #b8922c 100%)" }} aria-hidden="true" />;
}

/** The art layer. The card must be `relative isolate overflow-hidden`; this sits behind all its content. */
export function CardArt() {
  return <div className="pointer-events-none absolute inset-0 -z-10" style={ART_STYLE} aria-hidden="true" data-card-art="p" />;
}

// Status chip: one family (neutral chip + a coloured dot); the colour says the status group.
export const STATUS_CHIP: CSSProperties = NEUTRAL_TAG;
const STATUS_DOT: Record<string, string> = {
  NEW: "#2563eb",
  CONNECTED: "#16a34a",
  CONVERTED: "#16a34a",
  NOT_CONNECTED: "#d97706",
  SWITCHED_OFF: "#d97706",
  NOT_INTERESTED: "#d1343a",
  JUNK: "#64748b"
};
export const statusDot = (status: string): string => STATUS_DOT[status] || "#64748b";

// Alerts: 4 tones only. red = overdue, amber = due soon, slate = waiting, green = ok.
export type AlertTone = "bad" | "warn" | "info" | "ok";
export const ALERT: Record<AlertTone, CSSProperties> = {
  bad: raised("#fff1ee", "#fbd5d5", "#b42318"),
  warn: raised("#fff6e5", "#fbe3b6", "#92400e"),
  info: raised("#f1f5f9", "#e2e8f0", "#334155"),
  ok: raised("#ecf8f1", "#c7ecd9", "#166534")
};
export const ALERT_FOR_TONE: Record<"NEW" | "FOLLOW_UP" | "OVERDUE" | "QUIET", AlertTone> = { OVERDUE: "bad", FOLLOW_UP: "warn", QUIET: "info", NEW: "ok" };

// Chips: one height (24px) for every chip on the three cards.
export const SKIN_TAG = TAG.replace("h-[22px]", "h-6");

// Gold outline button / chip (View History, Journey).
export const GOLD_OUTLINE: CSSProperties = raised("#FFFDF8", "#d9c58f", "#7d6028");

// Call: deeper solid green, white label and icon (white on #15803d = 5.0:1). Applied on top of callStyle(tone);
// the palette's light success green (#e2f7eb) stays as the button's outer rim.
export const CALL_SOLID: CSSProperties = {
  background: "linear-gradient(180deg, #15803d 0%, #166534 100%)",
  color: "#ffffff",
  ["--call-icon" as string]: "#ffffff",
  boxShadow: "inset 0 1px 0 rgba(255,255,255,.18), 0 0 0 1px #e2f7eb, 0 6px 14px -8px rgba(22,101,52,.45)"
};

// Last-note row: the "No note yet" state gets the same full-width box as a note.
export const NOTE_ROW = "w-full [&>[data-testid=last-note-none]]:flex [&>[data-testid=last-note-none]]:w-full [&>[data-testid=last-note-none]]:rounded-[12px] [&>[data-testid=last-note-none]]:px-2.5 [&>[data-testid=last-note-none]]:py-2";

// Full-width alert strip (timer text + exact time in one box).
export const ALERT_STRIP = "flex w-full flex-wrap items-start gap-x-2 gap-y-0.5 rounded-[12px] px-3 py-2 text-[12.5px] font-extrabold leading-snug";

// ---- Filter bar (2026-12-10): same cream / gold / slate look as the cards. Classes only. ----
// Panel around tabs + search + selects.
export const FB_SURFACE = "rounded-[16px] border border-[#e6d9bb] bg-[linear-gradient(180deg,#FBF9F4_0%,#F3ECDA_100%)] p-2.5 shadow-[0_1px_2px_rgba(125,96,40,.06),0_8px_20px_-12px_rgba(125,96,40,.18)]";
export const FB_PANEL = `mx-4 mt-3 flex flex-col gap-2.5 ${FB_SURFACE}`;
// Sticky bar variant (Data list): cream, hairline bottom border.
export const FB_STICKY = "sticky top-16 z-20 mt-2 space-y-2 border-b border-[#e6d9bb] bg-[#FBF9F4]/95 px-4 py-2 backdrop-blur";
// Search box: 44px, white on cream, gold focus ring.
export const FB_SEARCH = "w-full h-11 rounded-[12px] bg-white border border-[#e6d9bb] pl-10 pr-3 text-sm text-[#334155] placeholder:text-[#526071] outline-none focus:ring-2 focus:ring-[#D4AF37]/50 focus:border-[#D4AF37] transition";
export const FB_SEARCH_ICON = "absolute left-3.5 top-1/2 -translate-y-1/2 text-[#526071] pointer-events-none";
// Selects / date inputs: one height (44px).
export const FB_SELECT = "appearance-none w-full h-11 rounded-[12px] bg-white border border-[#e6d9bb] pl-3 pr-8 text-xs font-semibold text-[#334155] outline-none focus:ring-2 focus:ring-[#D4AF37]/50 focus:border-[#D4AF37] transition";
export const FB_INPUT = "h-11 rounded-[12px] bg-white border border-[#e6d9bb] px-3 text-xs font-semibold text-[#334155] outline-none focus:ring-2 focus:ring-[#D4AF37]/50 focus:border-[#D4AF37] appearance-none";
export const FB_CHEVRON = "absolute right-2.5 top-1/2 -translate-y-1/2 text-[#526071] pointer-events-none";
// Selects grid: 2 columns on a phone, 3 on a tablet, 6 on a desktop.
export const FB_GRID = "grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6";
// Stage tabs: active = slate fill + gold underline; inactive = cream with slate text. 44px.
export const fbTab = (active: boolean) =>
  `flex items-center gap-1.5 shrink-0 h-11 px-3.5 rounded-[12px] text-sm font-bold transition ${
    active ? "bg-[#1e293b] text-white shadow-[inset_0_-3px_0_#D4AF37,0_4px_10px_-4px_rgba(15,23,42,.35)]" : "bg-[#FFFDF8] text-[#334155] border border-[#e6d9bb]"
  }`;
export const fbTabCount = (active: boolean) => `text-[11px] font-bold px-1.5 py-0.5 rounded-full ${active ? "bg-white/15 text-white" : "bg-[#f6efdc] text-[#7d6028]"}`;
// On / off filter buttons: on = gold, off = white. 44px.
export const fbToggle = (on: boolean) =>
  `h-11 rounded-[12px] px-3 text-xs font-semibold border transition ${on ? "bg-[#f6efdc] border-[#D4AF37] text-[#7d6028]" : "bg-white border-[#e6d9bb] text-[#334155]"}`;
// Active filter chip: 28px gold-outline chip inside a 44px tap area (the whole button clears the filter, as before).
export const FB_CHIP_TAP = "inline-flex min-h-11 items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]/60";
export const FB_CHIP = "inline-flex h-7 items-center gap-1.5 rounded-full border border-[#D4AF37] bg-[#FFFDF8] px-3 text-[12.5px] font-semibold text-[#7d6028]";
// Text-style action in the bar (Select All Filtered / Clear): gold outline, 44px.
export const FB_LINK = "inline-flex h-11 items-center rounded-[12px] border border-[#e6d9bb] bg-[#FFFDF8] px-3.5 text-[13px] font-bold text-[#7d6028] transition hover:bg-[#f6efdc] disabled:opacity-60";

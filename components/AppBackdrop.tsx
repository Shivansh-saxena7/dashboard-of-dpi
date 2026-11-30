// App backdrop (2026-11-29): one warm, layered background behind every page (admin, employee, coordinator, HR,
// payroll). Fixed, behind everything, never clickable, hidden when printing, no animation (nothing moves, so reduced
// motion and phones need nothing special and there is no layout shift). CSS gradients + two tiny inline SVGs only.
// Layers: (1) champagne base gradient, (2) four soft blurred gold / amber / champagne orbs, (3) very fine grain,
// (4) a faint dotted grid + a city-skyline outline at the bottom (a real-estate hint), (5) a soft vignette.
// Colours: only the palette tokens below (Header / lead card gold and champagne). Pages whose own design is dark
// (login) keep their own opaque background on top of this.
export const BACKDROP_TOKENS = {
  base: ["#FBF9F4", "#F4EFE3", "#EFE6D2"],
  gold: "#D4AF37",
  amber: "#fbe3b6",
  champagne: "#F3ECDA",
  line: "#9c7a1f"
} as const;

const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 0.6 0 0 0 0 0.48 0 0 0 0 0.12 0 0 0 0.55 0'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)'/%3E%3C/svg%3E\")";

export default function AppBackdrop() {
  const t = BACKDROP_TOKENS;
  return (
    <div aria-hidden data-testid="app-backdrop" className="app-backdrop pointer-events-none fixed inset-0 -z-10 overflow-hidden print:hidden" style={{ contain: "strict" }}>
      {/* 1. base */}
      <div className="absolute inset-0" style={{ background: `linear-gradient(170deg, ${t.base[0]} 0%, ${t.base[1]} 55%, ${t.base[2]} 100%)` }} />
      {/* 2. orbs (depth): radial gradients, no CSS blur filter (cheap to paint on phones) */}
      <div className="absolute -left-[16vw] -top-[20vh] rounded-full" style={{ width: "80vh", height: "80vh", background: `radial-gradient(circle, ${t.gold}38 0%, transparent 70%)` }} />
      <div className="absolute -right-[14vw] top-[10vh] rounded-full" style={{ width: "72vh", height: "72vh", background: `radial-gradient(circle, ${t.amber}B3 0%, transparent 70%)` }} />
      <div className="absolute bottom-[-26vh] left-[16vw] rounded-full" style={{ width: "78vh", height: "78vh", background: `radial-gradient(circle, ${t.champagne}E6 0%, transparent 70%)` }} />
      <div className="absolute bottom-[2vh] right-[12vw] hidden sm:block rounded-full" style={{ width: "44vh", height: "44vh", background: `radial-gradient(circle, ${t.gold}26 0%, transparent 70%)` }} />
      {/* 3. grain */}
      <div className="absolute inset-0 opacity-[0.04]" style={{ backgroundImage: GRAIN, backgroundSize: "160px 160px" }} />
      {/* 4. dotted grid + skyline outline */}
      <div className="absolute inset-0 opacity-[0.05]" style={{ backgroundImage: `radial-gradient(${t.line} 1px, transparent 1.2px)`, backgroundSize: "26px 26px" }} />
      <svg className="absolute bottom-0 left-0 h-[22vh] min-h-[120px] w-full opacity-[0.05]" viewBox="0 0 1200 200" preserveAspectRatio="xMidYMax slice" fill="none" stroke={t.line} strokeWidth="2">
        <path d="M0 200V150h60v-40h40v40h30V90h50v60h20V60l40-30 40 30v90h30v-70h60v70h20V40h70v110h30v-50h40v50h30V70l35-25 35 25v80h25v-60h55v60h30V100h45v50h40V55h65v95h25v-40h40v40h30V80l40-28 40 28v70h30v-45h50v45h40v50" />
        <path d="M200 60v90M330 70v80M520 40v110M690 70v80M880 55v95M1030 80v70" strokeDasharray="4 10" />
      </svg>
      {/* 5. vignette */}
      <div className="absolute inset-0" style={{ background: `radial-gradient(ellipse 120% 90% at 50% 35%, transparent 55%, rgba(156,122,31,0.10) 100%)` }} />
    </div>
  );
}

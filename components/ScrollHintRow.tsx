"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

// A horizontally scrollable row (tabs, chips) that shows a soft fade + a 44px arrow on the side that has more
// content, so it is clear the row scrolls (2026-12-09, admin UI fix 1). The arrow scrolls by most of a screen width.
// fade: "cream" on the page background, "white" inside a white card.
export default function ScrollHintRow({ children, className = "", fade = "cream" }: { children: ReactNode; className?: string; fade?: "cream" | "white" }) {
  const fadeL = fade === "white" ? "from-white via-white/90" : "from-[#faf7f0] via-[#faf7f0]/90";

  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setMore({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, []);

  const scrollBy = (dir: 1 | -1) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.8, behavior: "smooth" });

  return (
    <div className="relative">
      <div ref={ref} className={`flex overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}>
        {children}
      </div>
      {more.left && (
        <div className={`pointer-events-none absolute inset-y-0 left-0 flex w-14 items-center bg-gradient-to-r ${fadeL} to-transparent`}>
          <button
            type="button"
            aria-label="Scroll left"
            onClick={() => scrollBy(-1)}
            className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-sm"
          >
            <ChevronLeft size={18} />
          </button>
        </div>
      )}
      {more.right && (
        <div className={`pointer-events-none absolute inset-y-0 right-0 flex w-14 items-center justify-end bg-gradient-to-l ${fadeL} to-transparent`}>
          <button
            type="button"
            aria-label="Scroll right"
            onClick={() => scrollBy(1)}
            className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-sm"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      )}
    </div>
  );
}

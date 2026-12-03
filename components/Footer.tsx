export default function Footer() {
  return (
    <div className="mt-auto w-full pt-6 sm:pt-10" data-testid="app-footer-wrap">
    <footer className="w-full pt-4 sm:pt-6 border-t border-slate-200" data-testid="app-footer">
      <div className="flex flex-col items-center gap-1.5 sm:gap-2 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-2">
          <span className="h-px w-6 bg-gradient-to-r from-transparent to-[#B8860B]/40" />
          <p className="text-[11px] font-semibold text-slate-600 tracking-wide">
            DIVYA PADMA INFOSYSTEM LLP
          </p>
          <span className="h-px w-6 bg-gradient-to-l from-transparent to-[#B8860B]/40" />
        </div>

        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center">
          <span className="text-[#7d6028] font-bold text-[10.5px]">Mr. Ashwani Srivastava</span>
          <span className="text-slate-300 text-[10px]">&amp;</span>
          <span className="text-[#7d6028] font-bold text-[10.5px]">Mrs. Anamika Sinha</span>

          <span className="text-slate-300 text-[9px]">|</span>

          <span className="text-[9.5px] text-slate-600">
            Designed &amp; Developed by <span className="text-slate-600 font-medium">Shivansh Saxena</span>
          </span>

          <span className="text-slate-300 text-[9px]">|</span>

          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[9.5px] font-medium text-slate-500">
            Version 2.0
          </span>
        </div>
      </div>
    </footer>
    </div>
  );
}
// App intro (2026-12-14): the cinematic cream/gold intro shown once a day per device on cold open.
//
// How it works:
//   1. APP_INTRO_BOOT runs inline in <head> before the first paint. If today (IST) has not had the intro on this
//      device, it saves today's date, sets <html data-dpi-intro="1"> and a plain cream cover (APP_INTRO_COVER_CSS)
//      hides the half-drawn page until the intro is on screen. Its own 10 s timer always removes the cover.
//   2. <AppIntro /> (root layout) calls startAppIntro() once per page load. Only when the boot script marked this
//      load does it fetch /intro/app-loader.css + /intro/intro.html (static files, never in the app bundle),
//      mount the fixed overlay and play it. Nothing waits for it: auth, data and realtime run underneath.
//   3. Skip (44px, shows after 1.2 s), Esc, the normal end (~9.9 s) or the 10 s hard cap fade/remove it. Any error
//      removes it at once. Afterwards no element, stylesheet, listener or timer is left.
// Never shown: a second time the same IST day on this device, on route change / refresh / focus / realtime
// (AppIntro sits in the root layout and runs once per page load; the day flag is set before it plays), or under
// automation (navigator.webdriver), unless the test opt-in key below is set.
export const INTRO_DAY_KEY = "dpi-intro-day";
export const INTRO_TEST_KEY = "dpi-intro-test";
export const INTRO_ATTR = "data-dpi-intro";
export const INTRO_CSS_URL = "/intro/app-loader.css";
export const INTRO_MARKUP_URL = "/intro/intro.html";
export const INTRO_LOGO_URL = "/intro/logo.svg";
export const INTRO_HARD_CAP_MS = 10_000;
export const INTRO_EXIT_AT_MS = 9_000;
export const INTRO_FADE_MS = 900;
export const INTRO_REDUCED_EXIT_AT_MS = 600;
export const INTRO_SKIP_AFTER_MS = 1_200;
export const INTRO_LOAD_TIMEOUT_MS = 3_000;
// Cover fade (2026-12-14 flash fix): when the cover goes without the overlay (load error/timeout, boot safety timer)
// it fades out instead of vanishing in one frame.
export const INTRO_COVER_FADE_MS = 400;

// Today in IST as YYYY-MM-DD, whatever the device timezone.
export function istDayKey(nowMs: number): string {
  return new Date(nowMs + 330 * 60_000).toISOString().slice(0, 10);
}

// The one rule for "play the intro on this load?" (kept identical to APP_INTRO_BOOT below; the guard checks both).
export function shouldPlayIntro(storedDay: string | null, today: string, webdriver: boolean, testOptIn: boolean): boolean {
  if (storedDay === today) return false;
  if (webdriver && !testOptIn) return false;
  return true;
}

export function isLowEndDevice(deviceMemory: number | undefined, cores: number | undefined): boolean {
  return (typeof deviceMemory === "number" && deviceMemory <= 2) || (typeof cores === "number" && cores <= 4);
}

// "1" = solid cream cover (blocks taps); "2" = the same cover fading out, then the attribute is removed. No attribute
// (every later open the same day) = no cover at all, so the app shows at once.
export const APP_INTRO_COVER_CSS = `html[${INTRO_ATTR}] body::after{content:"";position:fixed;inset:0;z-index:2147482999;background:#fffdf7;transition:opacity ${INTRO_COVER_FADE_MS}ms ease}html[${INTRO_ATTR}="2"] body::after{opacity:0;pointer-events:none}`;

export const APP_INTRO_BOOT = `(function(){try{var d=document.documentElement,ls=window.localStorage;var t=new Date(Date.now()+19800000).toISOString().slice(0,10);if(ls.getItem("${INTRO_DAY_KEY}")===t)return;if(navigator.webdriver&&ls.getItem("${INTRO_TEST_KEY}")!=="1")return;ls.setItem("${INTRO_DAY_KEY}",t);d.setAttribute("${INTRO_ATTR}","1");setTimeout(function(){if(d.getAttribute("${INTRO_ATTR}")!=="1")return;d.setAttribute("${INTRO_ATTR}","2");setTimeout(function(){d.removeAttribute("${INTRO_ATTR}")},${INTRO_COVER_FADE_MS})},${INTRO_HARD_CAP_MS});}catch(e){}})();`;

let started = false;

export function startAppIntro(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const doc = document;
  const root = doc.documentElement;
  if (root.getAttribute(INTRO_ATTR) !== "1") return;

  let el: HTMLDivElement | null = null;
  let link: HTMLLinkElement | null = null;
  const timers: number[] = [];
  let done = false;

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") exit();
  };
  const finish = () => {
    if (done) return;
    done = true;
    timers.forEach((t) => window.clearTimeout(t));
    try {
      doc.removeEventListener("keydown", onKey);
      el?.remove();
      link?.remove();
    } catch {
      /* nothing left to undo */
    }
    const hadOverlay = el !== null;
    el = null;
    link = null;
    if (hadOverlay || root.getAttribute(INTRO_ATTR) !== "1") {
      root.removeAttribute(INTRO_ATTR);
      return;
    }
    // The overlay never came (load error/timeout): fade the cream cover out instead of a one-frame jump to the page.
    root.setAttribute(INTRO_ATTR, "2");
    window.setTimeout(() => {
      if (root.getAttribute(INTRO_ATTR) === "2") root.removeAttribute(INTRO_ATTR);
    }, INTRO_COVER_FADE_MS);
  };
  function exit() {
    if (done) return;
    if (!el) return finish();
    el.classList.add("is-exit");
    timers.push(window.setTimeout(finish, INTRO_FADE_MS));
  }

  try {
    // Hard cap counted from navigation start, so the whole thing is gone within 10 s of opening the app.
    const elapsed = Math.max(0, Math.round(performance.now()));
    const left = Math.max(0, INTRO_HARD_CAP_MS - elapsed);
    timers.push(window.setTimeout(finish, left));

    link = doc.createElement("link");
    link.rel = "stylesheet";
    link.href = INTRO_CSS_URL;
    const cssReady = new Promise<void>((resolve, reject) => {
      link!.onload = () => resolve();
      link!.onerror = () => reject(new Error("intro css"));
    });
    doc.head.appendChild(link);
    const markup = fetch(INTRO_MARKUP_URL).then((r) => (r.ok ? r.text() : Promise.reject(new Error("intro markup"))));
    const timeout = new Promise<never>((_, reject) => {
      timers.push(window.setTimeout(() => reject(new Error("intro load timeout")), INTRO_LOAD_TIMEOUT_MS));
    });

    Promise.race([Promise.all([markup, cssReady]), timeout])
      .then(([html]) => {
        if (done) return;
        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
        const nav = navigator as Navigator & { deviceMemory?: number };
        const box = doc.createElement("div");
        box.className = "dpi-loader" + (isLowEndDevice(nav.deviceMemory, nav.hardwareConcurrency) ? " dpi-loader--lite" : "");
        box.setAttribute("data-testid", "app-intro");
        box.setAttribute("role", "presentation");
        box.style.setProperty("--logo-url", `url(${INTRO_LOGO_URL})`);
        box.innerHTML = html;
        const skip = doc.createElement("button");
        skip.type = "button";
        skip.className = "dpi-loader__skip";
        skip.textContent = "Skip";
        skip.setAttribute("aria-label", "Skip intro");
        skip.setAttribute("data-testid", "app-intro-skip");
        skip.addEventListener("click", exit);
        box.appendChild(skip);
        doc.body.appendChild(box);
        el = box;
        root.removeAttribute(INTRO_ATTR);
        doc.addEventListener("keydown", onKey);
        timers.push(window.setTimeout(() => skip.classList.add("is-on"), reduced ? 0 : INTRO_SKIP_AFTER_MS));
        const room = Math.max(0, INTRO_HARD_CAP_MS - Math.round(performance.now()) - INTRO_FADE_MS);
        timers.push(window.setTimeout(exit, Math.min(reduced ? INTRO_REDUCED_EXIT_AT_MS : INTRO_EXIT_AT_MS, room)));
      })
      .catch(() => finish());
  } catch {
    finish();
  }
}

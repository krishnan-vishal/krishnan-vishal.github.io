/*=====================================================
  GPIR WEBSITE
  Version 1.1
======================================================*/

let websiteInitialized = false;

// ASK GPIR is present on many static pages. Load the same local deterministic
// contract used by LangGraph and Satori without adding a remote runtime.
const gpirVisualContractReady = globalThis.GPIRVisualContract
    ? Promise.resolve(globalThis.GPIRVisualContract)
    : import("/assets/js/gpir-visual-contract.js")
        .then(() => globalThis.GPIRVisualContract || null)
        .catch(() => null);

function gpirVisualDescription(record){
    void gpirVisualContractReady;
    return globalThis.GPIRVisualContract ? {...globalThis.GPIRVisualContract.describe(record), recordKey: globalThis.GPIRVisualContract.recordKey(record)} : {
        template: "network",
        asset: "/assets/images/intelligence/templates/network.svg",
        version: "M44-VISUAL-2"
    };
}

function initializeWebsiteOnce(){

    if(websiteInitialized) return;

    websiteInitialized = true;

    initializeWebsite();

}

// This bundle is loaded at the end of <body>, so the navigation and search
// controls can become interactive immediately. Keep the DOMContentLoaded
// fallback for pages that move the script into <head> in the future.
if(document.body){

    initializeWebsiteOnce();

} else {

    document.addEventListener("DOMContentLoaded", initializeWebsiteOnce, { once:true });

}

function initializeWebsite(){

    console.log("GPIR Version 1.1 Loaded");

    // Each feature module is independent, so one throwing (e.g. a bad
    // selector on a page that doesn't have that section) must not stop
    // the rest -- most critically the navigation, which has to keep
    // working even if an unrelated module (map, ticker, search) fails.
    const safeInit = (fn) => {
        try{
            fn();
        } catch(err){
            console.error("[GPIR] " + (fn.name || "init") + " failed:", err);
        }
    };

    safeInit(initializeSmoothScroll);

    safeInit(initializeBackToTop);

    safeInit(initializeMobileNav);

    safeInit(initializeHeaderScrollState);

    safeInit(initializeActiveNavLink);

    safeInit(initializeScrollReveal);

    safeInit(initializeStatCounters);

    safeInit(initializeAdaptiveNav);

    safeInit(initializeFxIntelligenceNavigation);

    safeInit(initializeMegaMenuHoverIntent);

    safeInit(initializeMobileMegaAccordion);

    safeInit(initializeSearch);

    safeInit(initializeConnectedContentPanel);

    safeInit(initializeReaderAssistant);

    safeInit(initializeDashboardGallery);

    safeInit(initializeDashboardReader);

    safeInit(initializeDashboardPublicationStatus);

    safeInit(initializeDashboardNarrative);

    safeInit(initializeFloatingBackToTop);

    safeInit(initializeReadingProgress);

    safeInit(initializeTickerVisibilityPause);

}

/*=====================================================
  FLOATING BACK TO TOP

  A compact, scroll-triggered control distinct from the existing
  footer "Back to Top" link — appears only after meaningful scroll
  so it stays out of the way on short pages.
======================================================*/

function initializeFloatingBackToTop(){

    const btn = document.createElement("button");

    btn.type = "button";
    btn.id = "floating-back-to-top";
    btn.setAttribute("aria-label", "Back to top");
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';

    document.body.appendChild(btn);

    btn.addEventListener("click", () => {
        window.scrollTo({ top: 0, behavior: "smooth" });
    });

    const toggle = () => {
        btn.classList.toggle("is-visible", window.scrollY > 600);
    };

    document.addEventListener("scroll", toggle, { passive: true });
    toggle();

}

/*=====================================================
  READING PROGRESS

  A thin, subtle bar reflecting how far down the page the reader
  has scrolled — helps orient readers on long research pages.
======================================================*/

function initializeReadingProgress(){

    const bar = document.createElement("div");

    bar.id = "reading-progress-bar";
    bar.setAttribute("aria-hidden", "true");

    document.body.appendChild(bar);

    const update = () => {
        const scrollable = document.documentElement.scrollHeight - document.documentElement.clientHeight;
        const ratio = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
        bar.style.width = (ratio * 100) + "%";
    };

    document.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    update();

}

function initializeFxIntelligenceNavigation(){

    const fxPricingLink = Array.from(document.querySelectorAll(
        "#main-nav .mega-menu a[href]"
    )).find(link => link.origin === window.location.origin &&
        /\/pages\/fx\/[^?#]+\.html$/.test(link.pathname));

    const list = fxPricingLink?.closest("ul.mega-col-desc-list");

    if(!list || list.querySelector("[data-fx-intelligence-link]")) return;

    const item = document.createElement("li");
    const link = document.createElement("a");
    const title = document.createElement("strong");
    const detail = document.createElement("small");

    link.href = "/pages/fx/intelligence.html";
    link.dataset.fxIntelligenceLink = "true";
    title.textContent = "FX Intelligence";
    detail.textContent = "Subscriber-only currency pair research.";
    link.append(title, detail);
    item.appendChild(link);
    fxPricingLink.closest("li").insertAdjacentElement("afterend", item);

}

/*=====================================================
  ADAPTIVE NAV — priority + overflow

  Measures the actual rendered width of the top-level nav items and
  moves whichever ones don't fit into a "More" panel, instead of
  shrinking text/spacing until things happen to fit. Runs above the
  mobile breakpoint only; the accordion below it already shows every
  category directly, so there's nothing to overflow there.
======================================================*/

function initializeAdaptiveNav(){

    const mainNav = document.querySelector(".main-nav");

    const list = mainNav ? mainNav.querySelector(":scope > ul") : null;

    const moreItem = document.querySelector("[data-nav-more]");

    const toolsEl = document.querySelector(".header-tools");

    const headerContainer = document.querySelector(".header-container");

    const brandEl = document.querySelector(".brand");

    if(!mainNav || !list || !moreItem || !headerContainer || !brandEl) return;

    const moreList = moreItem.querySelector(".nav-more-list");

    const mobileQuery = window.matchMedia("(max-width:1100px)");

    // "More" is a permanent static category (Resources / Directory /
    // FINTECHOISIS / Legal) now, not a hidden-until-needed overflow
    // bucket, so it's excluded from the measured/overflow-able items
    // but always counted in the width budget below.
    const originalItems = Array.from(list.children).filter(li => li !== moreItem);

    const getGapPx = (el) => {
        const cs = getComputedStyle(el);
        const gap = parseFloat(cs.columnGap || cs.gap);
        return isNaN(gap) ? 0 : gap;
    };

    const restoreAll = () => {
        originalItems.forEach(li => { li.hidden = false; });
        moreList.innerHTML = "";
    };

    const recalc = () => {

        if(mobileQuery.matches){
            restoreAll();
            return;
        }

        restoreAll();

        // .main-nav itself can't be measured directly here: as a flex item
        // with nowrap text it won't shrink below its content's natural
        // width, so its own rect is the "wants to be this wide" size, not
        // the actual budget. Derive the budget from the header container
        // and brand instead, which stay correctly sized.
        const containerRect = headerContainer.getBoundingClientRect();
        const brandWidth = brandEl.getBoundingClientRect().width;
        const containerGap = getGapPx(headerContainer);
        const toolsWidth = toolsEl ? toolsEl.getBoundingClientRect().width : 0;
        const mainNavGap = getGapPx(mainNav);

        // .search-toggle sits in .header-container as its own flex item
        // (outside .header-tools, so it stays reachable on mobile too),
        // and is display:none only inside the mobile drawer breakpoint —
        // above that it always takes up real width plus one more gap.
        const searchToggleEl = document.querySelector(".search-toggle");
        const searchToggleWidth = (searchToggleEl && searchToggleEl.offsetParent !== null)
            ? searchToggleEl.getBoundingClientRect().width + containerGap
            : 0;

        const isGridHeader = getComputedStyle(headerContainer).display === "grid";
        const available = isGridHeader
            ? Math.max(0, mainNav.getBoundingClientRect().width - toolsWidth - mainNavGap - 4)
            : containerRect.width - brandWidth - containerGap - toolsWidth - mainNavGap - searchToggleWidth - 4;

        const listGap = getGapPx(list);

        // moreItem is always rendered now, so its real width is always
        // part of the budget (no more measure-then-hide dance).
        const moreWidth = moreItem.getBoundingClientRect().width;

        const widths = originalItems.map(li => li.getBoundingClientRect().width);
        const totalWidth = widths.reduce((sum, w) => sum + w, 0) + listGap * (originalItems.length - 1) + moreWidth + listGap;

        if(totalWidth <= available) return;

        let overflowCount = 0;
        let remainingWidth = totalWidth;
        const budget = available;

        while(overflowCount < originalItems.length && remainingWidth > budget){
            overflowCount++;
            const idx = originalItems.length - overflowCount;
            remainingWidth -= (widths[idx] + listGap);
        }

        if(overflowCount === 0) return;

        // Genuinely-overflowing categories are degraded to a simple link
        // in the More panel's overflow shelf, rather than moved wholesale
        // with their own nested mega-menu — keeps this rare edge case
        // (very cramped desktop widths) simple and predictable.
        originalItems
            .slice(originalItems.length - overflowCount)
            .forEach(li => {
                const trigger = li.querySelector(":scope > a");
                if(!trigger) return;
                const label = (trigger.textContent || "").trim();
                li.hidden = true;
                const shelfItem = document.createElement("li");
                const shelfLink = document.createElement("a");
                shelfLink.href = trigger.getAttribute("href") || "#";
                shelfLink.textContent = label;
                shelfItem.appendChild(shelfLink);
                moreList.appendChild(shelfItem);
            });

    };

    let queued = false;

    const scheduleRecalc = () => {
        if(queued) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            recalc();
        });
    };

    scheduleRecalc();

    window.addEventListener("resize", scheduleRecalc);

    window.addEventListener("load", scheduleRecalc);

    mobileQuery.addEventListener("change", scheduleRecalc);

    if(document.fonts && document.fonts.ready){
        document.fonts.ready.then(scheduleRecalc);
    }

}

function initializeMobileMegaAccordion(){

    const mobileQuery = window.matchMedia("(max-width:1100px)");

    const items = document.querySelectorAll(".nav-item-mega");

    const collapseAll = () => {

        items.forEach(item => {

            item.classList.remove("is-expanded");

            const menu = item.querySelector(".mega-menu");

            if(menu) menu.style.maxHeight = "";

            const itemTrigger = item.querySelector(":scope > .nav-mega-trigger");

            if(itemTrigger) itemTrigger.setAttribute("aria-expanded","false");

        });

    };

    items.forEach(item => {

        const trigger = item.querySelector(".nav-mega-trigger");

        const menu = item.querySelector(".mega-menu");

        if(!trigger || !menu) return;

        trigger.addEventListener("click", (e) => {

            if(!mobileQuery.matches) return;

            e.preventDefault();

            const isExpanded = item.classList.contains("is-expanded");

            items.forEach(other => {
                if(other !== item){
                    other.classList.remove("is-expanded");
                    const otherMenu = other.querySelector(".mega-menu");
                    if(otherMenu) otherMenu.style.maxHeight = "";
                    const otherTrigger = other.querySelector(":scope > .nav-mega-trigger");
                    if(otherTrigger) otherTrigger.setAttribute("aria-expanded","false");
                }
            });

            if(isExpanded){

                item.classList.remove("is-expanded");
                menu.style.maxHeight = "";
                trigger.setAttribute("aria-expanded","false");

            } else {

                item.classList.add("is-expanded");
                menu.style.maxHeight = menu.scrollHeight + "px";
                trigger.setAttribute("aria-expanded","true");

            }

        });

    });

    mobileQuery.addEventListener("change", collapseAll);

}

function initializeMegaMenuHoverIntent(){

    const OPEN_DELAY = 180;

    const CLOSE_DELAY = 260;

    const EDGE_MARGIN = 16;

    const SCROLL_HOVER_GUARD = 180;

    // How far the reader has to scroll away from where a menu was opened
    // before it's treated as "genuinely left the navigation context" (v1
    // menu-accessibility sprint, GPIR-MENU-01) rather than a mega-menu
    // floating stale over unrelated content.
    const SCROLL_CLOSE_THRESHOLD = 80;

    const mobileQuery = window.matchMedia("(max-width:1100px)");

    // Captured the moment any menu opens (not lazily on first scroll
    // event, which would already reflect the post-scroll position and
    // never see a delta). Read by the scroll listener below.
    let scrollAnchorY = null;

    let lastScrollAt = Number.NEGATIVE_INFINITY;

    // Single registry every item's controls are added to, so the singleton
    // rule ("only one mega-menu open at a time") and the scroll/resize
    // safeguards below can act on every item without re-querying the DOM
    // or duplicating per-item logic (v1 sprint requires one shared
    // controller, not separate hover logic per menu).
    const controllers = [];

    let menuIdCounter = 0;

    document.querySelectorAll(".nav-item-mega").forEach(item => {

        try{

            let openTimer = null;

            let closeTimer = null;

            const menu = item.querySelector(".mega-menu");

            const trigger = item.querySelector(".nav-mega-trigger");

            if(!menu || !trigger) return;

            const menuScrollRegion = menu.querySelector?.(".mega-menu-inner");

            // Wire aria-controls to a real id so assistive tech can
            // associate the trigger with the panel it expands, without
            // adding roles the interaction model doesn't actually support.
            if(!menu.id){
                menuIdCounter += 1;
                menu.id = "mega-menu-" + menuIdCounter;
            }
            trigger.setAttribute("aria-controls", menu.id);

            const applyEdgeGuard = () => {

                const anchor = item.getBoundingClientRect();
                const width = menu.offsetWidth || menu.getBoundingClientRect().width;
                const viewportWidth = document.documentElement?.clientWidth || window.innerWidth;
                const center = (anchor.left + anchor.right) / 2;
                const naturalLeft = center - width / 2;
                const availableRight = Math.max(EDGE_MARGIN, viewportWidth - EDGE_MARGIN - width);
                const shift = Math.min(availableRight, Math.max(EDGE_MARGIN, naturalLeft)) - naturalLeft;

                menu.style.setProperty("--edge-shift", `${shift}px`);

            };

            // Forces the close transition to complete in ~0s instead of the
            // normal ~280ms fade. Used only when a DIFFERENT item is taking
            // over (singleton switch) or the viewport just changed shape —
            // cases where a lingering fade would mean two menus visibly
            // overlapping, or a stale panel surviving a breakpoint change.
            // The graceful fade is preserved for a genuine "user moved
            // away" close via scheduleClose().
            const closeInstant = () => {
                cancelPendingOpen();
                if(closeTimer){
                    clearTimeout(closeTimer);
                    closeTimer = null;
                }
                item.classList.add("is-instant-close");
                item.classList.remove("is-open");
                trigger.setAttribute("aria-expanded","false");
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        item.classList.remove("is-instant-close");
                    });
                });
            };

            const cancelPendingOpen = () => {
                if(!openTimer) return false;
                clearTimeout(openTimer);
                openTimer = null;
                return true;
            };

            // Hide the panel immediately while a selected link's navigation
            // is starting, then clear the temporary inline state if the page
            // remains active.
            const closeForNavigation = () => {
                closeInstant();
                menu.style.setProperty("opacity", "0", "important");
                menu.style.setProperty("visibility", "hidden", "important");
                menu.style.setProperty("pointer-events", "none", "important");
                setTimeout(() => {
                    menu.style.removeProperty("opacity");
                    menu.style.removeProperty("visibility");
                    menu.style.removeProperty("pointer-events");
                }, 1000);
            };

            const open = () => {
                if(openTimer){
                    clearTimeout(openTimer);
                    openTimer = null;
                }
                if(closeTimer){
                    clearTimeout(closeTimer);
                    closeTimer = null;
                }
                // Singleton rule: opening this item always closes every
                // other open one immediately, so rapid pointer movement
                // across adjacent primary items can never render two
                // mega-menus at once.
                controllers.forEach(other => {
                    if(other.item !== item && other.item.classList.contains("is-open")){
                        other.closeInstant();
                    }
                });
                // Reset every actual menu scroll surface. The outer .mega-menu
                // itself becomes scrollable when it contains approved editions,
                // while Markets has three independently scrollable columns.
                // Resetting only .mega-menu-inner left Regulatory headings clipped.
                [menu, menuScrollRegion, ...menu.querySelectorAll(
                    ":scope > .mega-menu-inner > .mega-col--headed"
                )].filter(Boolean).forEach(region => {
                    region.scrollTop = 0;
                    region.scrollLeft = 0;
                });
                applyEdgeGuard();
                item.classList.add("is-open");
                trigger.setAttribute("aria-expanded","true");
                scrollAnchorY = window.scrollY;
            };

            const close = () => {
                if(openTimer){
                    clearTimeout(openTimer);
                    openTimer = null;
                }
                if(closeTimer){
                    clearTimeout(closeTimer);
                    closeTimer = null;
                }
                item.classList.remove("is-open");
                trigger.setAttribute("aria-expanded","false");
            };

            const scheduleClose = () => {
                cancelPendingOpen();
                if(closeTimer) clearTimeout(closeTimer);
                closeTimer = setTimeout(() => {
                    item.classList.remove("is-open");
                    trigger.setAttribute("aria-expanded","false");
                    closeTimer = null;
                }, CLOSE_DELAY);
            };

            const scheduleOpen = () => {
                if(openTimer || item.classList.contains("is-open")) return;
                openTimer = setTimeout(() => {
                    openTimer = null;
                    if(Date.now() - lastScrollAt >= SCROLL_HOVER_GUARD && trigger.matches(":hover")) open();
                }, OPEN_DELAY);
            };

            controllers.push({ item, trigger, menu, open, close, closeInstant, cancelPendingOpen, hasPendingOpen:() => Boolean(openTimer), scheduleClose, scheduleOpen });

            // Activating a real link inside the menu starts a full page
            // navigation, which the browser doesn't complete instantly --
            // the current page (including this open dropdown) stays
            // rendered for that window. Closing it the instant a link is
            // activated means the open panel isn't what's still on screen
            // for that gap, rather than lingering through it.
            menu.querySelectorAll("a[href]").forEach(link => {
                link.addEventListener("click", () => closeForNavigation());
            });

            item.addEventListener("focusout", (e) => {
                if(!item.contains(e.relatedTarget)){
                    scheduleClose();
                }
            });

            // Pointer movement within a trigger is intentional hover. Layout
            // movement during scrolling does not emit pointermove, so a
            // stationary pointer cannot open a menu merely because the sticky
            // header moved beneath it. The short post-scroll guard also avoids
            // incidental pointer jitter at the end of a wheel/touchpad scroll.
            item.addEventListener("pointermove", (e) => {

                if(mobileQuery.matches || e.pointerType === "touch") return;

                // Only the actual navigation trigger may initiate hover-open.
                // The menu panel and the 20px hover bridge must not reopen a
                // dropdown while the pointer is heading to the FX ticker.
                if(!trigger.contains(e.target)) return;

                if(Date.now() - lastScrollAt < SCROLL_HOVER_GUARD) return;

                scheduleOpen();

            }, { passive:true });

            item.addEventListener("pointerleave", () => {

                if(!mobileQuery.matches) scheduleClose();

            });

            // Click and keyboard activation continue to toggle the same
            // controller state and aria-expanded contract.
            trigger.addEventListener("click", (e) => {

                if(mobileQuery.matches) return;

                e.preventDefault();

                const wasOpen = item.classList.contains("is-open");

                if(wasOpen) close(); else open();

            });

        } catch(err){
            console.error("[GPIR] mega-menu item setup failed:", err);
        }

    });

    // Keep the open navigation panel authoritative for pointer interaction.
    // Ribbon hover and screen-coordinate checks previously dismissed the panel
    // while the reader crossed the header-to-panel seam. Clicking outside,
    // Escape, scroll and resize retain their existing close behaviour.
    document.querySelectorAll("#fx-ribbon, #market-ribbon").forEach(ribbon => {
        ribbon.addEventListener("pointerdown", (e) => {
            if(mobileQuery.matches || e.target.closest?.(".mega-menu")) return;
            controllers.forEach(c => {
                c.cancelPendingOpen();
                if(c.item.classList.contains("is-open")) c.closeInstant();
            });
        }, { passive:true });
    });

    document.addEventListener("click", (e) => {

        if(mobileQuery.matches) return;

        controllers.forEach(c => {
            if(c.item.classList.contains("is-open") && !c.item.contains(e.target)) c.closeInstant();
        });

    });

    document.addEventListener("keydown", (e) => {

        if(e.key !== "Escape" || mobileQuery.matches) return;

        const openController = controllers.find(c => c.item.classList.contains("is-open"));

        if(!openController) return;

        openController.closeInstant();

        openController.trigger.focus();

    });

    // If the reader scrolls meaningfully away from where an open menu was
    // triggered, it's no longer relevant to what's on screen -- close it
    // rather than leaving it floating over unrelated content.
    window.addEventListener("scroll", () => {

        lastScrollAt = Date.now();

        if(scrollAnchorY === null) return;

        const openController = controllers.find(c => c.item.classList.contains("is-open"));

        if(!openController){
            scrollAnchorY = null;
            return;
        }

        if(Math.abs(window.scrollY - scrollAnchorY) > SCROLL_CLOSE_THRESHOLD){
            openController.scheduleClose();
            scrollAnchorY = null;
        }

    }, { passive:true });

    // A viewport resize (desktop <-> tablet <-> mobile, or a plain window
    // resize) can leave a menu positioned for a layout that no longer
    // exists -- close everything instantly and let the next interaction
    // recompute from a clean state, rather than risk a stale panel stuck
    // open across the breakpoint change.
    let resizeTimer = null;

    window.addEventListener("resize", () => {
        if(resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            controllers.forEach(c => {
                if(c.item.classList.contains("is-open")) c.closeInstant();
            });
        }, 120);
    }, { passive:true });

}

function initializeSmoothScroll(){

    document
        .querySelectorAll('a[href^="#"]')
        .forEach(anchor=>{

            anchor.addEventListener("click",function(e){

                if(this.classList.contains("nav-mega-trigger")) return;

                const href=this.getAttribute("href");

                if(!href || href==="#") return;

                const target=document.querySelector(href);

                if(!target) return;

                e.preventDefault();

                target.scrollIntoView({

                    behavior:"smooth"

                });

            });

        });

}

function initializeBackToTop(){

    const button=document.querySelector(".back-top");

    if(!button) return;

    button.addEventListener("click",(e)=>{

        e.preventDefault();

        window.scrollTo({

            top:0,

            behavior:"smooth"

        });

    });

}

/*=====================================================
  MOBILE NAVIGATION
======================================================*/

function initializeMobileNav(){

    const header=document.querySelector(".header");

    const toggle=document.querySelector(".nav-toggle");

    const nav=document.querySelector(".main-nav");

    if(!header || !toggle || !nav) return;

    const closeNav=()=>{

        header.classList.remove("nav-open");

        toggle.setAttribute("aria-expanded","false");

        nav.querySelectorAll(".nav-item-mega.is-expanded").forEach(item=>{

            item.classList.remove("is-expanded");

            const menu=item.querySelector(".mega-menu");

            if(menu) menu.style.maxHeight = "";

        });

    };

    toggle.addEventListener("click",()=>{

        const isOpen=header.classList.toggle("nav-open");

        toggle.setAttribute("aria-expanded",isOpen ? "true" : "false");

    });

    const mobileQuery = window.matchMedia("(max-width:1100px)");

    nav.querySelectorAll("a").forEach(link=>{

        if(link.classList.contains("nav-mega-trigger")) return;

        link.addEventListener("click",closeNav);

    });

    nav.querySelectorAll(".nav-mega-trigger").forEach(trigger=>{

        trigger.addEventListener("click",(e)=>{

            if(!mobileQuery.matches) closeNav();

        });

    });

    document.addEventListener("keydown",(e)=>{

        if(e.key==="Escape") closeNav();

    });

}

/*=====================================================
  HEADER SCROLL STATE
======================================================*/

function initializeHeaderScrollState(){

    const header=document.querySelector(".header");

    if(!header) return;

    const updateState=()=>{

        header.classList.toggle("scrolled",window.scrollY>12);

    };

    updateState();

    window.addEventListener("scroll",updateState,{passive:true});

}

/*=====================================================
  ACTIVE NAV LINK ON SCROLL
======================================================*/

function initializeActiveNavLink(){

    const links=Array.from(document.querySelectorAll(".main-nav a[href^='#']"));

    if(!links.length) return;

    const sections=links
        .map(link=>{
            const href=link.getAttribute("href");
            if(!href || href==="#") return null;
            return document.querySelector(href);
        })
        .filter(Boolean);

    if(!sections.length) return;

    const setActive=(id)=>{

        links.forEach(link=>{

            link.classList.toggle("active",link.getAttribute("href")===`#${id}`);

        });

    };

    const observer=new IntersectionObserver((entries)=>{

        entries.forEach(entry=>{

            if(entry.isIntersecting){

                setActive(entry.target.id);

            }

        });

    },{

        rootMargin:"-45% 0px -50% 0px",

        threshold:0

    });

    sections.forEach(section=>observer.observe(section));

}

/*=====================================================
  SCROLL REVEAL
======================================================*/

function initializeScrollReveal(){

    const prefersReducedMotion=window.matchMedia(
        "(prefers-reduced-motion: reduce)"
    ).matches;

    const targets=document.querySelectorAll(
        [
            ".command-card",
            ".architecture-card",
            ".dashboard-card",
            ".intelligence-tile",
            ".region-card",
            ".observatory-card",
            ".research-card",
            ".framework-item",
            ".about-item"
        ].join(",")
    );

    if(!targets.length) return;

    if(prefersReducedMotion){

        targets.forEach(el=>el.classList.add("is-visible"));

        return;
    }

    const observer=new IntersectionObserver((entries)=>{

        entries.forEach(entry=>{

            if(entry.isIntersecting){

                entry.target.classList.add("is-visible");

                observer.unobserve(entry.target);
            }

        });

    },{

        threshold:0.15,

        rootMargin:"0px 0px -60px 0px"

    });

    targets.forEach(el=>{

        el.classList.add("reveal-on-scroll");

        observer.observe(el);

    });

}

/*=====================================================
  STAT COUNTERS
======================================================*/

function initializeStatCounters(){

    const prefersReducedMotion=window.matchMedia(
        "(prefers-reduced-motion: reduce)"
    ).matches;

    const counters=document.querySelectorAll(
        ".hero-stats h2, .stat-box h4, .global-box h3"
    );

    if(!counters.length) return;

    const parseTarget=(text)=>{

        const match=text.match(/[\d.]+/);

        if(!match) return null;

        return {

            prefix:text.slice(0,match.index),

            number:parseFloat(match[0]),

            suffix:text.slice(match.index+match[0].length),

            decimals:(match[0].split(".")[1]||"").length

        };

    };

    const animateCounter=(el)=>{

        const parsed=parseTarget(el.textContent.trim());

        if(!parsed || prefersReducedMotion) return;

        const duration=1400;

        const start=performance.now();

        const step=(now)=>{

            const progress=Math.min((now-start)/duration,1);

            const eased=1-Math.pow(1-progress,3);

            const value=(parsed.number*eased).toFixed(parsed.decimals);

            el.textContent=`${parsed.prefix}${value}${parsed.suffix}`;

            if(progress<1){

                requestAnimationFrame(step);

            }

        };

        requestAnimationFrame(step);

    };

    const observer=new IntersectionObserver((entries)=>{

        entries.forEach(entry=>{

            if(entry.isIntersecting){

                animateCounter(entry.target);

                observer.unobserve(entry.target);
            }

        });

    },{threshold:0.6});

    counters.forEach(el=>observer.observe(el));

}

/*=====================================================
  SEARCH

  A lightweight client-side "quick jump" over content that
  already exists on the page — the chapter directory and every
  real (non-"#") mega-menu link — rather than a fabricated
  backend search. No results are invented; a query with no
  matches says so plainly.
======================================================*/

function buildSearchIndex(){

    const seen = new Set();

    const index = [];

    const addLinks = (selector) => {

        document.querySelectorAll(selector).forEach(a => {

            const href = a.getAttribute("href");

            if(!href || href === "#") return;

            const strong = a.querySelector("strong");

            const label = (strong ? strong.textContent : a.textContent).trim().replace(/\s+/g," ");

            if(!label) return;

            const key = href + "|" + label;

            if(seen.has(key)) return;

            seen.add(key);

            index.push({ label, href });

        });

    };

    addLinks(".research-directory-grid a");

    addLinks(".main-nav .mega-col-desc-list a");

    addLinks(".main-nav .mega-col a");

    return index;

}

function initializeSearch(){

    const toggle = document.getElementById("search-toggle");

    const overlay = document.getElementById("search-overlay");

    const input = document.getElementById("search-input");

    const resultsEl = document.getElementById("search-results");

    if(!toggle || !overlay || !input || !resultsEl) return;

    const index = buildSearchIndex();

    const addAnnouncementsToIndex = (records) => {

        records.forEach(record => {

            if(record.status === "SOURCE_VERIFICATION_REQUIRED") return;

            index.push({
                label: record.title,
                href: "pages/intelligence/" + record.id + ".html",
                intelId: record.id
            });

        });

    };

    if(window.GPIRAnnouncements) addAnnouncementsToIndex(window.GPIRAnnouncements.getRecords());

    document.addEventListener("gpir:announcementsready", (e) => addAnnouncementsToIndex(e.detail.records));

    let activeIndex = -1;

    const escapeHtml = (str) => {

        const div = document.createElement("div");

        div.textContent = str;

        return div.innerHTML;

    };

    const TYPE_LABEL = {
        "GPIR Research": "GPIR Research",
        "GPIR Policy": "GPIR Policy",
        "Global Intelligence": "Global Intelligence"
    };

    let readerContextPromise = null;

    const loadReaderContext = () => {
        if(readerContextPromise) return readerContextPromise;
        const script = document.querySelector('script[src*="assets/js/script.js"]');
        const src = script ? script.getAttribute("src") : "assets/js/script.js";
        const prefix = src.replace(/assets\/js\/script\.js.*$/, "assets/data/");
        readerContextPromise = Promise.all([
            fetch(prefix + "content-registry.json").then(response => { if(!response.ok) throw new Error("registry unavailable"); return response.json(); }),
            fetch(prefix + "trusted-sources.json").then(response => { if(!response.ok) throw new Error("source registry unavailable"); return response.json(); }),
            fetch(prefix + "announcements.json").then(response => { if(!response.ok) throw new Error("announcement data unavailable"); return response.json(); })
        ]).then(([registry, sources, announcements]) => ({
            records: registry.records || [],
            sources: sources.registry || [],
            announcements: announcements.records || []
        }));
        return readerContextPromise;
    };

    const registryContextFor = (href, context) => {
        const record = context.records.find(item => item.page === href);
        if(!record) return null;
        const byId = new Map(context.records.map(item => [item.id, item]));
        const visited = new Set([record.id]);
        const related = [];
        let frontier = [record];
        for(let depth = 0; depth < 2 && frontier.length; depth++){
            const next = [];
            frontier.forEach(current => (current.relationships || []).forEach(relationship => {
                const target = byId.get(relationship.target);
                if(!target || visited.has(target.id)) return;
                visited.add(target.id);
                if(target.page) related.push({ title: target.title, href: target.page, meta: target.contentType });
                next.push(target);
            }));
            frontier = next;
        }
        const sourceIds = new Set((record.sourceRefs || []).map(id => id.replace(/^source:/, "")));
        const announcement = context.announcements.find(item => record.sourceRef && record.sourceRef.value === item.id);
        const source = context.sources.find(item => sourceIds.has(item.id));
        return { record, related, announcement, source };
    };

    const provenanceMarkup = (contextInfo, escapeHtml) => {
        if(!contextInfo) return "";
        const { record, announcement, source, related } = contextInfo;
        const rows = [];
        if(source) rows.push(`<dt>Source organisation</dt><dd>${escapeHtml(source.organization)}</dd>`, `<dt>Source type</dt><dd>${escapeHtml(source.sourceType || "Unavailable")}</dd>`, `<dt>Verification date</dt><dd>${escapeHtml(source.lastVerifiedDate || "Unavailable")}</dd>`);
        if(announcement){
            if(announcement.source?.publicationTitle) rows.push(`<dt>Publication</dt><dd>${escapeHtml(announcement.source.publicationTitle)}</dd>`);
            rows.push(`<dt>Published</dt><dd>${escapeHtml(announcement.publishedDate || "Unavailable")}</dd>`, `<dt>Retrieved</dt><dd>${escapeHtml(announcement.retrievedDate || "Unavailable")}</dd>`, `<dt>Content status</dt><dd>${escapeHtml(announcement.contentStatus || "Unavailable")}</dd>`);
            if(announcement.source?.url) rows.push(`<dt>Source URL</dt><dd><a href="${escapeHtml(announcement.source.url)}" target="_blank" rel="noopener noreferrer">View source</a></dd>`);
        }
        const evidence = rows.length ? `<details class="search-result-evidence"><summary>Source / Evidence</summary><dl>${rows.join("")}</dl></details>` : "";
        const relatedMarkup = related.length ? `<details class="search-result-related"><summary>Explore Related</summary><ul>${related.map(item => `<li><a href="${escapeHtml(item.href)}">${escapeHtml(item.title)}</a><small>${escapeHtml(item.meta)}</small></li>`).join("")}</ul></details>` : "";
        return evidence + relatedMarkup;
    };

    const contentResultMarkup = (r, context) => {

        const location = [r.header, r.category, r.country].filter(Boolean).join(" · ");
        const contextInfo = registryContextFor(r.href, context);

        if(r.type === "Global Announcement"){
            const sourceLink = r.source && r.source.url
                ? `<a class="search-result-source" href="${escapeHtml(r.source.url)}" target="_blank" rel="noopener noreferrer">Original Source →</a>`
                : "";
            return `<a class="search-result search-result--content search-result--announcement" href="${r.href}">
                <span class="search-result-type">GLOBAL ANNOUNCEMENT</span>
                <span class="search-result-title">${escapeHtml(r.pageTitle)}</span>
                <span class="search-result-location">${escapeHtml([r.country, r.region].filter(Boolean).join(" / ") || "Global")} · ${escapeHtml(r.category || "Announcement")} · ${escapeHtml(r.publicationDate || "Publication date unavailable")}</span>
                <span class="search-result-excerpt">${escapeHtml(r.summary || "")}</span>
                <span class="search-result-lifecycle">${escapeHtml(r.lifecycleStatus || "CURRENT")}</span>
                <span class="search-result-action">Read GPIR Intelligence →</span>
            </a>${sourceLink}`;
        }

        return `<a class="search-result search-result--content" href="${r.href}">
            <span class="search-result-type">${escapeHtml(TYPE_LABEL[r.type] || r.type)}</span>
            <span class="search-result-title">${escapeHtml(r.pageTitle)}${r.sectionTitle && r.sectionTitle !== r.pageTitle ? " — " + escapeHtml(r.sectionTitle) : ""}</span>
            <span class="search-result-excerpt">${r.excerptHtml}</span>
            <span class="search-result-location">${escapeHtml(location)}</span>
        </a>${provenanceMarkup(contextInfo, escapeHtml)}`;

    };

    const resolveAnnouncementIntent = (rawQuery) => {
        const query = String(rawQuery || "").trim().toLowerCase();
        if(!query || !/\bannouncements?\b/.test(query)) return { mode: "GENERAL" };

        const normalized = query.replace(/[^\p{L}\p{N}\s&-]/gu, " ");
        const intent = {
            mode: "ANNOUNCEMENT",
            lifecycle: null,
            country: null,
            month: null,
            year: null,
            category: null,
            sourceText: null
        };
        const monthNames = ["january","february","march","april","may","june","july","august","september","october","november","december"];
        const monthIndex = monthNames.findIndex(month => normalized.includes(month));
        if(monthIndex !== -1) intent.month = String(monthIndex + 1).padStart(2, "0");

        const yearMatch = normalized.match(/\b(20\d{2})\b/);
        if(yearMatch) intent.year = yearMatch[1];

        if(/\bhistorical\b/.test(normalized)) intent.lifecycle = "HISTORICAL";
        else if(/\bcurrent\b/.test(normalized)) intent.lifecycle = "CURRENT";

        if(/\bindia\b/.test(normalized)) intent.country = "India";
        else if(/\buae\b|united arab emirates/.test(normalized)) intent.country = "United Arab Emirates";
        else if(/\bsingapore\b/.test(normalized)) intent.country = "Singapore";
        else if(/\bsaudi arabia\b/.test(normalized)) intent.country = "Saudi Arabia";
        else if(/\bqatar\b/.test(normalized)) intent.country = "Qatar";
        else if(/\bglobal\b/.test(normalized)) intent.country = "Global";

        if(/\baml\b|cft/.test(normalized)) intent.category = "AML / CFT";
        else if(/\bregulatory\b/.test(normalized)) intent.category = "Regulatory";
        else if(/\bpayment infrastructure\b/.test(normalized)) intent.category = "Payment Infrastructure";
        else if(/\bm&a\b|\bacquisition\b/.test(normalized)) intent.category = "M&A";
        else if(/\blicensing\b/.test(normalized)) intent.category = "Licensing";
        else if(/\bfatf\b/.test(normalized)) intent.sourceText = "FATF";

        return intent;
    };

    const renderResults = (navItems, contentResult, query, context) => {

        activeIndex = -1;

        const contentResults = (contentResult && contentResult.results) || [];
        const contentTotal = (contentResult && contentResult.total) || 0;
        const hasAny = contentResults.length > 0 || navItems.length > 0;

        if(!hasAny){

            if(contentResult && contentResult.intent === "ANNOUNCEMENT"){
                resultsEl.innerHTML = query
                    ? `<p class="search-empty">No published announcements matched “${escapeHtml(query)}”.</p>`
                    : `<p class="search-empty">No published announcements matched the current query.</p>`;
                return;
            }

            const hintNone = window.GPIRI18n ? window.GPIRI18n.t("search.hint_none") : "No matches for “{query}” — try a market, payment rail or chapter title.";

            const hintType = window.GPIRI18n ? window.GPIRI18n.t("search.hint_type") : "Start typing to jump to a chapter, market or intelligence section.";

            resultsEl.innerHTML = query

                ? `<p class="search-empty">${hintNone.replace("{query}", escapeHtml(query))}</p>`

                : `<p class="search-hint">${hintType}</p>`;

            return;

        }

        const parts = [];

        if(window.GPIRContentSearch && window.GPIRContentSearch.hasFailed() && query){
            parts.push(`<p class="search-unavailable">GPIR content search is temporarily unavailable. Navigation results below still work.</p>`);
        } else if(window.GPIRContentSearch && window.GPIRContentSearch.isLoading() && query){
            parts.push(`<p class="search-hint">Loading GPIR content index…</p>`);
        }

        if(query && (contentResults.length || navItems.length)){
            const isAnnouncementIntent = contentResult && contentResult.intent === "ANNOUNCEMENT";
            const countLabel = isAnnouncementIntent
                ? `GPIR GLOBAL ANNOUNCEMENTS · ${contentTotal} RESULT${contentTotal === 1 ? "" : "S"}`
                : (window.GPIRI18n ? window.GPIRI18n.t("search.results_count").replace("{count}", contentTotal + navItems.length) : `${contentTotal + navItems.length} GPIR results`);
            parts.push(`<p class="search-result-count">${escapeHtml(countLabel)}</p>`);
        }

        contentResults.forEach(r => parts.push(contentResultMarkup(r, context)));

        navItems.forEach(item => parts.push(
            `<a class="search-result" href="${item.href}"${item.intelId ? ` data-intel-id="${item.intelId}"` : ""}>${escapeHtml(item.label)}</a>`
        ));

        resultsEl.innerHTML = parts.join("");

    };

    const activateResult = (link, e) => {

        const intelId = link.getAttribute("data-intel-id");

        if(e && (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) return false;

        if(intelId && window.GPIRAnnouncements){

            if(e) e.preventDefault();

            close();

            window.GPIRAnnouncements.openDetail(intelId);

            return true;

        }

        close();

        return false;

    };

    resultsEl.addEventListener("click", (e) => {

        const link = e.target.closest(".search-result");

        if(link) activateResult(link, e);

    });

    const currentResultLinks = () => Array.from(resultsEl.querySelectorAll(".search-result"));

    const setActive = (i) => {

        const links = currentResultLinks();

        if(!links.length) return;

        activeIndex = (i + links.length) % links.length;

        links.forEach((el,idx) => el.classList.toggle("is-active", idx === activeIndex));

        links[activeIndex].scrollIntoView({ block:"nearest" });

    };

    const open = () => {

        document.querySelectorAll(".nav-item-mega.is-open").forEach(item => {
            item.classList.remove("is-open");
            const trigger = item.querySelector(":scope > .nav-mega-trigger");
            if(trigger) trigger.setAttribute("aria-expanded","false");
        });

        overlay.classList.add("is-open");

        overlay.setAttribute("aria-hidden","false");

        toggle.setAttribute("aria-expanded","true");

        renderResults(index.slice(0,8), null, "", null);

        requestAnimationFrame(() => requestAnimationFrame(() => input.focus()));

        document.addEventListener("keydown", onKeydown);

        // The ~300KB content-search index is only worth fetching once the
        // reader has actually opened search — most page views never do.
        if(window.GPIRContentSearch){
            window.GPIRContentSearch.load().then(() => {
                const rawQuery = input.value.trim();
                if(!rawQuery || !overlay.classList.contains("is-open")) return;
                const navMatches = index.filter(item => item.label.toLowerCase().includes(rawQuery.toLowerCase())).slice(0,6);
                const contentResult = window.GPIRContentSearch.search(rawQuery, { limit: 8 });
                loadReaderContext().then(context => renderResults(navMatches, contentResult, rawQuery.toLowerCase(), context)).catch(() => renderResults(navMatches, contentResult, rawQuery.toLowerCase(), null));
            });
        }

    };

    const close = () => {

        overlay.classList.remove("is-open");

        overlay.setAttribute("aria-hidden","true");

        toggle.setAttribute("aria-expanded","false");

        input.value = "";

        resultsEl.innerHTML = "";

        activeIndex = -1;

        document.removeEventListener("keydown", onKeydown);

        toggle.focus();

    };

    const onKeydown = (e) => {

        if(e.key === "Escape"){

            close();

            return;

        }

        if(e.key === "ArrowDown"){

            e.preventDefault();

            setActive(activeIndex + 1);

            return;

        }

        if(e.key === "ArrowUp"){

            e.preventDefault();

            setActive(activeIndex - 1);

            return;

        }

        if(e.key === "Enter"){

            const links = currentResultLinks();

            const target = activeIndex >= 0 ? links[activeIndex] : links[0];

            if(target){

                e.preventDefault();

                if(!activateResult(target)) window.location.href = target.getAttribute("href");

            }

        }

    };

    toggle.addEventListener("click", () => {

        if(overlay.classList.contains("is-open")) close(); else open();

    });

    // Hover/focus on the search toggle is a strong signal of intent to
    // search — start the index fetch a beat before the click so it's
    // more likely already resolved by the time the reader types.
    const prefetchIndex = () => { if(window.GPIRContentSearch) window.GPIRContentSearch.load(); };
    toggle.addEventListener("mouseenter", prefetchIndex, { once: true });
    toggle.addEventListener("focus", prefetchIndex, { once: true });

    overlay.querySelectorAll("[data-search-close]").forEach(el => {

        el.addEventListener("click", close);

    });

    input.addEventListener("input", () => {

        const rawQuery = input.value.trim();

        const query = rawQuery.toLowerCase();

        if(!query){

            renderResults(index.slice(0,8), null, "", null);

            return;

        }

        const navMatches = index.filter(item => item.label.toLowerCase().includes(query)).slice(0,6);

        const contentResult = window.GPIRContentSearch ? window.GPIRContentSearch.search(rawQuery, { limit: 8 }) : null;

        if(contentResult && contentResult.results.length){
            loadReaderContext().then(context => renderResults(navMatches, contentResult, query, context)).catch(() => renderResults(navMatches, contentResult, query, null));
        } else {
            renderResults(navMatches, contentResult, query, null);
        }

    });

}

/*=====================================================
  ASK GPIR READER ASSISTANT

  This is a deterministic retrieval layer, not a generative AI service.
  It reuses the existing search index and canonical registry, and falls
  back to headings already present on the current page for explanations.
=====================================================*/

function initializeReaderAssistant(){

    const overlay = document.getElementById("search-overlay");
    const panel = overlay && overlay.querySelector(".search-panel");
    const input = document.getElementById("search-input");
    const results = document.getElementById("search-results");

    if(!overlay || !panel || !input || !results) return;

    const assistant = document.createElement("section");
    assistant.className = "gpir-assistant";
    assistant.hidden = true;
    assistant.setAttribute("aria-labelledby", "gpir-assistant-title");
    assistant.innerHTML = `
        <div class="gpir-assistant-header">
            <div>
                <p class="gpir-assistant-kicker">Published intelligence</p>
                <h2 id="gpir-assistant-title">ASK GPIR</h2>
            </div>
            <button type="button" class="gpir-assistant-close" aria-label="Close ASK GPIR">Close</button>
        </div>
        <p class="gpir-assistant-note">Local retrieval from published GPIR content. Sources remain authoritative.</p>
        <div class="gpir-assistant-actions">
            <button type="button" data-gpir-assistant-example="What countries are currently covered?">Coverage</button>
            <button type="button" data-gpir-assistant-example="Explain this page">Explain this page</button>
            <button type="button" data-gpir-assistant-example="Explore this topic">Explore this topic</button>
        </div>
        <div class="gpir-assistant-answer" aria-live="polite"></div>
    `;

    const searchHeader = panel.querySelector(".search-panel-header");
    if(!searchHeader) return;

    const askButton = document.createElement("button");
    askButton.type = "button";
    askButton.className = "gpir-assistant-trigger";
    askButton.textContent = "ASK GPIR";
    askButton.setAttribute("aria-expanded", "false");
    askButton.setAttribute("aria-controls", "gpir-assistant");
    searchHeader.appendChild(askButton);
    assistant.id = "gpir-assistant";
    panel.insertBefore(assistant, results);

    const answer = assistant.querySelector(".gpir-assistant-answer");
    const closeAssistant = () => {
        assistant.hidden = true;
        askButton.setAttribute("aria-expanded", "false");
        askButton.focus();
    };

    const script = document.querySelector('script[src*="assets/js/script.js"]');
    const scriptSrc = script ? script.getAttribute("src") : "assets/js/script.js";
    const dataPrefix = scriptSrc.replace(/assets\/js\/script\.js.*$/, "assets/data/");
    const intelligenceOrigin = "https://qlnvhfapctcpzqyuhhth.supabase.co";
    let contextPromise = null;

    // Each dataset settles independently (never rejects the shared
    // Promise.all) so an unrelated dataset failing can't take down
    // the authoritative intelligence repository with it -- mirrors the isolation already used
    // by assets/js/content-search.js for its optional datasets.
    const settleDataset = (url, label) => fetch(url)
        .then(response => {
            if(!response.ok) throw new Error(`${label} unavailable (HTTP ${response.status})`);
            return response.json();
        })
        .then(data => ({ ok: true, data }))
        .catch(error => {
            console.error(`[GPIR] ASK GPIR context dataset failed: ${label}`, error);
            return { ok: false, data: null };
        });

    const loadContext = () => {
        if(contextPromise) return contextPromise;
        contextPromise = Promise.all([
            settleDataset(dataPrefix + "content-registry.json", "content registry"),
            settleDataset(dataPrefix + "trusted-sources.json", "trusted source registry"),
            settleDataset(dataPrefix + "dashboard-metadata.json", "dashboard metadata"),
            settleDataset(dataPrefix + "dashboard-narratives.json", "dashboard narratives")
        ]).then(([registry, sources, dashboards, narratives]) => ({
            registry: registry.ok ? (registry.data.records || []) : [],
            sources: sources.ok ? (sources.data.registry || []) : [],
            announcements: [],
            dashboards: dashboards.ok ? (dashboards.data.records || []) : [],
            narratives: narratives.ok ? (narratives.data.records || []) : []
        }));
        return contextPromise;
    };

    const loadAnnouncementContext = async () => {
        const context = await loadContext();
        try {
            const { fetchGovernedAskPage } = await import("/assets/js/gpir-governed-ask.mjs");
            const page = await fetchGovernedAskPage(intelligenceOrigin, { limit: "1000" });
            return { ...context, announcements: page.records, announcementsAvailable: true };
        } catch {
            return { ...context, announcementsAvailable: false };
        }
    };

    const escape = (value) => {
        const div = document.createElement("div");
        div.textContent = value == null ? "" : String(value);
        return div.innerHTML;
    };

    const resultLinks = (items) => items.map(item => `
        <li><a href="${escape(item.href)}">${escape(item.title)}</a>${item.meta ? `<small>${escape(item.meta)}</small>` : ""}</li>
    `).join("");

    const currentPath = () => window.location.pathname.replace(/^\//, "") || "index.html";

    const currentRecords = (records) => records.filter(record => record.page === currentPath());

    const recordById = (records) => new Map(records.map(record => [record.id, record]));

    const sourceDetails = (record, context) => {
        const sourceRefs = Array.isArray(record.sourceRefs) ? record.sourceRefs : [];
        const sourceRecords = sourceRefs.map(id => recordById(context.registry).get(id)).filter(Boolean);
        const trustedById = new Map(context.sources.map(source => ["source:" + source.id, source]));
        const announcement = context.announcements.find(item => record.sourceRef && record.sourceRef.value === item.id);
        const sourceItems = sourceRecords.map(sourceRecord => {
            const trusted = trustedById.get(sourceRecord.id);
            return {
                label: trusted ? `${trusted.organization} (${trusted.sourceType || "Source"})` : sourceRecord.title,
                href: null,
                meta: trusted && trusted.lastVerifiedDate ? `Source verified ${trusted.lastVerifiedDate}` : "Verification date unavailable"
            };
        });
        if(announcement && announcement.source){
            sourceItems.push({
                label: `${announcement.source.name} · ${announcement.source.publicationTitle}`,
                href: announcement.source.url,
                meta: [
                    announcement.publishedDate ? `Published ${announcement.publishedDate}` : "Publication date unavailable",
                    announcement.retrievedDate ? `Retrieved ${announcement.retrievedDate}` : "Retrieval date unavailable",
                    announcement.contentStatus || "Verification status unavailable"
                ].join(" · ")
            });
        }
        return sourceItems;
    };

    const relatedRecords = (record, context) => {
        const byId = recordById(context.registry);
        return (record.relationships || [])
            .map(relationship => byId.get(relationship.target))
            .filter(related => related && related.page && related.id !== record.id)
            .map(related => ({ title: related.title, href: related.page, meta: related.contentType }));
    };

    const explainCurrentPage = () => {
        const title = document.querySelector("h1")?.textContent.trim() || document.title;
        const headings = Array.from(document.querySelectorAll("main h2, main h3, .chapter-content h2, .chapter-content h3"))
            .map(heading => heading.textContent.trim())
            .filter(Boolean)
            .slice(0, 6);
        const sections = headings.length ? `<ul>${headings.map(heading => `<li>${escape(heading)}</li>`).join("")}</ul>` : "<p>No structured section headings were found on this page.</p>";
        loadAnnouncementContext().then(context => {
            const records = currentRecords(context.registry);
            const related = records.flatMap(record => relatedRecords(record, context));
            const sources = records.flatMap(record => sourceDetails(record, context));
            const relatedMarkup = related.length ? `<h4>Related GPIR content</h4><ul>${resultLinks(related)}</ul>` : "";
            const sourceMarkup = sources.length ? `<h4>Source / evidence</h4><ul>${sources.map(source => `<li>${source.href ? `<a href="${escape(source.href)}" target="_blank" rel="noopener noreferrer">${escape(source.label)}</a>` : escape(source.label)}<small>${escape(source.meta)}</small></li>`).join("")}</ul>` : "";
            answer.innerHTML = `<h3>${escape(title)}</h3><p>This page contains the following published sections:</p>${sections}${relatedMarkup}${sourceMarkup}<p class="gpir-assistant-source-note">The structure and connections above come from this page and validated GPIR records; this is not a generated factual summary.</p>`;
        }).catch(() => {
            answer.innerHTML = `<h3>${escape(title)}</h3><p>This page contains the following published sections:</p>${sections}<p class="gpir-assistant-source-note">This explanation is assembled from the current page headings; registry context is unavailable.</p>`;
        });
    };

    const answerAnnouncementQuery = (normalized, context) => {
        // A genuine repository failure is reported honestly and must
        // never be presented the same as a query that simply matched zero
        // records (see loadContext()'s per-dataset settleDataset()).
        if(!context.announcementsAvailable){
            answer.innerHTML = "<p>Published announcement records are temporarily unavailable.</p>";
            return true;
        }
        const records = context.announcements.filter(record => record.status === "GPIR_CLASSIFIED" && record.contentStatus !== "CONTENT_UNDER_REVIEW");
        const monthNames = ["january","february","march","april","may","june","july","august","september","october","november","december"];
        const monthIndex = monthNames.findIndex(month => normalized.includes(month));
        const yearMatch = normalized.match(/\b(20\d{2})\b/);
        const registryLocations = (context.registry || []).filter(record => record.contentType === "COUNTRY" || record.contentType === "REGION").flatMap(record => [record.title, record.name]).filter(Boolean);
        const requestedLocation = [...new Set([...records.flatMap(record => [record.country, record.region]).filter(Boolean), ...registryLocations, "Australia", "Brazil", "GCC"])]
            .sort((left, right) => right.length - left.length)
            .find(location => normalized.includes(location.toLowerCase()));
        const queryTokens = normalized.split(/[^\p{L}\p{N}&-]+/u).filter(token => token.length > 2 && !["the","and","for","show","latest","recent","current","historical","archive","archived","intelligence","record","records","announcement","announcements","update","updates","change","changes","published","validated"].includes(token));
        const requestsCurrent = /\b(current|live|latest(?:\s+12)?)\b/.test(normalized);
        const requestsArchive = /\b(historical|archive|archived|superseded)\b/.test(normalized);
        let matches = records.filter(record => {
            const displayStatus = record.displayLifecycleStatus || record.lifecycleStatus;
            if(requestsArchive && !requestsCurrent && displayStatus !== "ARCHIVED" && displayStatus !== "HISTORICAL") return false;
            if(requestsCurrent && !requestsArchive && displayStatus !== "LIVE") return false;
            if(requestedLocation && !`${record.country} ${record.region}`.toLowerCase().includes(requestedLocation.toLowerCase())) return false;
            if(monthIndex !== -1 && record.publicationMonth !== String(monthIndex + 1).padStart(2, "0")) return false;
            if(yearMatch && record.publicationYear !== yearMatch[1]) return false;
            if((requestsCurrent || requestsArchive) && queryTokens.length === 0) return true;
            const text = [record.headline, record.title, record.tickerHeadline, record.summary, record.whyItMatters, record.country, record.region, record.category, record.subcategory, record.subCategory, record.eventType, record.organisation, record.sourceName, record.gpirSection, record.gpirSubsection, ...(record.topicIds || []), ...(record.tags || []), ...(record.keywords || [])].filter(Boolean).join(" ").toLowerCase();
            record.__askScore = queryTokens.reduce((score, token) => score + (text.includes(token) ? 1 : 0), 0);
            return queryTokens.length === 0 || record.__askScore >= Math.max(1, Math.ceil(queryTokens.length * 0.6));
        });
        matches.sort((a, b) => (b.__askScore || 0) - (a.__askScore || 0) || (b.publicationDate || b.publishedDate || "").localeCompare(a.publicationDate || a.publishedDate || ""));
        if(normalized.includes("recent") || normalized.includes("latest")) matches = matches.slice(0, 6);
        const rootPrefix = dataPrefix.replace(/assets\/data\/$/, "");
        const announcementItems = items => items.map(record => {
            const source = record.source && record.source.url ? ` · <a href="${escape(record.source.url)}" target="_blank" rel="noopener noreferrer">Original source</a>` : "";
            const destination = record.pageUrl || record.canonicalUrl || (record.source && record.source.url) || (rootPrefix + "pages/intelligence/" + record.id + ".html");
            const graphic = gpirVisualDescription(record);
            return `<li><img src="${escape(graphic.asset)}" data-gpir-visual-key="${escape(graphic.recordKey || "")}" alt="" aria-hidden="true" loading="lazy" decoding="async" data-gpir-visual-template="${escape(graphic.template)}" data-gpir-visual-version="${escape(graphic.version)}" style="display:block;width:min(240px,100%);height:auto;margin:0 0 8px"><a href="${escape(destination)}"${/^https:\/\//i.test(destination) ? ' target="_blank" rel="noopener noreferrer"' : ""}>${escape(record.headline || record.title)}</a><small>${escape([record.country, record.region, record.category, record.publicationDate || record.publishedDate || record.publishedAt, record.publicationStatus, record.displayLifecycleStatus || record.lifecycleStatus].filter(Boolean).join(" · "))}${source}</small><p>${escape(record.summary || "Summary unavailable in the published record.")}</p></li>`;
        }).join("");
        const current = matches.filter(record => (record.displayLifecycleStatus || record.lifecycleStatus) === "LIVE");
        const archived = matches.filter(record => !current.includes(record));
        const renderAnswer = research => {
            const announcementMarkup = [
                current.length ? `<h4>Current intelligence · latest 12 hours</h4><ul>${announcementItems(current)}</ul>` : "",
                archived.length ? `<h4>Archived or superseded intelligence</h4><ul>${announcementItems(archived)}</ul>` : ""
            ].join("");
            const researchMarkup = research.length ? `<h4>Published research</h4><ul>${resultLinks(research)}</ul>` : "";
            const empty = !announcementMarkup && !researchMarkup
                ? "<p>No validated GPIR announcement or published research record is available for this query.</p>" : "";
            answer.innerHTML = `<h3>Governed GPIR topic results</h3>${announcementMarkup}${researchMarkup}${empty}<p class="gpir-assistant-source-note">Current and archived records are retrieved from the authoritative read-only intelligence repository. Published research comes from the existing GPIR search index; access conditions continue to apply. No factual summary was generated in the browser.</p>`;
        };
        renderAnswer([]);
        if(window.GPIRContentSearch){
            window.GPIRContentSearch.load().then(() => {
                const found = window.GPIRContentSearch.search(normalized, { limit: 12 });
                const research = found.results.filter(result => result.type !== "Global Announcement")
                    .slice(0, 6).map(result => ({
                        title: result.pageTitle + (result.sectionTitle && result.sectionTitle !== result.pageTitle ? " — " + result.sectionTitle : ""),
                        href: result.href,
                        meta: [result.type, result.category, result.country].filter(Boolean).join(" · ")
                    }));
                renderAnswer(research);
            }).catch(() => renderAnswer([]));
        }
        return true;
    };

    const answerQuery = (query) => {
        const normalized = query.trim().toLowerCase();
        if(!normalized) return;
        answer.innerHTML = "<p>Looking through the published GPIR index…</p>";

        const looksLikeAnnouncementQuery = /\b(announcements?|regulation|regulatory|licen[cs](?:e|ing)|stablecoin|aml|cft|sanction|payments?|remittance|cross-border|pix|cbdc|fintech)\b/.test(normalized) && /\b(current|historical|archive|archived|superseded|latest|recent|update|change|expansion|launch|regulation|licen[cs](?:e|ing)|september|august|20\d{2}|india|singapore|australia|brazil|gcc|uae|qatar|rbi)\b/.test(normalized);
        if(/\bannouncements?\b/.test(normalized) || looksLikeAnnouncementQuery){
            loadAnnouncementContext().then(context => answerAnnouncementQuery(normalized, context)).catch(error => {
                // loadContext() no longer rejects on a single dataset failure;
                // reaching this is an unexpected error, not a normal degraded state.
                console.error("[GPIR] ASK GPIR announcement resolver failed unexpectedly:", error);
                answer.innerHTML = "<p>Published announcement records are temporarily unavailable.</p>";
            });
            return;
        }

        if(normalized.includes("dashboard") && (normalized.includes("explain") || normalized.includes("details") || normalized.includes("methodology") || normalized.includes("period") || normalized.includes("country") || normalized.includes("direction") || normalized.includes("use case") || normalized.includes("cover") || normalized.includes("show") || normalized.includes("what is"))){
            loadContext().then(context => {
            const dashboardId = window.location.hash.match(/^#(dashboard-[a-z-]+)$/)?.[1] || document.activeElement?.closest?.(".dashboard-card")?.id;
            const requested = context.dashboards.find(item => normalized.includes((item.country || "").toLowerCase().replace(/^republic of |^kingdom of |^state of /, "")));
            const record = context.dashboards.find(item => item.dashboardId === dashboardId) || requested;
            const narrative = record && context.narratives.find(item => item.dashboardId === record.dashboardId);
            if(!record){
                // No on-page dashboard card (e.g. a country page): fall back to the
                // canonical registry's deterministic COUNTRY→DASHBOARD relationship
                // so the reader is pointed to the existing homepage dashboard card
                // instead of a dead end.
                    const byId = recordById(context.registry);
                    const rootPrefix = dataPrefix.replace(/assets\/data\/$/, "");
                    const dashboards = currentRecords(context.registry)
                        .flatMap(pageRecord => (pageRecord.relationships || []))
                        .filter(relationship => relationship.type === "DASHBOARD")
                        .map(relationship => byId.get(relationship.target))
                        .filter(Boolean);
                    answer.innerHTML = dashboards.length
                        ? `<h3>Country Intelligence Dashboard</h3><p>This page's dashboard is published on the GPIR homepage dashboard gallery.</p><ul>${resultLinks(dashboards.map(dashboard => ({ title: dashboard.title, href: rootPrefix + "index.html#" + dashboard.slug, meta: "Homepage dashboard gallery" })))}</ul><p class="gpir-assistant-source-note">This link comes from a validated GPIR registry relationship, not an inferred match.</p>`
                        : "<p>No structured dashboard metadata is available on this page.</p>";
                return;
            }
            const unavailable = "Not available in existing dashboard metadata";
            const narrativeMarkup = narrative ? `<h4>GPIR Smart Narrative</h4><p><strong>What this dashboard covers:</strong> ${escape(narrative.coverage)}</p><p><strong>Key intelligence themes:</strong> ${escape(narrative.themes)}</p>${narrative.paymentEcosystem ? `<p><strong>Payment ecosystem:</strong> ${escape(narrative.paymentEcosystem)}</p>` : ""}${narrative.regulatory ? `<p><strong>Regulatory / AML-CFT:</strong> ${escape(narrative.regulatory)}</p>` : ""}${narrative.rails ? `<p><strong>Payment technology / rails:</strong> ${escape(narrative.rails)}</p>` : ""}<p><strong>Reader takeaway:</strong> ${escape(narrative.takeaway)}</p><p><strong>Source / validation context:</strong> ${escape(narrative.sourceContext)}</p>` : "<p>Smart Narrative is limited because no existing structured narrative record is available.</p>";
            answer.innerHTML = `<h3>${dashboardReaderEscape(record.title)} dashboard</h3>${narrativeMarkup}<dl class="gpir-assistant-dashboard-details"><dt>Country</dt><dd>${dashboardReaderEscape(record.country || unavailable)}</dd><dt>Region</dt><dd>${dashboardReaderEscape(record.region || unavailable)}</dd><dt>Edition</dt><dd>${dashboardReaderEscape(record.edition || unavailable)}</dd><dt>Period</dt><dd>${dashboardReaderEscape(record.period || unavailable)}</dd><dt>Direction</dt><dd>${dashboardReaderEscape(record.direction || unavailable)}</dd><dt>Use case</dt><dd>${dashboardReaderEscape(record.useCase || unavailable)}</dd><dt>Metric</dt><dd>${dashboardReaderEscape(record.metric || unavailable)}</dd><dt>Source</dt><dd>${dashboardReaderEscape(record.source || unavailable)}</dd><dt>Methodology</dt><dd>${dashboardReaderEscape(record.methodology || "Methodology not available in existing dashboard metadata")}</dd></dl><p class="gpir-assistant-source-note">This deterministic reader exposes existing dashboard metadata and source-grounded synthesis only; it does not infer missing values or generate research.</p>`;
            }).catch(() => { answer.innerHTML = "<p>No structured dashboard metadata is available on this page.</p>"; });
            return;
        }

        if(normalized.includes("explain this") || normalized.includes("summarize this")){
            explainCurrentPage();
            return;
        }

        if(normalized.includes("what countries") || normalized.includes("countries covered")){
            loadContext().then(context => {
                const countries = context.registry
                    .filter(record => record.contentType === "COUNTRY" && record.status === "active")
                    .map(record => ({ title: record.title, href: record.page, meta: "Active country page" }));
                answer.innerHTML = countries.length
                    ? `<h3>Active GPIR country coverage</h3><ul>${resultLinks(countries)}</ul><p class="gpir-assistant-source-note">Coverage is read from the canonical content registry.</p>`
                    : "<p>No active country records are currently indexed.</p>";
            }).catch(() => { answer.innerHTML = "<p>The canonical content registry is temporarily unavailable.</p>"; });
            return;
        }

        if(normalized.includes("explore this topic")){
            const pageTitle = document.querySelector("h1")?.textContent.trim() || document.title;
            input.value = pageTitle;
            answerQuery(pageTitle);
            return;
        }

        if(normalized.includes("what should i read next") || normalized.includes("read next") || normalized.includes("related content")){
            loadContext().then(context => {
                const records = currentRecords(context.registry);
                const next = [];
                const seen = new Set();
                records.forEach(record => {
                    const related = relatedRecords(record, context);
                    related.forEach(item => {
                        if(seen.has(item.href)) return;
                        seen.add(item.href);
                        next.push(item);
                    });
                });
                answer.innerHTML = next.length
                    ? `<h3>Suggested next reading</h3><ul>${resultLinks(next.slice(0, 6))}</ul><p class="gpir-assistant-source-note">Suggestions come only from validated GPIR registry relationships.</p>`
                    : "<p>No validated related GPIR page is available for this record.</p>";
            }).catch(() => { answer.innerHTML = "<p>Validated related content is temporarily unavailable.</p>"; });
            return;
        }

        if(normalized.includes("source") || normalized.includes("evidence")){
            loadContext().then(context => {
                const records = currentRecords(context.registry);
                const sources = records.flatMap(record => sourceDetails(record, context));
                answer.innerHTML = sources.length
                    ? `<h3>Source / evidence</h3><ul>${sources.map(source => `<li>${source.href ? `<a href="${escape(source.href)}" target="_blank" rel="noopener noreferrer">${escape(source.label)}</a>` : escape(source.label)}<small>${escape(source.meta)}</small></li>`).join("")}</ul><p class="gpir-assistant-source-note">This metadata comes from existing GPIR records; source trust is not independent factual verification.</p>`
                    : "<p>No source or evidence metadata is available for this page.</p>";
            }).catch(() => { answer.innerHTML = "<p>Source and evidence metadata is temporarily unavailable.</p>"; });
            return;
        }

        if(!window.GPIRContentSearch){
            answer.innerHTML = "<p>Published content search is unavailable on this page.</p>";
            return;
        }

        window.GPIRContentSearch.load().then(() => {
            const found = window.GPIRContentSearch.search(query, { limit: 6 });
            if(!found.results.length){
                answer.innerHTML = `<p>No published GPIR content matched <strong>${escape(query)}</strong>.</p>`;
                return;
            }
            const items = found.results.map(result => ({
                title: result.pageTitle + (result.sectionTitle && result.sectionTitle !== result.pageTitle ? " — " + result.sectionTitle : ""),
                href: result.href,
                meta: [result.type, result.category, result.country].filter(Boolean).join(" · ")
            }));
            answer.innerHTML = `<h3>Published GPIR matches</h3><ul>${resultLinks(items)}</ul><p class="gpir-assistant-source-note">Results are retrieved from the static GPIR search index.</p>`;
        }).catch(() => { answer.innerHTML = "<p>Published content search is temporarily unavailable.</p>"; });
    };

    askButton.addEventListener("click", () => {
        assistant.hidden = !assistant.hidden;
        askButton.setAttribute("aria-expanded", String(!assistant.hidden));
        if(!assistant.hidden) assistant.querySelector("[data-gpir-assistant-example]")?.focus();
    });

    assistant.querySelector(".gpir-assistant-close").addEventListener("click", closeAssistant);
    assistant.querySelectorAll("[data-gpir-assistant-example]").forEach(button => {
        button.addEventListener("click", () => answerQuery(button.getAttribute("data-gpir-assistant-example")));
    });

    input.addEventListener("keydown", (event) => {
        if(event.key === "Enter" && !event.shiftKey && !assistant.hidden){
            event.preventDefault();
            answerQuery(input.value);
        }
    });

    // Smart Intelligence passes only the reader-selected dashboard context.
    // Reuse the existing deterministic ASK GPIR retrieval layer: no new
    // assistant, data store or generated market-impact conclusion is added.
    const askMatch = String(window.location.search || "").match(/[?&]ask=([^&]*)/);
    let incomingContext = "";
    try { incomingContext = askMatch ? decodeURIComponent(askMatch[1].replace(/\+/g, " ")) : ""; }
    catch { incomingContext = ""; }
    if (askMatch) {
        const url = new URL(window.location.href);
        url.searchParams.delete("ask");
        if (url.hash === "#gpir-search") url.hash = "";
        window.history.replaceState(window.history.state, "", url);
    }
    if(incomingContext){
        const safeContext = incomingContext.replace(/[\u0000-\u001f\u007f]/g, " ")
            .replace(/\s+/g, " ").trim().slice(0, 300);
        if(safeContext){
            const searchToggle = document.getElementById("search-toggle");
            if(!overlay.classList.contains("is-open")) searchToggle?.click();
            assistant.hidden = false;
            askButton.setAttribute("aria-expanded", "true");
            input.value = safeContext;
            answerQuery(safeContext);
        }
    }

}

/*=====================================================
  STRUCTURED DASHBOARD READER

  Reads only the dashboard metadata extracted from existing homepage cards.
  Null fields remain explicitly unavailable; no dashboard values are inferred.
=====================================================*/

function initializeDashboardReader(){

    const cards = document.querySelectorAll(".dashboard-card[id]");
    if(!cards.length) return;

    const script = document.querySelector('script[src*="assets/js/script.js"]');
    const src = script ? script.getAttribute("src") : "assets/js/script.js";
    const dataUrl = src.replace(/assets\/js\/script\.js.*$/, "assets/data/dashboard-metadata.json");

    fetch(dataUrl)
        .then(response => { if(!response.ok) throw new Error("dashboard metadata unavailable"); return response.json(); })
        .then(data => {
            window.GPIRDashboardMetadata = data.records || [];
            const byId = new Map((data.records || []).map(record => [record.dashboardId, record]));
            cards.forEach(card => {
                const record = byId.get(card.id);
                if(!record) return;

                const details = document.createElement("details");
                details.className = "dashboard-reader-details";
                details.innerHTML = `
                    <summary>Dashboard details</summary>
                    <dl>
                        <dt>Country</dt><dd>${dashboardReaderEscape(record.country)}</dd>
                        <dt>Region</dt><dd>${dashboardReaderEscape(record.region)}</dd>
                        <dt>Edition</dt><dd>${dashboardReaderEscape(record.edition)}</dd>
                        <dt>Status</dt><dd>${dashboardReaderEscape(record.status)}</dd>
                        <dt>Period</dt><dd>${dashboardReaderEscape(record.period || "Not available in existing dashboard metadata")}</dd>
                        <dt>Direction</dt><dd>${dashboardReaderEscape(record.direction || "Not available in existing dashboard metadata")}</dd>
                        <dt>Use case</dt><dd>${dashboardReaderEscape(record.useCase || "Not available in existing dashboard metadata")}</dd>
                        <dt>Metric / unit</dt><dd>${dashboardReaderEscape(record.metric || "Not available in existing dashboard metadata")} / ${dashboardReaderEscape(record.unit || "Not available in existing dashboard metadata")}</dd>
                        <dt>Source</dt><dd>${dashboardReaderEscape(record.source || "Not available in existing dashboard metadata")}</dd>
                        <dt>Methodology</dt><dd>${dashboardReaderEscape(record.methodology || "Methodology not available in existing dashboard metadata")}</dd>
                        <dt>Disclaimer</dt><dd>${dashboardReaderEscape(record.disclaimer || "Disclaimer not available in existing dashboard metadata")}</dd>
                    </dl>
                    <p class="dashboard-reader-note">Only metadata already present in the dashboard card is shown. Missing fields are not inferred.</p>
                `;
                const content = card.querySelector(".dashboard-content");
                if(content) content.appendChild(details);
            });
        })
        .catch(() => {
            // Existing dashboard cards remain fully usable when optional metadata fails.
        });

}

function dashboardReaderEscape(value){
    const div = document.createElement("div");
    div.textContent = value == null ? "" : String(value);
    return div.innerHTML;
}

function initializeDashboardPublicationStatus(){

    const embeds = document.querySelectorAll(".dashboard-embed[data-dashboard-id]");
    if(!embeds.length) return;

    const script = document.querySelector('script[src*="assets/js/script.js"]');
    const src = script ? script.getAttribute("src") : "assets/js/script.js";
    const dataUrl = src.replace(/assets\/js\/script\.js.*$/, "assets/data/dashboard-metadata.json");

    fetch(dataUrl)
        .then(response => { if(!response.ok) throw new Error("dashboard metadata unavailable"); return response.json(); })
        .then(data => {
            const byId = new Map((data.records || []).map(record => [record.dashboardId, record]));
            embeds.forEach(embed => {
                const record = byId.get(embed.getAttribute("data-dashboard-id"));
                if(!record || !record.status) return;
                const status = document.createElement("p");
                status.className = "dashboard-publication-status";
                status.innerHTML = `<strong>Dashboard publication status:</strong> ${dashboardReaderEscape(record.status)}${record.edition ? ` <span>${dashboardReaderEscape(record.edition)}</span>` : ""}`;
                embed.parentElement.insertBefore(status, embed);
            });
        })
        .catch(() => {
            // The dashboard remains available when optional status metadata fails.
        });

}

function initializeDashboardNarrative(){

    const embeds = document.querySelectorAll(".dashboard-embed[data-dashboard-id]");
    if(!embeds.length) return;

    const script = document.querySelector('script[src*="assets/js/script.js"]');
    const src = script ? script.getAttribute("src") : "assets/js/script.js";
    const dataUrl = src.replace(/assets\/js\/script\.js.*$/, "assets/data/dashboard-narratives.json");

    fetch(dataUrl)
        .then(response => { if(!response.ok) throw new Error("dashboard narratives unavailable"); return response.json(); })
        .then(data => {
            const byId = new Map((data.records || []).map(record => [record.dashboardId, record]));
            embeds.forEach(embed => {
                const narrative = byId.get(embed.getAttribute("data-dashboard-id"));
                if(!narrative) return;
                const section = document.createElement("section");
                section.className = "dashboard-smart-narrative";
                section.setAttribute("aria-labelledby", "dashboard-smart-narrative-title");
                section.innerHTML = `<p class="dashboard-narrative-kicker">GPIR Smart Narrative</p><h2 id="dashboard-smart-narrative-title">${dashboardReaderEscape(narrative.country)} &mdash; ${dashboardReaderEscape(narrative.edition)}</h2><p><strong>What this dashboard covers:</strong> ${dashboardReaderEscape(narrative.coverage)}</p><p><strong>Key intelligence themes:</strong> ${dashboardReaderEscape(narrative.themes)}</p>${narrative.paymentEcosystem ? `<p><strong>Payment ecosystem:</strong> ${dashboardReaderEscape(narrative.paymentEcosystem)}</p>` : ""}${narrative.regulatory ? `<p><strong>Regulatory / AML-CFT:</strong> ${dashboardReaderEscape(narrative.regulatory)}</p>` : ""}${narrative.rails ? `<p><strong>Payment technology / rails:</strong> ${dashboardReaderEscape(narrative.rails)}</p>` : ""}${narrative.outlook ? `<p><strong>Outlook:</strong> ${dashboardReaderEscape(narrative.outlook)}</p>` : ""}<p><strong>Reader takeaway:</strong> ${dashboardReaderEscape(narrative.takeaway)}</p><p class="dashboard-reader-note"><strong>Source / validation context:</strong> ${dashboardReaderEscape(narrative.sourceContext)}</p>`;
                embed.insertAdjacentElement("afterend", section);
            });
        })
        .catch(() => {
            // The published dashboard remains available when the optional narrative layer fails.
        });

}

function initializeConnectedContentPanel(){

    const currentPath = (window.location.pathname || "/").replace(/^\/+/, "") || "index.html";
    const isCountryPage = currentPath.startsWith("pages/countries/");
    const isRegionPage = currentPath.startsWith("pages/regions/");

    if(!isCountryPage && !isRegionPage) return;

    const insertTarget = isCountryPage ? document.querySelector(".country-meta-row") : document.querySelector(".chapter-hero-intro");
    if(!insertTarget || document.getElementById("connected-intelligence-panel")) return;

    const script = document.querySelector('script[src*="assets/js/script.js"]');
    const src = script ? script.getAttribute("src") : "assets/js/script.js";
    const dataUrl = src.replace(/assets\/js\/script\.js.*$/, "assets/data/content-registry.json");
    const dashboardMetadataUrl = src.replace(/assets\/js\/script\.js.*$/, "assets/data/dashboard-metadata.json");

    const escapeHtml = (value) => {
        const div = document.createElement("div");
        div.textContent = value == null ? "" : String(value);
        return div.innerHTML;
    };

    const toPageHref = (page) => `../../${page}`;
    const toRegionHref = (slug) => `../regions/${slug}.html`;
    const toDashboardHref = (imagePath) => `../../${imagePath}`;

    Promise.all([
        fetch(dataUrl).then(response => {
            if(!response.ok) throw new Error("registry unavailable");
            return response.json();
        }),
        fetch(dashboardMetadataUrl).then(response => {
            if(!response.ok) throw new Error("dashboard metadata unavailable");
            return response.json();
        })
    ])
        .then(([data, dashboardMetadata]) => {
            const records = data.records || [];
            const byId = new Map(records.map(record => [record.id, record]));
            const metadataById = new Map((dashboardMetadata.records || []).map(record => [record.dashboardId, record]));

            if(isCountryPage){
                const record = records.find(item => item.page === currentPath && item.contentType === "COUNTRY");
                if(!record) return;

                const regionId = (record.relationships || []).find(relationship => relationship.type === "REGION")?.target;
                const dashboardIds = (record.relationships || []).filter(relationship => relationship.type === "DASHBOARD").map(relationship => relationship.target);
                const relatedIds = (record.relationships || []).filter(relationship => !["REGION", "DASHBOARD"].includes(relationship.type)).map(relationship => relationship.target);

                const region = regionId ? byId.get(regionId) : null;
                const dashboardLinks = dashboardIds
                    .map(id => byId.get(id))
                    .filter(Boolean)
                    .map(item => ({ item, metadata: metadataById.get(item.slug) }))
                    .filter(({ metadata }) => metadata && metadata.imagePath)
                    .map(item => ({
                        label: item.item.title,
                        href: toDashboardHref(item.metadata.imagePath),
                        meta: "Dashboard"
                    }));

                const relatedLinks = relatedIds
                    .map(id => byId.get(id))
                    .filter(Boolean)
                    .filter(item => item.page || item.slug)
                    .slice(0, 2)
                    .map(item => ({
                        label: item.title,
                        href: item.page ? toPageHref(item.page) : item.slug.startsWith("dashboard-") && metadataById.get(item.slug)?.imagePath ? toDashboardHref(metadataById.get(item.slug).imagePath) : toRegionHref(item.slug),
                        meta: item.contentType
                    }));

                const items = [];
                if(region){
                    items.push({
                        label: region.title,
                        href: toRegionHref(region.slug),
                        meta: "Region"
                    });
                }
                items.push(...dashboardLinks, ...relatedLinks);

                if(!items.length) return;

                const panel = document.createElement("aside");
                panel.id = "connected-intelligence-panel";
                panel.className = "connected-intelligence-panel";
                panel.innerHTML = `
                    <div class="connected-intelligence-header">
                        <span class="connected-intelligence-label">Connected GPIR intelligence</span>
                        <strong>${escapeHtml(record.title)}</strong>
                    </div>
                    <ul class="connected-intelligence-list">
                        ${items.map(item => `<li class="connected-intelligence-item"><a href="${escapeHtml(item.href)}">${escapeHtml(item.label)}</a><small>${escapeHtml(item.meta)}</small></li>`).join("")}
                    </ul>
                `;
                insertTarget.insertAdjacentElement("afterend", panel);
                return;
            }

            const regionSlug = currentPath.replace(/^pages\/regions\//, "").replace(/\.html$/, "");
            const regionRecord = byId.get(`region:${regionSlug}`) || records.find(item => item.contentType === "REGION" && item.slug === regionSlug);
            if(!regionRecord) return;

            const countries = records
                .filter(item => item.contentType === "COUNTRY" && (item.relationships || []).some(relationship => relationship.type === "REGION" && relationship.target === regionRecord.id) && item.page)
                .slice(0, 6);

            if(!countries.length) return;

            const panel = document.createElement("aside");
            panel.id = "connected-intelligence-panel";
            panel.className = "connected-intelligence-panel";
            panel.innerHTML = `
                <div class="connected-intelligence-header">
                    <span class="connected-intelligence-label">Regional coverage</span>
                    <strong>${escapeHtml(regionRecord.title)}</strong>
                </div>
                <ul class="connected-intelligence-list">
                    ${countries.map(country => {
                        const dashboard = (country.relationships || []).filter(relationship => relationship.type === "DASHBOARD").map(relationship => byId.get(relationship.target)).find(Boolean);
                        return `<li class="connected-intelligence-item"><a href="../../${escapeHtml(country.page)}">${escapeHtml(country.title)}</a><small>${dashboard ? "Dashboard available" : "Country record"}</small></li>`;
                    }).join("")}
                </ul>
            `;
            insertTarget.insertAdjacentElement("afterend", panel);
        })
        .catch(() => {
            // The registry is optional; pages remain usable without the panel.
        });

}

/*=====================================================
  TICKER VISIBILITY PAUSE

  Same principle already applied to the interactive map's
  corridor-flow/marker-pulse animations: a 60s linear marquee keeps
  animating (and getting painted) even while scrolled off-screen or
  the tab is backgrounded, for no reader benefit. animation-play-state
  freezes a CSS animation at its exact current position and resumes
  from that same position — there is no offset to track manually and
  no restart-from-beginning, so this is a plain visibility toggle, not
  a stateful pause/resume implementation.

  Runs on every page (harmless no-op where the ticker markup doesn't
  exist, e.g. every page but the homepage) rather than only on
  index.html, so a future page that adds a ticker gets this for free.
======================================================*/

function initializeTickerVisibilityPause(){

    const ribbons = [
        document.getElementById("fx-ribbon"),
        document.getElementById("market-ribbon")
    ].filter(Boolean);

    if(!ribbons.length) return;

    const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if(reduceMotion) return; // already fully static via the existing reduced-motion CSS rule

    // A class toggle (not an inline style) so this never overrides the
    // existing .ticker-track:hover{animation-play-state:paused} rule —
    // hovering to read the ticker keeps working regardless of this
    // visibility-driven pause.
    const setPaused = (ribbon, paused) => {

        const track = ribbon.querySelector(".ticker-track");

        if(track) track.classList.toggle("gpir-ticker-paused", paused);

    };

    ribbons.forEach(ribbon => {

        if("IntersectionObserver" in window){

            const io = new IntersectionObserver((entries) => {

                const entry = entries[0];

                setPaused(ribbon, !entry.isIntersecting || document.hidden);

            }, { threshold: 0.01 });

            io.observe(ribbon);

        }

        document.addEventListener("visibilitychange", () => {

            if(document.hidden){

                setPaused(ribbon, true);

                return;

            }

            if("IntersectionObserver" in window === false){

                setPaused(ribbon, false);

                return;

            }

            const rect = ribbon.getBoundingClientRect();

            const inView = rect.bottom > 0 && rect.top < (window.innerHeight || document.documentElement.clientHeight);

            setPaused(ribbon, !inView);

        });

    });

}

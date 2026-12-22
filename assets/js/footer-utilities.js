/*=====================================================
  FOOTER UTILITIES
  Currency preference control. Language is handled by
  assets/js/i18n.js — this file just wires the <select> to it.
======================================================*/

document.addEventListener("DOMContentLoaded", () => {

    initializeCurrencySelect();

    initializeLanguageSelect();

    initializeTrustCentreLink();

    initializeTrustAssuranceNavigation();

    initializeTrustAssuranceSection();

});

function initializeCurrencySelect(){

    const select = document.getElementById("footer-currency-select");

    if(!select) return;

    let stored = "USD";

    try{
        stored = localStorage.getItem("gpir-currency") || "USD";
    } catch(e){}

    select.value = stored;

    select.addEventListener("change", () => {

        const code = select.value;

        try{
            localStorage.setItem("gpir-currency", code);
        } catch(e){}

        if(typeof setFxBaseCurrency === "function"){
            setFxBaseCurrency(code);
        }

    });

}

function initializeLanguageSelect(){

    const select = document.getElementById("footer-language-select");

    if(!select) return;

    const applyStoredValue = () => {
        if(window.GPIRI18n) select.value = window.GPIRI18n.currentLanguage();
    };

    applyStoredValue();

    select.addEventListener("change", () => {
        if(window.GPIRI18n) window.GPIRI18n.setLanguage(select.value);
    });

    // If i18n.js finishes its own async init after this ran, or another
    // tab changes the language, keep the dropdown in sync.
    document.addEventListener("gpir:languagechange", (e) => {
        if(e.detail && e.detail.lang) select.value = e.detail.lang;
    });

}

function initializeTrustCentreLink(){

    const links = document.querySelector(".footer-legal-links");

    if(!links || links.querySelector('a[href="/pages/trust/"]')) return;

    const link = document.createElement("a");
    link.href = "/pages/trust/";
    link.textContent = "Trust Centre";
    links.append(link);

}

function initializeTrustAssuranceNavigation(){

    const column = document.querySelector("#main-nav > ul > .nav-item-mega:first-child .mega-menu-inner > .mega-col:last-child");

    if(!column || column.querySelector("#gpir-trust-menu")) return;

    const section = document.createElement("section");
    section.id = "gpir-trust-menu";
    section.setAttribute("aria-label", "International Trust & Assurance");
    section.innerHTML = '<div class="mega-col-header"><span class="mega-col-icon" aria-hidden="true">◇</span><span class="mega-col-heading"><strong>International Trust &amp; Assurance</strong><small>Evidence and governance</small></span></div><ul class="mega-col-desc-list"><li><a href="/pages/trust/"><strong>International Trust Centre</strong><small>Explore assurance and supporting evidence</small></a></li></ul>';
    column.append(section);

}

function initializeTrustAssuranceSection(){

    const top = document.querySelector("#footer .footer-top");

    if(!top || !top.querySelector(".footer-utility") || document.getElementById("footer-trust-assurance")) return;

    const section = document.createElement("section");
    section.className = "footer-trust-assurance";
    section.id = "footer-trust-assurance";
    section.setAttribute("aria-labelledby", "footer-trust-assurance-title");

    const intro = document.createElement("div");
    intro.className = "footer-trust-intro";
    const heading = document.createElement("h3");
    heading.id = "footer-trust-assurance-title";
    heading.textContent = "International Trust & Assurance";
    const disclaimer = document.createElement("p");
    disclaimer.textContent = "Flags show origin or jurisdiction, not endorsement.";
    intro.append(heading, disclaimer);
    section.append(intro);

    const links = document.createElement("div");
    links.className = "footer-trust-links";

    const assuranceItems = [
        {
            href: "/pages/trust/#alignment-heading",
            label: "ISO standards alignment",
            title: "ISO standards alignment",
            origin: "ISO institutional seat: Switzerland",
            flag: "/assets/images/trust-flag-switzerland.svg",
            icon: "globe",
        },
        {
            href: "/pages/trust/#data-heading",
            label: "GDPR privacy review",
            title: "GDPR privacy review",
            origin: "GDPR jurisdiction: European Union",
            flag: "/assets/images/trust-flag-eu.svg",
            icon: "shield",
        },
        {
            href: "https://scorecard.dev/viewer/?uri=github.com/krishnan-vishal/krishnan-vishal.github.io",
            label: "View OpenSSF Scorecard assessment",
            title: "OpenSSF Scorecard",
            origin: "OpenSSF: US-based Linux Foundation project",
            flag: "/assets/images/trust-flag-us.svg",
            icon: "code",
            badge: "https://api.scorecard.dev/projects/github.com/krishnan-vishal/krishnan-vishal.github.io/badge",
        },
    ];

    for(const item of assuranceItems){
        const link = document.createElement("a");
        link.href = item.href;
        link.className = "footer-trust-link";
        link.setAttribute("aria-label", item.label);
        const originId = "footer-trust-origin-" + item.icon;
        link.setAttribute("aria-describedby", originId);

        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        icon.setAttribute("class", "footer-trust-icon footer-trust-icon--" + item.icon);
        icon.setAttribute("viewBox", "0 0 24 24");
        icon.setAttribute("aria-hidden", "true");
        icon.setAttribute("focusable", "false");
        const iconPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
        iconPath.setAttribute("d", {
            globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c-3 3-3 15 0 18M12 3c3 3 3 15 0 18",
            shield: "M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6l-8-3Zm-3 9 2 2 4-5",
            code: "m8 8-4 4 4 4m8-8 4 4-4 4m-3-10-2 12",
        }[item.icon]);
        icon.append(iconPath);
        link.append(icon);

        const content = document.createElement("span");
        content.className = "footer-trust-content";

        const title = document.createElement("span");
        title.className = "footer-trust-title";
        title.textContent = item.title;
        content.append(title);

        const origin = document.createElement("span");
        origin.id = originId;
        origin.className = "footer-trust-origin";
        const flag = document.createElement("img");
        flag.src = item.flag;
        flag.alt = "";
        flag.width = 24;
        flag.height = 16;
        flag.className = "footer-trust-flag";
        origin.append(flag, document.createTextNode(item.origin));
        content.append(origin);

        if(item.badge){
            const badge = document.createElement("img");
            badge.className = "footer-trust-scorecard-badge";
            badge.src = item.badge;
            badge.alt = "OpenSSF Scorecard assessment badge";
            badge.width = 120;
            badge.height = 24;
            badge.loading = "lazy";
            badge.referrerPolicy = "no-referrer";
            content.append(badge);
        }
        link.append(content);
        links.append(link);
    }

    section.append(links);

    const evidenceLink = document.createElement("a");
    evidenceLink.className = "footer-trust-evidence";
    evidenceLink.href = "/pages/trust/";
    evidenceLink.textContent = "Evidence";
    evidenceLink.setAttribute("aria-label", "View International Trust Centre evidence");
    section.append(evidenceLink);

    top.insertAdjacentElement("afterend", section);

}
